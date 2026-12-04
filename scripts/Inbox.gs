/**
 * Josh's Desk: rental invoice reader (Google Apps Script).
 *
 * Runs in the accounts@boasouthafrica.com Google account (the same script can be installed in any other
 * Google account whose inbox should be read too; each invoice records which inbox it came from). Every 15 minutes it looks at new
 * email that may be an invoice, sends each PDF or photo attachment (or the email text when
 * there is none) to Claude, and saves every invoice Claude finds in the desk's database
 * (Firestore rentinv/{gmailMessageId}_{n}). Josh's Desk shows them on the Rentals page as they arrive.
 * Each email thread it has read gets the Gmail label "Josh Desk/Read", so it is read only once.
 *
 * Setup (once): see "Rental invoices inbox setup.md". In short, add two Script properties:
 *   MAILER_PASSWORD     same value as in the statements mailer (the database login it uses)
 *   ANTHROPIC_API_KEY   a Claude API key
 * then run setup(). Optional property LOOKBACK_DAYS (default 30) sets how far back the first run looks.
 */
const IN = {
  apiKey: 'AIzaSyBJFtalanOP2bxe4RPz9lGrAFKujINzOEE',   // not secret: says which Firebase project
  project: 'club-club-statements',
  login: 'accounts@thehappyhomeza.com',                // the mailer's database login (password in MAILER_PASSWORD)
  label: 'Josh Desk/Read',
  model: 'claude-opus-5-5',
  maxFile: 4 * 1024 * 1024,                            // bigger attachments are skipped (noted on the desk)
  minPhoto: 30 * 1024,                                 // smaller pictures are usually logos and signatures
  runMs: 4.5 * 60 * 1000,                              // stop starting new work after this (Apps Script allows 6 minutes)
  words: /invoice|statement|rent|rental|levy|levies|lease|account|amount due|payment due|tax invoice|arrears|utilities|municipal/i,
};

/** Run once after adding the two Script properties. Creates the 15-minute timer and reads the inbox once. */
function setup() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('MAILER_PASSWORD')) throw new Error('Add MAILER_PASSWORD under Project Settings > Script properties first.');
  if (!p.getProperty('ANTHROPIC_API_KEY')) throw new Error('Add ANTHROPIC_API_KEY under Project Settings > Script properties first.');
  signInDb_(); // fails here with a clear message if the password is wrong
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'readInbox').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('readInbox').timeBased().everyMinutes(15).create();
  const n = readInbox();
  Logger.log('Inbox reader is running. Invoices found now: ' + n + '. It carries on every 15 minutes.');
}

/** Reads new possible invoices. Returns how many invoices it saved. */
function readInbox() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return 0; // the previous run is still busy
  const started = Date.now();
  let saved = 0;
  try {
    const p = PropertiesService.getScriptProperties();
    const label = GmailApp.getUserLabelByName(IN.label) || GmailApp.createLabel(IN.label);
    const days = p.getProperty('LAST_RUN') ? 3 : Number(p.getProperty('LOOKBACK_DAYS') || 30);
    const q = `-label:"${IN.label}" -in:sent -in:chats -in:spam newer_than:${days}d (has:attachment OR subject:(invoice OR statement OR rent OR rental OR levy OR levies OR lease OR account))`;
    const threads = GmailApp.search(q, 0, 50);
    const tok = signInDb_();
    for (const th of threads) {
      if (Date.now() - started > IN.runMs) break; // the next run picks up the rest
      let ok = true;
      for (const m of th.getMessages()) {
        if (Date.now() - started > IN.runMs) { ok = false; break; }
        if (m.isInTrash() || String(m.getFrom()).toLowerCase().indexOf(Session.getEffectiveUser().getEmail().toLowerCase()) >= 0) continue;
        try { saved += readMessage_(tok, m); } catch (e) { ok = false; Logger.log('Could not read "' + m.getSubject() + '": ' + e.message); }
      }
      if (ok) th.addLabel(label); // read in full: never read again
    }
    p.setProperty('LAST_RUN', new Date().toISOString());
  } finally {
    lock.releaseLock();
  }
  return saved;
}

/** One email: each PDF or photo is read on its own; an email without one is read from its text. */
function readMessage_(tok, m) {
  const id = m.getId();
  const email = { from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(), id: id, thread: m.getThread().getId() };
  const files = m.getAttachments({ includeInlineImages: false }).filter(a => {
    const t = String(a.getContentType() || '').toLowerCase(), n = String(a.getName() || '').toLowerCase();
    if (t === 'application/pdf' || /\.pdf$/.test(n)) return true;
    return /^image\/(jpeg|png|webp|gif)$/.test(t) && a.getSize() >= IN.minPhoto;
  });
  const text = String(m.getPlainBody() || '').slice(0, 15000);
  let saved = 0;
  if (!files.length) {
    if (!IN.words.test(email.subject + ' ' + text.slice(0, 3000))) return 0; // nothing that looks like an invoice
    const d = askClaude_(email, null, text);
    if (d && d.is_invoice) saved += save_(tok, id + '_0', email, '', d);
    return saved;
  }
  files.forEach((a, i) => {
    const name = String(a.getName() || 'attachment');
    if (a.getSize() > IN.maxFile) {
      if (IN.words.test(email.subject + ' ' + name)) saved += save_(tok, id + '_' + i, email, name, null, 'The file is too big to read automatically. Open the email.');
      return;
    }
    const d = askClaude_(email, a, text);
    if (d && d.is_invoice) saved += save_(tok, id + '_' + i, email, name, d);
  });
  return saved;
}

