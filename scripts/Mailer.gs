/**
 * City Club Hotels statement mailer (Google Apps Script).
 *
 * Runs as accounts@thehappyhomeza.com. Every 5 minutes it looks in the statements
 * site's outbox for emails that are due, sends each one with its PDF from this
 * Gmail account, and marks it sent (or failed, with the reason) so the Final tab
 * shows what happened. Sent mail appears in this account's Sent folder.
 * Josh's Desk task alerts (kind 'pa', no PDF) are sent by a second copy of this same script
 * installed in the josh@boasouthafrica.com Google account (same MAILER_PASSWORD property, run setup()),
 * so they come from josh@boasouthafrica.com. Each copy only sends its own emails.
 *
 * Setup (once): see "Email setup.md". In short: put the mailer password in
 * Project Settings > Script properties as MAILER_PASSWORD, then run setup().
 */
const CFG = {
  apiKey: 'AIzaSyBJFtalanOP2bxe4RPz9lGrAFKujINzOEE',   // not secret: says which Firebase project
  project: 'club-club-statements',
  sender: 'accounts@thehappyhomeza.com',
  senderName: 'City Club Hotels Accounts',
  paSender: 'josh@boasouthafrica.com',                 // a second copy runs in this account for Josh's Desk alerts
  authBase: 'https://identitytoolkit.googleapis.com',
  dbBase: 'https://firestore.googleapis.com',
};

/** Run once after adding MAILER_PASSWORD. Creates the 5-minute timer and does a first run. */
function setup() {
  if (!PropertiesService.getScriptProperties().getProperty('MAILER_PASSWORD')) {
    throw new Error('Add MAILER_PASSWORD under Project Settings > Script properties first.');
  }
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendDue').forEach(t => ScriptApp.deleteTrigger(t)); // keeps the Beds24 timer
  ScriptApp.newTrigger('sendDue').timeBased().everyMinutes(5).create();
  const n = sendDue();
  Logger.log('Mailer is running. Sent now: ' + n);
}

/** Sends every queued email whose send time has passed. Returns how many were sent. */
function sendDue() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return 0; // the previous run is still busy
  let sent = 0;
  try {
    const tok = signIn_();
    const rows = call_(tok, 'post', `${docs_()}:runQuery`, {
      structuredQuery: {
        from: [{ collectionId: 'outbox' }],
        where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'queued' } } },
        limit: 300,
      },
    }) || [];
    const now = new Date().toISOString();
    const me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
    for (const r of rows) {
      if (!r.document) continue;
      const d = r.document, f = d.fields || {};
      if (String(val_(f.sendAt) || '') > now) continue; // not due yet
      // Josh's Desk alerts carry sendAs (josh@boasouthafrica.com): only the copy of this script running in
      // that Google account sends them, from that address. That copy sends nothing else.
      const sendAs = String(val_(f.sendAs) || '').toLowerCase();
      if (sendAs ? sendAs !== me : me === CFG.paSender) continue;
      // Re-read just before sending so a cancel from the site wins, then claim it.
      // One email that can't be read must never hold up the rest.
      let fresh;
      try { fresh = call_(tok, 'get', url_(d.name)); } catch (e) { Logger.log('Skipped ' + d.name + ': ' + e.message); continue; }
      if (!fresh || val_((fresh.fields || {}).status) !== 'queued') continue;
      if (!patch_(tok, d.name, { status: 'sending' })) continue;
      try {
        const to = (val_(f.to) || []).join(',');
        if (!to) throw new Error('No email address');
        // Josh's Desk task alerts (kind 'pa') have no PDF and their own sender name
        const opts = { name: val_(f.fromName) || CFG.senderName };
        const cc = (val_(f.cc) || []).join(',');      // Josh's Desk: people copied on a task
        if (cc) opts.cc = cc;
        if (val_(f.pdf)) opts.attachments = [Utilities.newBlob(Utilities.base64Decode(val_(f.pdf)), 'application/pdf', val_(f.filename) || 'Statement.pdf')];
        if (!sendAs && me !== CFG.sender) opts.from = CFG.sender; // running as someone else: needs a "Send mail as" alias
        GmailApp.sendEmail(to, val_(f.subject) || 'Owner statement', val_(f.body) || '', opts);
        patch_(tok, d.name, { status: 'sent', sentAt: new Date().toISOString(), pdf: '' });
        sent++;
      } catch (e) {
        patch_(tok, d.name, { status: 'failed', error: String((e && e.message) || e).slice(0, 300) });
      }
    }
  } finally {
    lock.releaseLock();
  }
  return sent;
}

/** A document's web address. Pooled statements have "+" in their id, which must be escaped. */
function url_(name) { return `${CFG.dbBase}/v1/` + name.split('/').map(encodeURIComponent).join('/'); }

function docs_() { return `${CFG.dbBase}/v1/projects/${CFG.project}/databases/(default)/documents`; }

function signIn_() {
  const pw = PropertiesService.getScriptProperties().getProperty('MAILER_PASSWORD');
  const r = UrlFetchApp.fetch(`${CFG.authBase}/v1/accounts:signInWithPassword?key=${CFG.apiKey}`, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: CFG.sender, password: pw, returnSecureToken: true }),
  });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.idToken) throw new Error('Mailer could not sign in to Firebase: ' + ((j.error && j.error.message) || r.getResponseCode()));
  return j.idToken;
}

function call_(tok, method, url, body) {
  const r = UrlFetchApp.fetch(url, {
    method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok }, payload: body ? JSON.stringify(body) : undefined,
  });
  if (r.getResponseCode() !== 200) throw new Error('Firestore ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || 'null');
}

/** Updates only the given fields of an existing outbox email. */
function patch_(tok, name, fields) {
  const q = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k);
  q.push('currentDocument.exists=true');
  const body = { fields: {} };
  Object.keys(fields).forEach(k => { body.fields[k] = { stringValue: String(fields[k]) }; });
  const r = UrlFetchApp.fetch(`${url_(name)}?${q.join('&')}`, {
    method: 'patch', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok }, payload: JSON.stringify(body),
  });
  return r.getResponseCode() === 200;
}

function val_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val_);
  if ('mapValue' in v) { const o = {}; Object.entries(v.mapValue.fields || {}).forEach(([k, x]) => { o[k] = val_(x); }); return o; }
  return null;
}