/** Sends one file (or the email text) to Claude and gets the invoice details back. */
function askClaude_(email, att, text) {
  const content = [];
  if (att) {
    const t = String(att.getContentType() || '').toLowerCase();
    const data = Utilities.base64Encode(att.getBytes());
    if (t.indexOf('image/') === 0) content.push({ type: 'image', source: { type: 'base64', media_type: t, data: data } });
    else content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data }, title: String(att.getName() || 'invoice.pdf').slice(0, 200) });
  }
  content.push({ type: 'text', text: `Email from: ${email.from}\nSubject: ${email.subject}\nReceived: ${email.date}\n\n`
    + (att ? `Attached file: ${att.getName()}\n\nEmail text (for context):\n${text.slice(0, 3000)}` : `Email text:\n${text}`)
    + '\n\nIs this an invoice or statement asking for payment, and is it about a rental? Pull out the details.' });
  const today = Utilities.formatDate(new Date(), 'Africa/Johannesburg', 'yyyy-MM-dd');
  const body = {
    model: IN.model,
    max_tokens: 4000,
    fallbacks: 'default',
    system: `You read the incoming email of a South African property and short-stay rental business that rents many units. Today is ${today}. `
      + 'Amounts are in South African Rand unless the document says otherwise. Never invent a value: leave text empty and amounts 0 if they are not on the document. '
      + 'A receipt, quote, newsletter, booking confirmation or payment confirmation is not an invoice.',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA_ } },
    messages: [{ role: 'user', content: content }],
  };
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
      payload: JSON.stringify(body),
    });
    const c = r.getResponseCode();
    if (c !== 429 && c !== 529 && c < 500) break;
    Utilities.sleep(5000 * (attempt + 1)); // busy: wait and try again
  }
  if (r.getResponseCode() !== 200) throw new Error('Claude ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  const res = JSON.parse(r.getContentText());
  if (res.stop_reason === 'refusal') return null;
  if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of room');
  const block = (res.content || []).filter(b => b.type === 'text').pop();
  return block ? JSON.parse(block.text) : null;
}

const S_ = (d) => ({ type: 'string', description: d });
const SCHEMA_ = {
  type: 'object',
  additionalProperties: false,
  properties: {
    is_invoice: { type: 'boolean', description: 'true only if this is an invoice, statement or account asking for payment' },
    is_rental: { type: 'boolean', description: 'true if it is about renting a property or unit: rent, rental, levy, rates or utilities for a rented unit, a rental agent or landlord statement, lease charges' },
    from_name: S_('the company or person who sent the invoice'),
    property_or_unit: S_('the property, unit or address it is for, empty if not stated'),
    tenant_or_account: S_('tenant name or account number on the invoice, empty if not stated'),
    period: S_('the period it covers in words, e.g. "December 2026", empty if not stated'),
    period_month: S_('the month it covers as YYYY-MM, empty if not clear'),
    invoice_date: S_('YYYY-MM-DD, empty if not stated'),
    due_date: S_('YYYY-MM-DD, empty if not stated'),
    invoice_number: S_('empty if not stated'),
    payment_reference: S_('reference to use when paying, empty if not stated'),
    amount_due: { type: 'number', description: 'total amount now due, 0 if not stated' },
    currency: S_('three-letter code, ZAR unless the document says otherwise'),
    summary: S_('one short sentence: what this is'),
  },
  required: ['is_invoice', 'is_rental', 'from_name', 'property_or_unit', 'tenant_or_account', 'period', 'period_month', 'invoice_date',
    'due_date', 'invoice_number', 'payment_reference', 'amount_due', 'currency', 'summary'],
};

/** Creates rentinv/{id}. Already saved (a rerun) is fine. Returns 1 when it saved a new one. */
function save_(tok, id, email, fileName, d, note) {
  d = d || {};
  const month = /^\d{4}-\d{2}$/.test(d.period_month || '') ? d.period_month
    : /^\d{4}-\d{2}/.test(d.invoice_date || '') ? d.invoice_date.slice(0, 7) : email.date.slice(0, 7);
  const f = {
    inbox: String(Session.getEffectiveUser().getEmail() || '').toLowerCase(), msgId: email.id, threadId: email.thread, emailFrom: email.from, subject: email.subject, receivedAt: email.date, fileName: fileName || '',
    rental: !!d.is_rental || !!note, from: d.from_name || '', property: d.property_or_unit || '', account: d.tenant_or_account || '',
    period: d.period || '', month: month, invoiceDate: d.invoice_date || '', due: d.due_date || '', invoiceNo: d.invoice_number || '',
    payRef: d.payment_reference || '', amount: Math.round(Number(d.amount_due || 0) * 100) / 100, currency: (d.currency || 'ZAR').toUpperCase(),
    summary: note || d.summary || '', status: 'new', paidOn: '', taskId: '', hidden: false, by: IN.login, at: new Date().toISOString(),
  };
  const fields = {};
  Object.keys(f).forEach(k => {
    const v = f[k];
    fields[k] = typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { doubleValue: v } : { stringValue: String(v).slice(0, 1000) };
  });
  const url = `https://firestore.googleapis.com/v1/projects/${IN.project}/databases/(default)/documents/rentinv?documentId=${encodeURIComponent(id)}`;
  const r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok }, payload: JSON.stringify({ fields: fields }),
  });
  if (r.getResponseCode() === 409) return 0; // saved on an earlier run
  if (r.getResponseCode() !== 200) throw new Error('Database ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return 1;
}

function signInDb_() {
  const pw = PropertiesService.getScriptProperties().getProperty('MAILER_PASSWORD');
  const r = UrlFetchApp.fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${IN.apiKey}`, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: IN.login, password: pw, returnSecureToken: true }),
  });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.idToken) throw new Error('Could not sign in to the desk database: ' + ((j.error && j.error.message) || r.getResponseCode()));
  return j.idToken;
}
