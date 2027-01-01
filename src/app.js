/* City Club Hotels owner statements: storage and screens. */
'use strict';
(function () {
const H = window.HH;
const $ = (sel, el) => (el || document).querySelector(sel);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STAGES = [
  { key: 'draft', tab: 'review', label: 'To review', step: '2' },
  { key: 'approved', tab: 'current', label: 'Current statements', step: '3' },
  { key: 'final', tab: 'final', label: 'Final', step: '4' },
];
const STAGE_BY_TAB = Object.fromEntries(STAGES.map(s => [s.tab, s]));

/* ------------------------------------------------------------------ storage
   On claude.ai the statements live in the page's own database, so they follow
   you to any device. On the Netlify copy they live in Firebase (FB below).
   Opened as a file on your computer they stay in that browser. */
const FB = { on: !!(window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey), db: null, user: null };
// Firestore with the same doc/collection shape as the claude.ai db. Each doc is
// kept as one JSON string, so nested lists and odd keys save exactly as they are.
// Signed-off statements that go to owners. Accounts may download these; fixed rental
// and company units stay internal.
const ownerFinal = s => !!s && s.status === 'final' && ['Management', 'Fixed management'].includes(s.deal);
function FirebaseDb(fs) {
  const snap = x => ({ id: x.id, exists: x.exists, data: () => { const d = x.data(); return d && typeof d.json === 'string' ? JSON.parse(d.json) : d; } });
  return {
    fs, // raw Firestore for the email outbox (plain fields the mailer script can read)
    doc: p => { const r = fs.doc(p); return { id: r.id, path: p, get: async () => snap(await r.get()), set: d => r.set(Object.assign({ json: JSON.stringify(d), at: new Date().toISOString(), by: FB.user ? FB.user.email : '' }, /^months\/[^/]+\/statements\//.test(p) ? { ownerFinal: ownerFinal(d) } : {})), delete: () => r.delete() }; },
    // only signed-off owner statements: the one statements query the accounts login is allowed
    finals: async p => (await fs.collection(p).where('ownerFinal', '==', true).get()).docs.map(snap),
    collection: p => ({ path: p, doc: id => FirebaseDb(fs).doc(p + '/' + id), get: async () => { const q = await fs.collection(p).get(); const docs = q.docs.map(snap); return { docs, size: docs.length, empty: !docs.length }; } }),
  };
}
function DbStore(db) {
  const chains = new Map();
  const queue = (path, fn) => {
    const p = (chains.get(path) || Promise.resolve()).then(fn, fn);
    chains.set(path, p.catch(() => {}));
    return p;
  };
  return {
    kind: 'db',
    async listMonths() { const q = await db.collection('months').get(); return q.docs.map(d => d.data()); },
    async getStatements(id) { const q = await db.collection(`months/${id}/statements`).get(); return q.docs.map(d => Object.assign({}, d.data())); },
    async getOwnerFinals(id) {
      if (db.finals) return (await db.finals(`months/${id}/statements`)).map(d => Object.assign({}, d.data()));
      const q = await db.collection(`months/${id}/statements`).get(); return q.docs.map(d => d.data()).filter(ownerFinal);
    },
    saveMonth(m) { return queue('m/' + m.id, () => db.doc(`months/${m.id}`).set(m)); },
    saveStatement(id, s) { const body = JSON.parse(JSON.stringify(s)); return queue(`s/${id}/${s.acc}`, () => db.doc(`months/${id}/statements/${s.acc}`).set(body)); },
    async listExpMonths() { const q = await db.collection('exp').get(); return q.docs.map(d => d.data()); },
    async getExpUnits(id) { const q = await db.collection(`exp/${id}/units`).get(); return q.docs.map(d => Object.assign({}, d.data())); },
    saveExpMonth(m) { return queue('exp/' + m.id, () => db.doc(`exp/${m.id}`).set(JSON.parse(JSON.stringify(m)))); },
    saveExpUnit(id, d) { return queue(`exp/${id}/${d.acc}`, () => db.doc(`exp/${id}/units/${d.acc}`).set(JSON.parse(JSON.stringify(d)))); },
    async getOwners() { const d = await db.doc('config/owners').get(); return d.exists ? Object.assign({}, d.data().list || {}) : {}; },
    saveOwners(o) { return queue('own', () => db.doc('config/owners').set({ list: JSON.parse(JSON.stringify(o)) })); },
    async getMail() { const d = await db.doc('config/mail').get(); return d.exists ? Object.assign({}, d.data()) : null; },
    // payout totals from before the site was used (office only, never on PDFs)
    async getHistory(id) { const d = await db.doc('history/' + id).get(); return d.exists ? Object.assign({}, d.data()) : null; },
    async listContacts() { const q = await db.collection('contacts').get(); return q.docs.map(d => Object.assign({}, d.data())); },
    saveContact(c) { return queue('c/' + c.id, () => db.doc('contacts/' + c.id).set(JSON.parse(JSON.stringify(c)))); },
    deleteContact(id) { return queue('c/' + id, () => db.doc('contacts/' + id).delete()); },
    saveMail(m) { return queue('mail', () => db.doc('config/mail').set(JSON.parse(JSON.stringify(m)))); },
    // Beds24 live revenue, saved by the Beds24 sync script (Netlify copy only)
    async getB24(id) { const d = await db.doc('beds24/' + id).get(); return d.exists ? Object.assign({}, d.data()) : null; },
    askB24(req) { return db.doc('beds24/request').set(JSON.parse(JSON.stringify(req))); },
    async getSource(id) { const d = await db.doc(`months/${id}/source/files`).get(); return d.exists ? d.data() : null; },
    saveSource(id, src) { return queue('src/' + id, () => db.doc(`months/${id}/source/files`).set(JSON.parse(JSON.stringify(src)))); },
    deleteStatement(id, acc) { return queue(`s/${id}/${acc}`, () => db.doc(`months/${id}/statements/${acc}`).delete()); },
    // a copy of every final statement as it was when the month was closed off
    async saveClosed(id, list) { for (const x of list) await db.doc(`months/${id}/closed/${x.acc}`).set(JSON.parse(JSON.stringify(x))); },
    async deleteMonth(id) {
      const q = await db.collection(`months/${id}/statements`).get();
      for (const d of q.docs) await db.doc(`months/${id}/statements/${d.id}`).delete();
      try { await db.doc(`months/${id}/source/files`).delete(); } catch (e) { /* none */ }
      await db.doc(`months/${id}`).delete();
    },
    async getOverrides() { const d = await db.doc('config/overrides').get(); return d.exists ? Object.assign({}, d.data().accs || {}) : {}; },
    saveOverrides(o) { return queue('ov', () => db.doc('config/overrides').set({ accs: o })); },
    // owners' bank details for the Bank payouts tab (office only)
    async getPayees() { const d = await db.doc('config/payees').get(); return d.exists ? Object.assign({}, d.data()) : null; },
    savePayees(c) { return queue('payees', () => db.doc('config/payees').set(c)); },
    // notice periods (planning only, office only)
    async getLeaving() { const d = await db.doc('config/leaving').get(); return d.exists ? Object.assign({}, d.data().list || {}) : {}; },
    saveLeaving(l) { return queue('lv', () => db.doc('config/leaving').set({ list: JSON.parse(JSON.stringify(l)) })); },
  };
}
function LocalStore() {
  const KEY = 'city-club-statements-v1';
  let mem = { months: {}, overrides: {} };
  try { const raw = localStorage.getItem(KEY); if (raw) mem = JSON.parse(raw); } catch (e) { /* storage blocked */ }
  const flush = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { toast('This browser would not save. Download your ZIP before closing.'); } };
  return {
    kind: 'local',
    async listMonths() { return Object.values(mem.months).map(m => m.meta); },
    async getStatements(id) { return Object.values((mem.months[id] || {}).statements || {}).map(s => JSON.parse(JSON.stringify(s))); },
    async saveMonth(m) { (mem.months[m.id] = mem.months[m.id] || { statements: {} }).meta = m; flush(); },
    async saveStatement(id, s) { (mem.months[id] = mem.months[id] || { statements: {} }).statements[s.acc] = JSON.parse(JSON.stringify(s)); flush(); },
    async listExpMonths() { return Object.values(mem.exp || {}).map(x => x.meta).filter(Boolean); },
    async getExpUnits(id) { return Object.values(((mem.exp || {})[id] || {}).units || {}).map(d => JSON.parse(JSON.stringify(d))); },
    async saveExpMonth(m) { mem.exp = mem.exp || {}; (mem.exp[m.id] = mem.exp[m.id] || { units: {} }).meta = JSON.parse(JSON.stringify(m)); flush(); },
    async saveExpUnit(id, d) { mem.exp = mem.exp || {}; (mem.exp[id] = mem.exp[id] || { units: {} }).units[d.acc] = JSON.parse(JSON.stringify(d)); flush(); },
    async getOwners() { return Object.assign({}, mem.owners || {}); },
    async saveOwners(o) { mem.owners = JSON.parse(JSON.stringify(o)); flush(); },
    async getMail() { return mem.mail || null; },
    async getHistory() { return null; },
    async listContacts() { return Object.values(mem.contacts || {}).map(c => JSON.parse(JSON.stringify(c))); },
    async saveContact(c) { mem.contacts = mem.contacts || {}; mem.contacts[c.id] = JSON.parse(JSON.stringify(c)); flush(); },
    async deleteContact(id) { if (mem.contacts) delete mem.contacts[id]; flush(); },
    async saveMail(m) { mem.mail = JSON.parse(JSON.stringify(m)); flush(); },
    async getSource(id) { return (mem.months[id] || {}).source || null; },
    async saveSource(id, src) { (mem.months[id] = mem.months[id] || { statements: {} }).source = JSON.parse(JSON.stringify(src)); flush(); },
    async deleteStatement(id, acc) { const m = mem.months[id]; if (m && m.statements) delete m.statements[acc]; flush(); },
    async saveClosed(id, list) { (mem.months[id] = mem.months[id] || { statements: {} }).closed = Object.fromEntries(list.map(x => [x.acc, JSON.parse(JSON.stringify(x))])); flush(); },
    async deleteMonth(id) { delete mem.months[id]; flush(); },
    async getOverrides() { return Object.assign({}, mem.overrides || {}); },
    async saveOverrides(o) { mem.overrides = o; flush(); },
    async getPayees() { return mem.payees ? JSON.parse(JSON.stringify(mem.payees)) : null; },
    async savePayees(c) { mem.payees = JSON.parse(JSON.stringify(c)); flush(); },
    async getLeaving() { return JSON.parse(JSON.stringify(mem.leaving || {})); },
    async saveLeaving(l) { mem.leaving = JSON.parse(JSON.stringify(l)); flush(); },
  };
}

/* ------------------------------------------------------------------ state */
const state = {
  sel: new Set(), outbox: [], mailUi: {}, mail: null, po: { cfg: null },
  store: null, months: [], monthId: null, statements: new Map(), overrides: {}, ownersSaved: {}, source: null,
  own: { sel: null, q: '', modal: null, form: null, level: 'list' }, prevCache: {},
  tab: 'upload', building: null, acc: null, level: 'building',
  upload: { revenue: null, expenses: null, revFile: '', expFile: '', error: '' },
  confirm: null, busy: '', downloads: null,
  b24: { status: null, docs: {}, asked: null, loaded: false, cmp: null },
  hist: { rows: null, loading: false, b: null, o: null, acc: null, level: 'building' },
};
if (window.FIREBASE_EMULATOR) { window.__state = state; window.__qm = (...x) => queueMail(...x); } // local tests only
function pref(k, v) {
  try { if (v === undefined) return localStorage.getItem('hh-pref-' + k); localStorage.setItem('hh-pref-' + k, v); } catch (e) { return null; }
}

let toastTimer;
function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

function monthMeta(id) { return state.months.find(m => m.id === id); }
// A closed-off month: its final statements are locked (no reopening, no changes, no re-upload).
function isClosed(id) { return !!(monthMeta(id || state.monthId) || {}).closed; }
function list() { return [...state.statements.values()]; }
function inStage(key) { return list().filter(s => s.status === key); }
function summarise() {
  const all = list();
  return {
    draft: all.filter(s => s.status === 'draft').length,
    approved: all.filter(s => s.status === 'approved').length,
    final: all.filter(s => s.status === 'final').length,
    total: H.round2(all.reduce((t, s) => t + paid(s), 0)),
    count: all.length,
  };
}
async function saveMonthSummary() {
  const m = monthMeta(state.monthId);
  if (!m) return;
  Object.assign(m, { summary: summarise(), updatedAt: new Date().toISOString() });
  await state.store.saveMonth(m);
}
const summaryTimer = { t: null };
function saveMonthSummarySoon() { clearTimeout(summaryTimer.t); summaryTimer.t = setTimeout(saveMonthSummary, 1200); }

/* ------------------------------------------------------------------ loading */
async function start() {
  render();
  let store = FB.db ? DbStore(FB.db) : null;
  if (!store && window.claude && typeof window.claude.use === 'function') {
    try {
      const db = await window.claude.use('db');
      if (db) store = DbStore(db);
      state.downloads = await window.claude.use('downloads');
    } catch (e) { store = null; }
  }
  state.store = store || LocalStore();
  if (FB.on) { await loadTeam(); await loadNotices(); }
  try {
    state.months = (await state.store.listMonths()).sort((a, b) => b.id.localeCompare(a.id));
    state.overrides = await state.store.getOverrides();
    H.loadAddedUnits(state.overrides);
    state.ownersSaved = await state.store.getOwners();
    try { state.leaving = state.store.getLeaving ? await state.store.getLeaving() : {}; } catch (e) { state.leaving = {}; }
    try { state.mail = state.store.getMail ? await state.store.getMail() : null; } catch (e) { state.mail = null; }
  } catch (e) {
    state.store = LocalStore();
    state.months = (await state.store.listMonths()).sort((a, b) => b.id.localeCompare(a.id));
  }
  if (b24On()) { state.b24.lastTick = Date.now(); try { await loadB24(); } catch (e) { /* next poll */ } }
  const want = pref('month');
  const id = state.months.some(m => m.id === want) ? want : (state.months[0] && state.months[0].id);
  if (id) await openMonth(id, true);
  else { state.tab = 'upload'; render(); }
}
/* company, reg and VAT on statements not yet signed off follow Manage owners (never the figures) */
async function refreshInvoiceDetails(id) {
  const c = ctx();
  for (const s of state.statements.values()) {
    if (s.status === 'final') continue;
    const rows = s.acc.split('+').map(a => H.byAcc.get(a)).filter(Boolean); if (!rows.length) continue;
    const u = H.resolveUnit(rows[0], id, c);
    if ((s.company || '') === u.company && (s.regNo || '') === u.regNo && (s.vatNo || '') === u.vatNo) continue;
    Object.assign(s, { company: u.company, regNo: u.regNo, vatNo: u.vatNo });
    await state.store.saveStatement(id, s);
  }
}
async function openMonth(id, keepTab) {
  state.monthId = id; pref('month', id); state.prevCache = {}; state.po.dl = null;
  state.statements = new Map();
  state.busy = 'Opening ' + H.monthLabel(id) + '…'; render();
  const rows = await state.store.getStatements(id);
  for (const s of rows) state.statements.set(s.acc, s);
  const meta = monthMeta(id);
  const covered = new Set([...state.statements.values()].flatMap(s => s.acc.split('+')));
  // statements made before pooling (or before an owner change) are merged here while still untouched drafts
  const held = new Set([...state.statements.values()].filter(s => s.status !== 'draft' || s.edited).flatMap(s => s.acc.split('+')));
  const fixable = H.statementGroups(ctx(), id).some(g => !state.statements.has(H.groupKey(g)) && !g.some(r => held.has(r.acc)));
  if (meta && fixable) { try { await reconcile(id); } catch (e) { /* try again next time */ } }
  if (meta && !isClosed(id)) { try { await refreshInvoiceDetails(id); } catch (e) { /* next open */ } }
  if (FB.db && !pref('finalMark:' + id)) { // finals saved before the accounts Final tab existed
    try { for (const s of state.statements.values()) if (s.status === 'final') await state.store.saveStatement(id, s); pref('finalMark:' + id, '1'); } catch (e) { /* next open */ }
  }
  state.expDocs = null; state.expMeta = null; state.sel = new Set();
  await loadOutbox();
  await syncContacts();
  await syncExpIn(id);
  syncExpOut(id);
  if (b24On()) { try { state.b24.lastTick = Date.now(); await loadB24(); await applyLive(id); } catch (e) { /* next poll */ } }
  if (meta && !meta.leftOut) {
    try { const src = await state.store.getSource(id); const lo = computeLeftOut(id, src); if (lo) { meta.leftOut = lo; state.source = Object.assign({ id }, src); state.store.saveMonth(meta); } } catch (e) { /* no stored upload */ }
  }
  state.busy = '';
  state.building = null; state.acc = null; state.level = 'building';
  if (!keepTab || state.tab === 'upload') {
    const sm = summarise();
    state.tab = sm.draft ? 'review' : sm.approved ? 'current' : sm.final ? 'final' : 'upload';
  }
  const saved = pref('tab');
  if (keepTab && saved && saved !== 'upload') state.tab = saved;
  render();
}

/* ------------------------------------------------------------------ actions */
const pending = new Map();
// Who did it: the signed-in email on the Netlify copy, otherwise the office.
function whoAmI() { return FB.user && FB.user.email ? FB.user.email : (state.role === 'accounts' ? 'Accounts' : 'Office'); }
function logTo(s, what, by) { s.history = (s.history || []).concat({ at: new Date().toISOString(), what, by: by || whoAmI() }).slice(-60); }
function touch(s, what) {
  s.updatedAt = new Date().toISOString();
  if (what) logTo(s, what);
  clearTimeout(pending.get(s.acc));
  pending.set(s.acc, setTimeout(() => {
    pending.delete(s.acc);
    state.store.saveStatement(state.monthId, s).then(() => { const el = $('#saved'); if (el) el.textContent = 'Saved'; })
      .catch(e => toast(e && e.code === 'quota_exceeded' ? 'Storage is full. Delete an old month in History.' : 'Could not save. Check your connection.'));
  }, what ? 0 : 700));
  saveMonthSummarySoon();
  syncExpOutSoon();
}
function setStatus(s, status) {
  const words = { draft: 'Sent back to review', approved: 'Approved', final: 'Signed off' };
  const was = s.status;
  if (was === 'final' && status !== 'final' && isClosed()) { toast(`${H.monthLabel(state.monthId)} is closed off. Reopen the month first.`); return; }
  s.status = status;
  if (status === 'final' && was !== 'final') autoMail(s).catch(() => toast('Could not queue the email for ' + (s.owner || s.acc)));
  if (was === 'final' && status !== 'final') cancelMail(s.acc).then(n => { if (n) toast('Its scheduled email was cancelled'); });
  if (status === 'approved') s.approvedAt = new Date().toISOString();
  if (status === 'final') s.finalAt = new Date().toISOString();
  touch(s, words[status]);
}
function nextInStage(acc, key) {
  const items = ownersFor(state.building, key);
  const i = items.findIndex(s => s.acc === acc);
  const rest = items.filter(s => s.acc !== acc);
  return rest[i] || rest[i - 1] || rest[0] || null;
}

async function handleFiles(files, slot) {
  state.upload.error = '';
  for (const f of files) {
    try {
      state.busy = 'Reading ' + f.name + '…'; render();
      let kind, data;
      if (slot === 'revenue') {
        const r = await H.readRevenue(f);
        if (r.period && r.lines.length) { kind = 'revenue'; data = r; } else ({ kind, data } = await H.readAny(f));
      } else if (slot === 'expenses') {
        try { data = await H.readExpenses(f); kind = 'expenses'; if (!data.length) throw new Error(); }
        catch (e) { ({ kind, data } = await H.readAny(f)); }
      } else ({ kind, data } = await H.readAny(f));
      if (kind === 'revenue') { state.upload.revenue = data; state.upload.revFile = f.name; }
      else { state.upload.expenses = data; state.upload.expFile = f.name; }
      if (slot && kind !== slot) toast(`${f.name} is the ${kind === 'revenue' ? 'revenue export' : 'expenses sheet'}, so it went in that box.`);
    } catch (e) {
      state.upload.error = f.name + ': ' + e.message;
    }
  }
  state.busy = ''; render();
}
function uploadMonthId() {
  if (state.upload.liveId) return state.upload.liveId;
  const r = state.upload.revenue;
  if (r && r.period) return H.monthId(r.period.year, r.period.month);
  return state.monthId;
}
async function createOrUpdate() {
  const id = uploadMonthId();
  if (!id) return;
  if (isClosed(id)) { state.upload.error = `${H.monthLabel(id)} is closed off. Reopen the month on its Final tab before uploading again.`; render(); return; }
  const up = state.upload;
  const rev = up.live || (up.revenue ? H.mapRevenue(up.revenue.lines) : null);
  const exp = up.expenses;
  const exists = monthMeta(id);
  state.busy = (exists ? 'Updating ' : 'Creating ') + H.monthLabel(id) + ' statements…'; render();
  if (state.monthId !== id) {
    state.monthId = id; state.statements = new Map();
    for (const s of await state.store.getStatements(id)) state.statements.set(s.acc, s);
  }
  const now = new Date().toISOString();
  const meta = exists || { id, label: H.monthLabel(id), createdAt: now };
  if (up.revFile) meta.revenueFile = up.revFile;
  if (up.live) meta.revenueFile = 'Beds24 live';
  if (up.expFile) meta.expensesFile = up.expFile;
  delete meta.started;
  meta.unmatchedRevenue = rev ? rev.unmatched : (meta.unmatchedRevenue || []);
  meta.unmatchedExpenses = exp ? exp.filter(e => !e.acc && (e.items.length || e.total)).map(e => e.label) : (meta.unmatchedExpenses || []);
  if (!exists) state.months.unshift(meta);
  state.months.sort((a, b) => b.id.localeCompare(a.id));
  let res;
  try {
    res = await reconcile(id, { rev, exp });
    meta.summary = summarise(); meta.updatedAt = now;
    await state.store.saveMonth(meta);
  } catch (e) {
    state.busy = ''; state.upload.error = 'Saving failed part way. Press the button again to finish. (' + (e.message || e.code || e) + ')'; render(); return;
  }
  const made = res.made, updated = res.updated, kept = res.kept;
  pref('month', id);
  state.upload = { revenue: null, expenses: null, revFile: '', expFile: '', error: '' };
  state.busy = ''; state.tab = 'review'; state.building = null; state.acc = null; state.level = 'building';
  render();
  toast(exists ? `${updated} drafts updated, ${kept} left as they were` : `${made} statements ready to review`);
  if (res.typedExp && res.typedExp.length) toast(`Expenses were typed in by hand on ${res.typedExp.length === 1 ? 'this statement' : 'these statements'}, so the sheet did not replace them: ${res.typedExp.join(', ')}`);
}

async function saveBlob(filename, blob) {
  if (state.downloads) {
    try { await state.downloads.save({ filename, data: blob }); return; }
    catch (e) { if (e && e.code === 'declined') return; if (e && e.code !== 'unavailable' && e.code !== 'not_granted') { toast('Download failed: ' + (e.message || e.code)); return; } }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
async function downloadOne(s, shareIdx) {
  try {
    state.busy = 'Making PDF…'; render();
    const sh = H.shares(s, H.compute(s).payout);
    if (sh.length && shareIdx == null) await saveBlob(H.fileName(s, state.monthId).replace(/\.pdf$/, ' - all owners.zip'), await H.zipStatements([s], state.monthId));
    else { const share = shareIdx == null ? null : sh[shareIdx]; await saveBlob(H.fileName(s, state.monthId, share), await H.statementPdf(s, state.monthId, share)); }
  }
  catch (e) { toast(e.message || 'Could not make the PDF'); }
  state.busy = ''; render();
}
async function downloadZip(stmts, id, label) {
  try {
    state.busy = `Making ${stmts.length} PDFs…`; render();
    const blob = await H.zipStatements(stmts, id);
    await saveBlob(`${H.SET['Trading as']} Owner Statements - ${H.monthLabel(id)}${label ? ' - ' + label : ''}.zip`, blob);
  } catch (e) { toast(e.message || 'Could not make the ZIP'); }
  state.busy = ''; render();
}

/* ------------------------------------------------------------------ Beds24 live revenue
   The Beds24 sync script (Apps Script, next to the mailer) saves each month's bookings to
   beds24/{month} once a day (6 AM), or within 5 minutes of "Refresh now". beds24/status says
   when each month was last saved. A month made from Beds24 follows it: its drafts update by
   themselves. A month made from an uploaded report keeps it until the office switches it over. */
const B24_POLL = 5 * 60000;
function b24On() { return !!(FB.on && FB.db && state.store && state.store.getB24 && state.role !== 'accounts'); }
function editing() { const a = document.activeElement; return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== 'gs'); }
function agoText(iso) {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  const at = new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago (${at})` : at;
}
/** Reads the sync status and any month that changed since last time. True when something new came in. */
async function loadB24() {
  if (!b24On()) return false;
  const b = state.b24; let changed = false;
  try {
    const st = await state.store.getB24('status');
    b.status = st; b.loaded = true;
    if (b.asked && st && st.at && st.at >= b.asked) b.asked = null;
    if (b.asked && Date.now() - new Date(b.asked) > 12 * 60000) b.asked = null; // give up waiting
    const months = (st && st.months) || {};
    for (const [id, at] of Object.entries(months)) {
      if (b.docs[id] && b.docs[id].at === at) continue;
      const d = await state.store.getB24(id);
      if (d) { b.docs[id] = d; changed = true; }
    }
  } catch (e) { b.loaded = true; }
  return changed;
}
async function monthSource(id) {
  if (state.source && state.source.id === id) return state.source;
  try { return await state.store.getSource(id); } catch (e) { return null; }
}
/** Puts the latest Beds24 figures into the open month when it follows Beds24 (or force: switch it over). */
async function applyLive(id, force) {
  const doc = state.b24.docs[id], meta = monthMeta(id);
  if (!doc || !meta || isClosed(id) || id !== state.monthId) return null;
  if (!force && editing()) return null; // never pull figures from under someone typing
  const src = await monthSource(id);
  const live = src && !src.derived && src.rev && src.rev.live;
  const empty = meta.started && !state.statements.size;
  if (!force && !live && !empty) return null; // made from an uploaded report: switching is the office's call
  if (!force && live && live.at === doc.at) return null;
  const rev = H.beds24Revenue(doc, id);
  delete meta.started; meta.revenueFile = 'Beds24 live'; meta.unmatchedRevenue = rev.unmatched;
  return reconcile(id, { rev });
}
async function b24Tick() {
  if (!b24On()) return;
  state.b24.lastTick = Date.now();
  const changed = await loadB24();
  let res = null;
  if (changed && state.monthId) { try { res = await applyLive(state.monthId); } catch (e) { /* next poll */ } }
  if (res && (res.made || res.updated)) toast(`New Beds24 figures: ${res.made + res.updated} draft${res.made + res.updated === 1 ? '' : 's'} updated`);
  if (!editing() && (changed || state.tab === 'upload')) render();
}
setInterval(() => { const b = state.b24; if (b24On() && (b.asked ? true : Date.now() - (b.lastTick || 0) >= B24_POLL)) b24Tick(); }, 30000);
window.addEventListener('focus', () => { if (b24On() && Date.now() - (state.b24.lastTick || 0) > 60000) b24Tick(); });
async function askB24(id) {
  const now = new Date().toISOString(), cur = thisMonthId();
  try {
    await state.store.askB24({ months: [...new Set([id || cur, cur])].filter(Boolean), at: now, by: whoAmI() });
    state.b24.asked = now; render();
  } catch (e) { toast('Could not reach the database. Check your connection.'); }
}
/* drafts that are not approved but were edited still take new Beds24 revenue, unless someone typed over it */
function revUntouched(s) {
  const same = (a, b) => Math.abs(H.toNum(a) - H.toNum(b)) < 0.005;
  if (s.parts ? s.parts.some(p => p.revOrig != null && !same(p.rev, p.revOrig)) : (s.revOrig != null && !same(s.rev, s.revOrig))) return false;
  return s.directOrig != null ? same(s.direct, s.directOrig) : !H.toNum(s.direct);
}
function takeLiveRev(cur, f) {
  let co = false;
  const coSame = cur.arrivalsOrig != null ? H.toNum(cur.arrivals) === H.toNum(cur.arrivalsOrig) : !H.toNum(cur.arrivals);
  if (coSame && f.coCount && JSON.stringify(cur.coCount) !== JSON.stringify(f.coCount)) { cur.coCount = f.coCount; cur.arrivals = f.arrivals; cur.arrivalsOrig = f.arrivalsOrig; co = true; }
  if (!revUntouched(cur)) return co;
  const before = JSON.stringify([cur.rev, cur.direct, cur.revLines, cur.parts]);
  for (const k of ['rev', 'revOrig', 'direct', 'directOrig', 'revLines', 'live']) cur[k] = f[k];
  if (cur.parts && f.parts) for (const p of cur.parts) { const q = f.parts.find(x => x.acc === p.acc); if (q) Object.assign(p, { rev: q.rev, revOrig: q.revOrig, direct: q.direct, directOrig: q.directOrig }); }
  return co || before !== JSON.stringify([cur.rev, cur.direct, cur.revLines, cur.parts]);
}
/* an edited draft still takes a newly uploaded expenses sheet, unless its expenses were typed in by hand
   (they differ from what the previous sheet gave, or from empty when there was no sheet before) */
function takeSheetExp(cur, f, prev) {
  const key = list => JSON.stringify((list || []).map(e => [String(e.label || ''), H.round2(H.toNum(e.amount))]).filter(e => e[0] || e[1]));
  const oiKey = o => JSON.stringify(o && (o.desc || H.toNum(o.amount)) ? [String(o.desc || ''), H.round2(H.toNum(o.amount))] : null);
  const before = JSON.stringify([cur.expenses, cur.otherIncome, cur.sheet]);
  // empty counts as untouched: an earlier upload may have skipped this draft, leaving it with nothing
  if (key(cur.expenses) !== '[]' && key(cur.expenses) !== key(prev ? prev.expenses : [])) return false;
  cur.expenses = f.expenses;
  if (oiKey(cur.otherIncome) === 'null' || oiKey(cur.otherIncome) === oiKey(prev ? prev.otherIncome : null)) cur.otherIncome = f.otherIncome;
  cur.sheet = f.sheet;
  return before !== JSON.stringify([cur.expenses, cur.otherIncome, cur.sheet]);
}
function b24Card() {
  if (!b24On()) return '';
  const b = state.b24, st = b.status;
  const h = '<h2>Live revenue from Beds24</h2>';
  if (!b.loaded) return `<section class="b24">${h}<p class="hint">Checking Beds24…</p></section>`;
  if (!st) return `<section class="b24">${h}<p style="margin:6px 0 0">Not connected yet. Once the Beds24 sync is set up (“Beds24 setup” in the project files), each month's revenue shows here by itself, split into Booking.com and direct bookings, and you no longer upload the revenue report.</p></section>`;
  const ids = Object.keys(b.docs).sort().reverse();
  return `<section class="b24">
    <div class="b24-h"><div>${h}<p class="hint">Updated ${esc(agoText(st.at))} · reads Beds24 once a day at 6 AM, or press Refresh now · Booking.com is booking revenue, everything else is direct</p></div>
      ${b.asked ? '<span class="hint">Asked Beds24 for fresh figures. Usually ready within 5 minutes.</span>' : '<button class="btn" data-act="b24-refresh">Refresh now</button>'}</div>
    ${st.error ? `<div class="note bad">The last Beds24 check failed: ${esc(st.error)}</div>` : ''}
    ${ids.map(b24MonthRow).join('') || '<p class="hint">No bookings saved yet.</p>'}
  </section>`;
}
function b24MonthRow(id) {
  const doc = state.b24.docs[id], t = H.beds24Totals(doc, id), meta = monthMeta(id), label = H.monthLabel(id);
  const live = meta && meta.revenueFile === 'Beds24 live';
  let act;
  if (meta && meta.closed) act = '<span class="chip">Closed off</span>';
  else if (!meta) act = `<button class="btn primary" data-act="b24-create" data-id="${id}">Make ${esc(label)} statements</button>`;
  else if (live || (meta.started && !meta.revenueFile)) act = `<span class="chip good">Statements follow Beds24</span>${id !== state.monthId ? ` <button class="btn link" data-act="b24-open" data-id="${id}">Open ${esc(label)}</button>` : ''}`;
  else if (state.confirm === 'b24-switch-' + id) act = `<span class="confirm">Drafts take the Beds24 figures, split into Booking.com and direct. Approved and signed-off statements stay as they are, and so does revenue you typed over. <button class="btn primary" data-act="b24-switch-yes" data-id="${id}">Yes, use Beds24</button><button class="btn" data-act="confirm-no">Cancel</button></span>`;
  else act = `<span class="hint">Made from an uploaded report.</span> <button class="btn link" data-act="b24-cmp" data-id="${id}">${state.b24.cmp && state.b24.cmp.id === id ? 'Hide comparison' : 'Compare with the report'}</button> <button class="btn" data-act="b24-switch" data-id="${id}">Use Beds24 for ${esc(label)}</button>`;
  const order = buildingOrder();
  const blds = t.buildings.slice().sort((a, b) => { const i = order.findIndex(p => H.norm(a.name).includes(H.norm(p))), j = order.findIndex(p => H.norm(b.name).includes(H.norm(p))); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.name.localeCompare(b.name); });
  return `<div class="b24-month">
    <div class="b24-top"><b>${esc(label)}${id === thisMonthId() ? ' so far' : ''}</b><span class="b24-act">${act}</span></div>
    <div class="b24-tiles"><div><span class="k">Booking.com</span><span class="v num">${H.money(t.booking)}</span></div><div><span class="k">Direct bookings</span><span class="v num">${H.money(t.direct)}</span></div><div><span class="k">Total</span><span class="v num">${H.money(H.round2(t.booking + t.direct))}</span></div><div><span class="k">Bookings</span><span class="v num">${t.n}</span></div></div>
    <details><summary>By building</summary><div class="table-wrap"><table class="t"><thead><tr><th>Building</th><th class="r">Booking.com</th><th class="r">Direct</th><th class="r">Total</th><th class="r">Bookings</th></tr></thead><tbody>
      ${blds.map(x => `<tr><td>${esc(x.name)}</td><td class="r num">${H.money(x.booking)}</td><td class="r num">${H.money(x.direct)}</td><td class="r num"><b>${H.money(H.round2(x.booking + x.direct))}</b></td><td class="r num">${x.n}</td></tr>`).join('')}
    </tbody></table></div></details>
    <details><summary>Where the bookings came from</summary><div class="table-wrap"><table class="t"><thead><tr><th>Channel in Beds24</th><th>Counted as</th><th class="r">Bookings</th><th class="r">Revenue</th></tr></thead><tbody>
      ${t.chans.map(c => `<tr><td>${esc(c.ch || '(none)')}</td><td>${c.bc ? 'Booking.com' : 'Direct'}</td><td class="r num">${c.n}</td><td class="r num">${H.money(c.amount)}</td></tr>`).join('')}
    </tbody></table></div></details>
    ${state.b24.cmp && state.b24.cmp.id === id ? b24Compare(id, t) : ''}
  </div>`;
}
/* the uploaded report next to Beds24, unit by unit */
function b24Compare(id, t) {
  const src = state.b24.cmp.src;
  if (!src) return '<p class="hint">Loading the uploaded report…</p>';
  if (!src.rev || src.rev.live) return '<p class="hint">There is no uploaded report for this month to compare with.</p>';
  const live = H.beds24Revenue(state.b24.docs[id], id).byAccount, up = src.rev.byAccount || {};
  const rows = [...new Set([...Object.keys(up), ...Object.keys(live)])].map(acc => {
    const u = H.toNum((up[acc] || {}).total), l = live[acc] || {}, bk = H.toNum(l.total), dr = H.toNum(l.direct);
    const r = H.byAcc.get(acc);
    return { acc, name: r ? `${r.property} ${r.unit ? (/^\d/.test(r.unit) ? 'Unit ' + r.unit : r.unit) : ''}` : acc, u, bk, dr, d: H.round2(bk + dr - u) };
  });
  const tu = H.round2(rows.reduce((a, r) => a + r.u, 0)), tl = H.round2(t.booking + t.direct);
  const diff = rows.filter(r => Math.abs(r.d) >= 1).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  return `<div class="b24-cmp"><p style="margin:4px 0">Uploaded report ${H.money(tu)} · Beds24 ${H.money(tl)} (Booking.com ${H.money(t.booking)} + direct ${H.money(t.direct)}) · difference ${H.moneySigned(H.round2(tl - tu))}. ${diff.length ? `${diff.length} unit${diff.length === 1 ? '' : 's'} differ by R1 or more:` : 'Every unit matches to within R1.'}</p>
    ${diff.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Unit</th><th class="r">Report</th><th class="r">Booking.com</th><th class="r">Direct</th><th class="r">Difference</th></tr></thead><tbody>
      ${diff.slice(0, 60).map(r => `<tr><td>${esc(r.name)}</td><td class="r num">${H.money(r.u)}</td><td class="r num">${H.money(r.bk)}</td><td class="r num">${H.money(r.dr)}</td><td class="r num">${H.moneySigned(r.d)}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    <p class="hint" style="margin:6px 0 0">Beds24 rooms that match no unit are not in this table. They show on To review under "on no statement".</p></div>`;
}
async function b24Action(act, t) {
  const id = t.dataset.id;
  if (act === 'b24-refresh') return askB24(state.monthId);
  if (act === 'b24-open') return openMonth(id);
  if (act === 'b24-cmp') {
    if (state.b24.cmp && state.b24.cmp.id === id) { state.b24.cmp = null; return render(); }
    state.b24.cmp = { id, src: null }; render();
    const src = await monthSource(id); if (state.b24.cmp && state.b24.cmp.id === id) state.b24.cmp.src = src || {};
    return render();
  }
  if (act === 'b24-switch') { state.confirm = 'b24-switch-' + id; return render(); }
  if (act === 'b24-switch-yes') {
    state.confirm = null;
    if (state.monthId !== id) await openMonth(id, true);
    state.busy = `Moving ${H.monthLabel(id)} to Beds24…`; render();
    try { const r = await applyLive(id, true); state.busy = ''; render(); toast(r ? `${H.monthLabel(id)} now follows Beds24: ${r.updated + r.made} drafts updated, ${r.kept} kept` : 'Nothing to change'); }
    catch (e) { state.busy = ''; render(); toast('Could not finish. Press the button again. (' + (e.message || e) + ')'); }
    return;
  }
  if (act === 'b24-create') {
    const doc = state.b24.docs[id]; if (!doc) return;
    state.upload.live = H.beds24Revenue(doc, id); state.upload.liveId = id;
    return createOrUpdate();
  }
}

/* ------------------------------------------------------------------ grouping */
function buildingOrder() {
  const seen = [];
  for (const r of H.byAcc.values()) if (!seen.includes(r.property)) seen.push(r.property);
  return seen;
}
function buildingsFor(key) {
  return buildingOrder().map(b => {
    const items = inStage(key).filter(s => s.building === b);
    return { name: b, items, flagged: items.filter(s => H.compute(s).checks.length).length, total: items.reduce((t, s) => t + paid(s), 0) };
  }).filter(b => b.items.length);
}
const DEAL_ORDER = ['Management', 'Fixed management', 'Fixed rental', 'Company owned'];
// Open and closed deal groups are remembered per building ('building|group').
const grpKey = (b, g) => b + '|' + g;
function collapsed() { try { return JSON.parse(pref('collapsed') || '[]'); } catch (e) { return []; } }
function toggleGroup(g) { const c = collapsed(); const i = c.indexOf(g); if (i < 0) c.push(g); else c.splice(i, 1); pref('collapsed', JSON.stringify(c)); }
function dealRank(s) { const i = DEAL_ORDER.indexOf(s.deal); return i < 0 ? 3 : i; }
function firstUnit(s) { return String(s.parts ? s.parts[0].unit : s.unit || ''); }
/* one register row can hold several apartments, e.g. "920, 518, 512" */
function aptCount(unit) { const u = String(unit || '').trim(); return u ? u.split(/\s*(?:,|&|\/|\band\b)\s*/i).filter(Boolean).length : 1; }
/* what is actually paid out: company-owned units stay in the company */
// Only Management and Fixed management are paid out at month end. Fixed rental is
// prepaid before the month and Company owned stays as retained earnings.
const PAID_DEALS = ['Management', 'Fixed management'];
function paid(s) { return PAID_DEALS.includes(s.deal) ? H.compute(s).payout : 0; }
// Payments to owners, ticked off on Final: s.paidOut = { '<co-owner index, -1 for one owner>': { at, by, amount } }
const payKey = i => String(i == null ? -1 : i);
function payRows(list) {
  return finalKeys(list.filter(s => PAID_DEALS.includes(s.deal))).map(r => Object.assign(r, { amount: r.p ? r.p.amount : H.compute(r.s).payout, rec: (r.s.paidOut || {})[payKey(r.i)] || null }));
}
function payTally(list) {
  const t = { paid: 0, unpaid: 0, nPaid: 0, nUnpaid: 0, changed: 0 };
  for (const r of payRows(list)) { if (r.rec) { t.paid += r.amount; t.nPaid++; if (Math.abs(H.toNum(r.rec.amount) - r.amount) > 0.004) t.changed++; } else { t.unpaid += r.amount; t.nUnpaid++; } }
  t.paid = H.round2(t.paid); t.unpaid = H.round2(t.unpaid); return t;
}
function setPaid(s, i, on) {
  const k = payKey(i), sh = i == null ? null : H.shares(s, H.compute(s).payout)[i], amount = sh ? sh.amount : H.compute(s).payout;
  s.paidOut = Object.assign({}, s.paidOut);
  if (on) s.paidOut[k] = { at: new Date().toISOString(), by: whoAmI(), amount };
  else delete s.paidOut[k];
  touch(s, `${sh ? sh.name + "'s payout" : 'Payout'} of ${H.money(amount)} marked ${on ? 'paid' : 'unpaid'}`);
}
function payButton(label, total) {
  return `<button class="sum-btn" data-act="pay-break" aria-expanded="${!!state.payOpen}"><span class="k">${esc(label)} <span class="caret" aria-hidden="true">▾</span></span><span class="v num">${H.money(total)}</span></button>`;
}
function payBreakdown(items, jump) {
  if (!state.payOpen) return '';
  const by = new Map();
  for (const s of items) { const v = paid(s); if (!PAID_DEALS.includes(s.deal)) continue; const b = by.get(s.building) || by.set(s.building, { n: 0, mg: 0, fm: 0 }).get(s.building); b.n++; if (s.deal === 'Management') b.mg += v; else b.fm += v; }
  const order = buildingOrder(), rows = [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const t = rows.reduce((a, [, x]) => ({ n: a.n + x.n, mg: a.mg + x.mg, fm: a.fm + x.fm }), { n: 0, mg: 0, fm: 0 });
  return `<div class="pay-break"><div class="table-wrap"><table class="t"><thead><tr><th>Building</th><th class="r">Statements</th><th class="r">Management</th><th class="r">Fixed management</th><th class="r">Payout</th></tr></thead><tbody>
    ${rows.map(([b, x]) => `<tr><td>${jump ? `<button class="btn link" style="padding-left:0" data-building="${esc(b)}">${esc(b)}</button>` : esc(b)}</td><td class="r num">${x.n}</td><td class="r num">${H.money(x.mg)}</td><td class="r num">${H.money(x.fm)}</td><td class="r num"><b>${H.money(x.mg + x.fm)}</b></td></tr>`).join('')}
    <tr class="tot"><td><b>Total</b></td><td class="r num">${t.n}</td><td class="r num">${H.money(t.mg)}</td><td class="r num">${H.money(t.fm)}</td><td class="r num"><b>${H.money(t.mg + t.fm)}</b></td></tr>
  </tbody></table></div><p class="hint" style="margin:6px 2px 0">Fixed rental (paid in advance) and Company owned (retained earnings) are left out.</p></div>`;
}
function unitCount(list) { return list.reduce((t, s) => t + (s.parts ? s.parts.reduce((n, p) => n + aptCount(p.unit), 0) : aptCount(s.unit)), 0); }
/* revenue in the upload that is on no statement this month */
function computeLeftOut(id, src) {
  if (!src || !src.rev || !src.rev.byAccount) return null;
  const covered = new Set();
  for (const s of state.statements.values()) for (const a of s.acc.split('+')) covered.add(a);
  const out = [];
  for (const [acc, x] of Object.entries(src.rev.byAccount)) {
    const tot = H.round2(H.toNum(x.total) + H.toNum(x.direct));
    if (covered.has(acc) || !tot) continue;
    const r = H.byAcc.get(acc); if (!r) continue;
    const u = H.resolveUnit(r, id, ctx());
    out.push({ acc, building: r.property, unit: r.unit || '', total: tot, owner: u.name,
      why: r.include !== 'Yes' && !(state.overrides[acc] && state.overrides[acc].active != null) ? (r.notes || 'marked "no statement" in the owner register') : 'removed in Manage owners' });
  }
  for (const l of src.rev.unmatched || []) out.push({ acc: null, building: l.building, unit: l.unit, total: H.round2(l.amount + H.toNum(l.direct)), why: src.rev.live ? 'a Beds24 room that is not in the owner register' : 'not in the owner register' });
  return out;
}
/* a revenue line on no statement: make it a unit in the site and give it an owner */
function allocGuess(building, unit) {
  const acc = H.accountForRevenue(building, unit);
  const props = [...new Set([...H.byAcc.values()].map(r => r.property))];
  const pre = acc && acc.includes('-') ? acc.split('-')[0] + '-' : null;
  const byPre = pre && [...H.byAcc.values()].find(r => r.acc.startsWith(pre));
  const nb = H.norm(building).replace(/^the /, '');
  const property = (byPre && byPre.property) || props.find(p => nb.includes(H.norm(p).replace(/^the /, '')) || H.norm(p).includes(nb)) || props[0];
  const num = (String(unit).match(/\d+[a-z]?/i) || [])[0];
  return { acc: acc && !H.byAcc.has(acc) ? acc : 'ADD-' + H.ownerSlug(building + ' ' + unit).slice(2).toUpperCase(), property, unit: num || String(unit) };
}
function allocDialog() {
  const m = state.alloc, book = H.ownerBook(state.ownersSaved);
  const owners = Object.values(book).filter(x => !x.archived).sort((a, b) => a.name.localeCompare(b.name));
  const props = [...new Set([...H.byAcc.values()].map(r => r.property))];
  const fixed = H.isFixed(m.deal);
  return `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true"><div class="panel-h"><h2>Allocate ${esc(m.raw.building)} ${esc(m.raw.unit)}</h2><button class="btn link" data-act="alloc-no">Close</button></div><div class="panel-b">
    <p style="margin:0 0 8px">${H.money(m.total)} of revenue this month. This adds the unit to the site and makes its statement. Future months include it too.</p>
    <div class="form">
      <div class="fld"><label for="al-p">Building</label><select class="ed wide" id="al-p" data-al="property">${props.map(p => `<option ${p === m.property ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
      <div class="fld"><label for="al-u">Unit</label><input class="ed" id="al-u" data-al="unit" value="${esc(m.unit)}" autocomplete="off"></div>
      <div class="fld"><label for="al-o">Owner</label><select class="ed wide" id="al-o" data-al="owner"><option value="">Choose an owner…</option><option value="__new" ${m.owner === '__new' ? 'selected' : ''}>+ A new owner</option>${owners.map(x => `<option value="${esc(x.id)}" ${x.id === m.owner ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      ${m.owner === '__new' ? `<div class="fld"><label for="al-n">New owner's name</label><input class="ed" id="al-n" data-al="newName" value="${esc(m.newName || '')}" autocomplete="off"></div>` : ''}
      <div class="fld"><label for="al-d">Deal</label><select class="ed wide" id="al-d" data-al="deal">${H.DEALS.map(d => `<option ${d === m.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      ${m.deal === H.COMPANY ? '' : fixed ? `<div class="fld"><label for="al-f">Fixed amount (R)</label><input class="ed" id="al-f" data-al="fixed" value="${esc(m.fixed)}" inputmode="decimal"></div>` : `<div class="fld"><label for="al-pct">Management fee %</label><input class="ed" id="al-pct" data-al="pct" value="${esc(m.pct)}" inputmode="decimal"></div>`}
    </div>
    ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
    <div class="modal-act"><button class="btn" data-act="alloc-no">Cancel</button><button class="btn primary" data-act="alloc-yes">Allocate and make the statement</button></div></div></div></div>`;
}
async function allocate() {
  const m = state.alloc, id = state.monthId, book = H.ownerBook(state.ownersSaved);
  let owner = m.owner;
  if (owner === '__new') {
    const name = String(m.newName || '').trim(); if (!name) { m.err = 'Type the new owner\'s name.'; return render(); }
    owner = H.ownerSlug(name); let i = 2; while (book[owner]) owner = H.ownerSlug(name) + '-' + i++;
    state.ownersSaved[owner] = { id: owner, name, email: '', company: '', phone: '', bank: '', notes: '', split: '', archived: false, log: [{ at: new Date().toISOString(), text: 'Owner created when allocating ' + m.raw.building + ' ' + m.raw.unit }] };
  }
  if (!owner) { m.err = 'Choose the owner.'; return render(); }
  if (!String(m.unit).trim()) { m.err = 'Type the unit number.'; return render(); }
  let acc = m.acc; while (H.byAcc.has(acc)) acc += 'X';
  const seq = Math.max(...[...H.byAcc.values()].map(r => r.seq || 0)) + 1;
  const unitDef = { property: m.property, unit: String(m.unit).trim(), seq, raw: { building: m.raw.building, unit: m.raw.unit }, at: new Date().toISOString(), by: whoAmI() };
  const terms = { unitDef, ownerId: owner, active: true, deal: m.deal, dealConfirmed: true };
  if (H.isFixed(m.deal)) { if (String(m.fixed).trim() !== '') terms.fixed = H.toNum(m.fixed); } else if (m.deal !== H.COMPANY) terms.mgmtPct = H.toNum(m.pct) / 100;
  state.overrides[acc] = terms; H.addUnit(acc, unitDef);
  const r = H.byAcc.get(acc);
  logOwner(owner, `${H.monthLabel(id)} · ${r.property} ${unitName(r)} added from the revenue file (${m.deal})`);
  state.alloc = null; state.busy = 'Making the statement…'; render();
  try {
    await state.store.saveOwners(state.ownersSaved); await state.store.saveOverrides(state.overrides);
    let src = state.source && state.source.id === id ? state.source : null;
    if (!src) { try { src = await state.store.getSource(id); } catch (e) { src = null; } }
    if (src && src.rev && H.remapUnmatched(src.rev)) { src = Object.assign({ id }, src); state.source = src; try { await state.store.saveSource(id, src); } catch (e) { /* statements hold the figures */ } }
    await reconcile(id);
  } catch (e) { state.busy = ''; render(); return toast('Could not save. Check your connection and try again.'); }
  state.busy = '';
  const st = [...state.statements.values()].find(x => x.acc.split('+').includes(acc));
  state.building = r.property; state.acc = st ? st.acc : null; state.level = st ? 'statement' : 'owner';
  render(); toast(st ? `${r.property} ${unitName(r)} allocated to ${H.ownerBook(state.ownersSaved)[owner].name}. Its statement is ready to review.` : 'Allocated. Upload the revenue file again to fill in its statement.');
}
function leftOutNote(building) {
  const meta = monthMeta(state.monthId), lo = (meta && meta.leftOut) || [];
  const here = building ? lo.filter(x => x.building === building || (!x.acc && H.norm(x.building).includes(H.norm(building)))) : lo;
  if (!here.length) return '';
  const tot = here.reduce((t, x) => t + x.total, 0);
  return `<details class="note left-out"><summary><b>${here.length} ${here.length === 1 ? 'unit' : 'units'} in the revenue file ${here.length === 1 ? 'is' : 'are'} on no statement</b> (${H.money(H.round2(tot))} of revenue). Show which</summary>
    <ul>${here.map(x => `<li><b>${esc(x.building)} ${esc(x.unit ? (/^\d/.test(x.unit) ? 'Unit ' + x.unit : x.unit) : '')}</b> · <span class="num">${H.money(x.total)}</span> · ${esc(x.why)}${x.acc ? ` <button class="btn link" data-act="make-stmt" data-acc="${esc(x.acc)}">Make a statement</button>` : ` <button class="btn link" data-act="alloc" data-b="${esc(x.building)}" data-u="${esc(x.unit)}">Allocate to an owner</button>`}</li>`).join('')}</ul></details>`;
}
function ownersFor(building, key) {
  return inStage(key).filter(s => s.building === building)
    .sort((a, b) => dealRank(a) - dealRank(b) || firstUnit(a).localeCompare(firstUnit(b), undefined, { numeric: true }) || (a.owner || '~').localeCompare(b.owner || '~'));
}
function dealPicker(s) {
  const open = s.dealStatus === 'To confirm';
  return `<label class="deal-pick${open ? ' open' : ''}"><span class="vh">Deal for ${esc(s.owner || s.acc)}</span><select data-deal-acc="${esc(s.acc)}">
    ${open ? '<option value="" selected>Deal to confirm</option>' : ''}${H.DEALS.concat(H.DEALS.includes(s.deal) ? [] : [s.deal]).map(d => `<option value="${esc(d)}" ${!open && d === s.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>`;
}
// Sets the deal on a statement and remembers it for future months (office dropdown, or accounts).
function applyDeal(s, deal, by) {
  const changed = deal !== s.deal;
  s.deal = deal; s.dealStatus = 'Confirmed';
  logTo(s, 'Deal set to ' + deal, by);
  if (changed && s.status !== 'draft') s.status = 'draft';
  // remember for future months, for every unit on this statement
  for (const acc of (s.parts ? s.parts.map(p => p.acc) : [s.acc])) H.setTerms(state.overrides, acc, { deal, dealConfirmed: true }, state.monthId);
  touch(s);
  // Show the change straight away; saving and rebuilding the month follow in the background.
  if (s.status === 'draft' && !s.edited) { const f = (() => { const rows = (s.parts ? s.parts.map(p => H.byAcc.get(p.acc)) : [H.byAcc.get(s.acc)]).filter(Boolean); return rows.length ? H.newStatement(rows, state.monthId, null, null, ctx()) : null; })(); if (f) Object.assign(s, { fixed: f.fixed, mgmtPct: f.mgmtPct, otaPct: f.otaPct, directPct: f.directPct, chargeCo: f.chargeCo }); }
}
async function setDeal(s, deal) {
  applyDeal(s, deal);
  render();
  toast(`${s.owner || s.acc} set to ${deal}. Future months will use it too.`);
  try {
    await state.store.saveOverrides(state.overrides);
    if (s.status === 'draft' && !s.edited) { await reconcile(state.monthId); render(); }
  } catch (e) { toast('Could not save the deal change. Check your connection and try again.'); }
}

/* ------------------------------------------------------------------ render */
// Re-rendering replaces the page, which would jump scrolled lists back to the top.
// Keep each list (and the page) where it was; a building's owner list keeps its own place.
function keepScroll(fn) {
  const key = (el, i) => i + '|' + (state.role === 'accounts' ? '' : state.tab) + '|' + (el.querySelector('[data-building],[data-ab]') ? '' : (state.role === 'accounts' ? acc.b : state.building) || '');
  const was = {}; document.querySelectorAll('.list').forEach((el, i) => { if (el.scrollTop) was[key(el, i)] = el.scrollTop; });
  const y = window.scrollY;
  fn();
  document.querySelectorAll('.list').forEach((el, i) => { const t = was[key(el, i)]; if (t) el.scrollTop = t; });
  if (y && window.scrollY !== y) window.scrollTo(0, y);
}
function render() {
  if (state.role === 'accounts') return accRender();
  keepScroll(renderNow);
}
function renderNow() { // shared handlers re-render whichever screen is open
  const app = $('#app');
  const sm = summarise();
  const nextId = state.months.length && !state.months[0].started ? addMonths(state.months[0].id, 1) : null;
  const monthOpts = (nextId ? `<option value="__next">+ Start ${esc(H.monthLabel(nextId))}</option>` : '') + state.months.map(m => `<option value="${m.id}" ${m.id === state.monthId ? 'selected' : ''}>${esc(H.monthLabel(m.id))}${m.closed ? ' · closed' : ''}</option>`).join('');
  const tabs = [
    { tab: 'upload', label: 'Upload', step: '1' },
    ...STAGES.map(s => ({ tab: s.tab, label: s.label, step: s.step, count: sm[s.key] })),
    { tab: 'payouts', label: 'Bank payouts' },
    { tab: 'history', label: 'History' },
    { tab: 'activity', label: 'Activity' },
    { tab: 'owners', label: 'Manage owners' },
    ...(FB.on ? [{ tab: 'team', label: 'Team' }] : []),
  ];
  app.innerHTML = `
  <header class="top">
    <div class="top-row">
      <div class="brand"><img src="${window.HH_LOGO.onDark}" alt="${esc(H.SET['Trading as'])}"><span>Owner statements</span></div>
      ${state.statements.size ? `<div class="gsearch" role="search"><input id="gs" type="search" placeholder="Find a statement: owner, unit or building" autocomplete="off" aria-label="Find a statement" aria-controls="gs-res" value="${esc(state.gs || '')}"><div id="gs-res" class="gs-res" role="listbox" hidden></div></div>` : ''}
      <div class="month-pick">
        ${state.months.length ? `<label for="month">Month</label><select id="month">${monthOpts}</select>` : ''}
        <span class="store-note">${state.store ? (state.store.kind === 'db' ? (FB.on ? 'Saved online' : 'Saved to your account') : 'Saved in this browser') : 'Loading…'}</span>
        ${FB.on ? `<button class="btn link" data-act="signout" style="color:var(--bar-muted)" title="${esc(FB.user ? FB.user.email : '')}">Sign out</button>` : ''}
      </div>
    </div>
    <nav class="tabs" role="tablist">
      ${tabs.map(t => `<button class="tab" role="tab" data-tab="${t.tab}" aria-selected="${state.tab === t.tab}">
        ${t.step ? `<span class="step">${t.step}</span>` : ''}${esc(t.label)}${t.count != null && state.monthId ? `<span class="count">${t.count}</span>` : ''}</button>`).join('')}
    </nav>
  </header>
  ${noticesHtml()}<main><div class="wrap">${state.busy && !state.store ? `<div class="loading">Loading your statements…</div>` : body()}</div></main>${state.confirm === 'new-month' ? newMonthDialog() : ''}${state.alloc ? allocDialog() : ''}${state.lv ? lvDialog() : ''}`;
  if (state.busy && state.store) toastBusy(state.busy); else hideBusy();
  const top = $('.top'); if (top) document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
}
function toastBusy(msg) {
  let t = $('#busy');
  if (!t) { t = document.createElement('div'); t.id = 'busy'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
}
function hideBusy() { const t = $('#busy'); if (t) t.hidden = true; }

function body() {
  if (!state.store) return `<div class="loading">Loading your statements…</div>`;
  if (state.tab === 'upload') return uploadView();
  if (state.tab === 'history') return historyView();
  if (state.tab === 'owners') return ownersView();
  if (state.tab === 'team') return teamView();
  if (state.tab === 'activity') return activityView();
  if (!state.monthId) return `<div class="empty">No month yet. Start on the Upload tab.</div>`;
  if (state.tab === 'final') return finalView();
  if (state.tab === 'payouts') return payoutsView();
  return stageView(STAGE_BY_TAB[state.tab]);
}

function uploadView() {
  const up = state.upload, r = up.revenue, e = up.expenses;
  const id = uploadMonthId();
  const exists = id && monthMeta(id);
  const rTotal = r ? r.lines.reduce((t, l) => t + l.amount, 0) : 0;
  const rMap = r ? H.mapRevenue(r.lines) : null;
  const eMatched = e ? e.filter(x => x.acc).length : 0;
  const eTotal = e ? e.reduce((t, x) => t + x.items.reduce((a, i) => a + i.amount, 0), 0) : 0;
  const eUnmatched = e ? e.filter(x => !x.acc && (x.items.length || x.total)) : [];
  const can = id && (r || (e && exists));
  let btn = '';
  if (can) btn = exists ? `Update ${H.monthLabel(id)} drafts` : `Create ${H.monthLabel(id)} statements`;
  return `
  ${b24On() && state.b24.status ? `<h1>Revenue and expenses</h1>
  <p class="lead">Revenue comes straight from Beds24. Drop the expenses sheet below. Each owner's statement is filled in for you, ready to check on the next tab.</p>` : `<h1>Upload this month's files</h1>
  <p class="lead">Drop the Beds24 revenue export and the expenses sheet. Each owner's statement is filled in for you, ready to check on the next tab. Either file can go in either box.</p>`}
  ${b24Card()}
  <div class="drops">
    ${dropBox('revenue', b24On() && state.b24.status ? 'Revenue report (not needed)' : 'Revenue export', b24On() && state.b24.status ? 'Only if you want to use a Beds24 report instead of the live figures' : 'Beds24 report: .xls, .xlsx, .csv or .pdf', r ? `
      <div class="result"><span class="chip good">${esc(H.monthLabel(H.monthId(r.period.year, r.period.month)))}</span>
      ${r.lines.length} lines · <span class="num">${H.money(rTotal)}</span><br><span class="saved">${esc(up.revFile)}</span></div>` : '')}
    ${dropBox('expenses', 'Expenses sheet', 'The Property Expenses sheet: .xlsx, .csv or .pdf', e ? `
      <div class="result"><span class="chip good">${eMatched} owners</span> · <span class="num">${H.money(eTotal)}</span><br><span class="saved">${esc(up.expFile)}</span></div>` : '')}
  </div>
  ${up.error ? `<div class="notes"><div class="note">${esc(up.error)}</div></div>` : ''}
  <div class="notes">
    ${rMap && rMap.unmatched.length ? `<div class="note"><b>${rMap.unmatched.length} revenue lines have no owner</b> and will be left out. Tell Claude which owner each belongs to.
      <ul>${rMap.unmatched.map(l => `<li>${esc(l.building)} · ${esc(l.unit)} · <span class="num">${H.money(l.amount)}</span></li>`).join('')}</ul></div>` : ''}
    ${eUnmatched.length ? `<div class="note"><b>${eUnmatched.length} expense rows have no owner</b> and will be left out.
      <ul>${eUnmatched.map(x => `<li>${esc(x.label)}</li>`).join('')}</ul></div>` : ''}
    ${exists ? `<div class="note info">${esc(H.monthLabel(id))} already exists. Uploading again refreshes drafts you have not edited. Edited drafts, approved and final statements stay as they are.</div>` : ''}
    ${!r && e && !exists ? `<div class="note info">Add the revenue export too. It tells the site which month this is.</div>` : ''}
  </div>
  <div class="upload-go">
    <button class="btn primary big" data-act="create" ${can ? '' : 'disabled'}>${esc(btn || 'Create statements')}</button>
    ${(r || e) ? `<button class="btn link" data-act="clear-upload">Clear files</button>` : ''}
  </div>`;
}
function dropBox(slot, title, hint, result) {
  return `<label class="drop ${result ? 'ok' : ''}" data-drop="${slot}" for="file-${slot}">
    <h3>${title}</h3><p>${hint}</p>${result || '<p><b>Drop the file here</b> or click to choose it.</p>'}
    <input type="file" id="file-${slot}" data-file="${slot}" accept=".xls,.xlsx,.csv,.pdf,.html,.htm,.numbers,.tsv,.txt">
  </label>`;
}

function stageView(stage) {
  const blds = buildingsFor(stage.key);
  const allHere = inStage(stage.key);
  if (state.building && !blds.some(b => b.name === state.building)) { state.building = null; state.acc = null; state.level = 'building'; }
  if (!state.building && blds.length && window.innerWidth > 980) state.building = blds[0].name;
  const owners = state.building ? ownersFor(state.building, stage.key) : [];
  if (state.acc && !owners.some(s => s.acc === state.acc)) state.acc = null;
  if (!state.acc && owners.length && window.innerWidth > 980) state.acc = owners[0].acc;
  const s = state.acc ? state.statements.get(state.acc) : null;
  const total = allHere.reduce((t, x) => t + paid(x), 0);
  const intro = {
    draft: 'Check each statement against the sheets. Fix anything wrong, then approve it.',
    approved: 'Approved statements wait here for a second check. Sign each one off to make it final.',
  }[stage.key];
  if (!allHere.length) {
    const nxt = stage.key === 'draft' ? (summarise().approved ? 'current' : 'final') : 'final';
    return `<h1>${esc(stage.label)}</h1><p class="lead">${intro}</p>
      <div class="col"><div class="empty">Nothing here for ${esc(H.monthLabel(state.monthId))}.
      ${stage.key === 'draft' && !state.statements.size ? '<br><button class="btn primary" data-tab="upload">Upload files</button>' : `<br><button class="btn" data-tab="${nxt}">Go to ${esc(STAGE_BY_TAB[nxt].label)}</button>`}</div></div>`;
  }
  const bulkLabel = stage.key === 'draft' ? 'Approve' : 'Sign off';
  const bulkKey = 'bulk-' + stage.key + '-' + state.building;
  return `
  <div class="stage-head">
    <div><h1>${esc(stage.label)} · ${esc(H.monthLabel(state.monthId))}</h1><p class="lead" style="margin:0">${intro}</p></div>
    <div class="sum"><div><span class="k">Statements</span><span class="v num">${allHere.length}</span></div>
      ${payButton('Payout', total)}</div>
  </div>
  ${payBreakdown(allHere, true)}
  ${stage.key === 'draft' ? leftOutNote(null) : ''}
  ${lvNote('stage')}
  <div class="browser" data-level="${state.level}">
    <section class="col c-building"><div class="col-title">Building</div>
      <ul class="list">${blds.map(b => `<li><button class="item" data-building="${esc(b.name)}" aria-current="${b.name === state.building}">
        <span class="name">${esc(b.name)}</span><span class="cnt">${unitCount(b.items)}</span>
        <span class="sub">${unitCount(b.items) === 1 ? '1 unit' : unitCount(b.items) + ' units'}${b.flagged ? ` · <span class="dot"></span>${b.flagged} to look at` : ''}${lvBuildingSub(b)}</span></button></li>`).join('')}</ul>
    </section>
    <section class="col c-owner"><div class="col-title"><button class="btn link back" data-back="building">‹ Buildings</button><span>Owner</span><span>${owners.length}</span></div>
      <ul class="list">${(() => { const shut = collapsed(); return owners.map((o, i) => { const c = H.compute(o); const g = DEAL_ORDER[dealRank(o)] || o.deal || 'Other', closed = shut.includes(grpKey(state.building, g));
        const head = i === 0 || dealRank(owners[i - 1]) !== dealRank(o)
        ? `<li class="grp"><button class="grp-btn" data-grp="${esc(grpKey(state.building, g))}" aria-expanded="${!closed}"><span class="caret" aria-hidden="true">▾</span><span>${esc(g)}</span><span class="grp-n">${(n => n === 1 ? '1 unit' : n + ' units')(unitCount(owners.filter(x => dealRank(x) === dealRank(o))))}</span></button></li>` : '';
        if (closed) return head;
        return `${head}<li class="has-pick"><button class="item" data-acc="${esc(o.acc)}" aria-current="${o.acc === state.acc}">
        <span class="name">${esc(o.owner || 'Owner not on file')}</span><span class="cnt num">${H.moneySigned(c.payout)}</span><span class="unit">${esc(o.parts ? o.unit : H.unitLine(o))}</span>
        <span class="sub">${o.parts ? `<span class="chip">${o.parts.length} units pooled</span>` : ''}${H.parseSplit(o.split).length ? `<span class="chip">${H.parseSplit(o.split).length} co-owners</span>` : ''}${o.edited ? '<span class="chip">edited</span>' : ''}${lvChip(lvFor(o.building, o.acc.split('+')))}${(() => { const ch = c.checks.filter(x => x[1] !== 'Deal to confirm'); return ch.length ? `<span class="chip ${ch.some(x => x[0] === 'bad') ? 'bad' : 'warn'}">${ch.length === 1 ? esc(ch[0][1]) : ch.length + ' checks'}</span>` : ''; })()}</span></button>${dealPicker(o)}</li>`; }).join(''); })()}</ul>
      ${owners.length > 1 ? `<div class="bulk">${state.confirm === bulkKey
        ? `<span class="saved">${bulkLabel} all ${owners.length} in ${esc(state.building)}?</span><button class="btn primary" data-act="bulk-yes">Yes, ${bulkLabel.toLowerCase()} ${owners.length}</button><button class="btn" data-act="confirm-no">Cancel</button>`
        : `<button class="btn" data-act="bulk" data-key="${esc(bulkKey)}">${bulkLabel} all ${owners.length} in this building</button>`}</div>` : ''}
    </section>
    <section class="col c-st">${s ? statementPanel(s, stage) : `<div class="empty">Pick an owner to see their statement.</div>`}</section>
  </div>`;
}

function statementPanel(s, stage) {
  const c = H.compute(s);
  const editable = s.status === 'draft';
  let actions;
  if (s.status === 'draft') actions = `<button class="btn primary" data-act="approve">Approve</button>`;
  else if (s.status === 'approved') actions = `<button class="btn" data-act="to-draft">Send back to review</button><button class="btn primary" data-act="finalise">Checked, sign off</button>`;
  else actions = `<button class="btn" data-act="pdf">Download PDF</button>`;
  return `
  <div class="st-actions">
    <button class="btn link back" data-back="owner">‹ Owners</button>
    <div class="who"><b>${esc(s.owner || 'Owner not on file')}</b><span>${esc(s.building)} · ${esc(H.unitLine(s))} · ${esc(s.deal)}</span></div>
    ${s.status === 'draft' && s.parts ? `<button class="btn" data-act="split-units" title="Give each unit its own statement, this month and from now on">Unpool units</button>`
      : s.status === 'draft' && ownerUnitsInBuilding(s).length > 1 ? `<button class="btn" data-act="pool-units" title="Put this owner's units in ${esc(s.building)} on one statement, this month and from now on">Pool units</button>` : ''}
    <button class="btn" data-act="lv-open" title="Mark that this unit or its building has given notice to leave">Notice</button>
    ${s.status !== 'final' ? `<button class="btn" data-act="pdf">PDF</button>` : ''}${actions}
  </div>
  ${lvBanner(s)}
  ${c.checks.length ? `<div class="flags">${c.checks.map(([t, m]) => `<span class="chip ${t}">${esc(m)}</span>`).join('')}</div>` : ''}
  ${editable ? `<div class="edit-tip">Blue boxes are editable. Changes save as you type. <span id="saved" class="saved"></span></div>` : ''}
  ${earningsNote(s, c)}
  <div class="paper-wrap">${paper(s, c, editable)}</div>
  ${sourcePanel(s, editable)}`;
}

/* ------------------------------------------------------------------ notice periods
   Planning only: when a unit or a whole building has given notice to leave. Office screens only,
   never on the owner's PDF. config/leaving { list: { 'u:<acc>' | 'b:<building>': { kind, acc, building, given, ends, note, at, by } } } */
const lvList = () => Object.values(state.leaving || {}).filter(n => n && n.ends);
const lvDate = (ymd, yr) => { const [y, m, d] = String(ymd || '').split('-').map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString('en-ZA', Object.assign({ day: 'numeric', month: 'short' }, yr === false ? {} : { year: 'numeric' })) : ''; };
function lvDays(n) { const [y, m, d] = n.ends.split('-').map(Number), t = new Date(); return Math.round((new Date(y, m - 1, d) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 86400000); }
function lvLeft(n) {
  const d = lvDays(n);
  if (d < 0) return 'left';
  if (d === 0) return 'leaves today';
  if (d <= 45) return d === 1 ? '1 day left' : d + ' days left';
  const mo = Math.round(d / 30.44); return mo + ' months left';
}
function lvWhat(n) {
  if (n.kind === 'building') return n.building + ' (whole building)';
  const r = H.byAcc.get(n.acc); return r ? r.property + ' · ' + unitName(r) : n.building + ' · ' + n.acc;
}
function lvOwner(acc) { const r = H.byAcc.get(acc); if (!r) return ''; const u = H.resolveUnit(r, ownMonth(), ctx()); return u && u.ownerId ? ((H.ownerBook(state.ownersSaved)[u.ownerId] || {}).name || '') : ''; }
// notices that touch a statement: its building's and each of its units'
function lvFor(building, accs) { const L = state.leaving || {}; return [L['b:' + building], ...(accs || []).map(a => L['u:' + a])].filter(n => n && n.ends); }
function lvChip(ns, short) {
  if (!ns.length) return '';
  const n = ns.slice().sort((a, b) => a.ends.localeCompare(b.ends))[0], gone = lvDays(n) < 0;
  return `<span class="chip ${gone ? '' : 'warn'} lv-chip" title="${esc(ns.map(x => (x.kind === 'building' ? 'Whole building' : unitName(H.byAcc.get(x.acc) || { unit: x.acc })) + ': notice given ' + lvDate(x.given) + ', last day ' + lvDate(x.ends) + (x.note ? '. ' + x.note : '')).join('\n'))}">${gone ? 'Left' : 'Notice'}${short ? '' : ` · ${gone ? '' : 'leaves '}${esc(lvDate(n.ends, false))}`}</span>`;
}
function lvBanner(s) {
  const ns = lvFor(s.building, s.acc.split('+'));
  return ns.map(n => { const gone = lvDays(n) < 0;
    return `<div class="note ${gone ? 'info' : 'warn'} lv-bar"><div><b>${n.kind === 'building' ? `${esc(s.building)} has given notice` : `${esc(s.parts ? unitName(H.byAcc.get(n.acc) || { unit: n.acc }) : H.unitLine(s))} has given notice`}</b>
      · last day ${esc(lvDate(n.ends))} (${esc(lvLeft(n))})${n.given ? ` · notice received ${esc(lvDate(n.given))}` : ''}${n.note ? `<br><span class="saved">${esc(n.note)}</span>` : ''}</div>
      <button class="btn link" data-act="lv-edit" data-id="${esc(n.kind === 'building' ? 'b:' + n.building : 'u:' + n.acc)}">Change</button></div>`; }).join('');
}
// the planning list: everything on notice, soonest first
function lvNote(where) {
  const all = lvList().sort((a, b) => a.ends.localeCompare(b.ends));
  const open = all.filter(n => lvDays(n) >= 0), past = all.filter(n => lvDays(n) < 0);
  const add = `<button class="btn link" data-act="lv-new">+ Mark a notice</button>`;
  if (!all.length) return where === 'owners' ? `<div class="lv-none">${add} <span class="saved">when an owner tells you a unit or a building is leaving, so you can plan for it.</span></div>` : '';
  const nb = open.filter(n => n.kind === 'building').length, nu = open.length - nb;
  const row = n => `<li><b>${esc(lvWhat(n))}</b>${n.kind === 'unit' && lvOwner(n.acc) ? ` · ${esc(lvOwner(n.acc))}` : ''} · last day <b>${esc(lvDate(n.ends))}</b> <span class="chip ${lvDays(n) < 0 ? '' : 'warn'}">${esc(lvLeft(n))}</span>${n.given ? ` <span class="saved">notice received ${esc(lvDate(n.given))}</span>` : ''}${n.note ? ` <span class="saved">· ${esc(n.note)}</span>` : ''} <button class="btn link" data-act="lv-edit" data-id="${esc(n.kind === 'building' ? 'b:' + n.building : 'u:' + n.acc)}">Change</button></li>`;
  const parts = [nb ? `${nb} ${nb === 1 ? 'building' : 'buildings'}` : '', nu ? `${nu} ${nu === 1 ? 'unit' : 'units'}` : ''].filter(Boolean).join(' and ');
  return `<details class="note warn lv-note"${state.lvOpen ? ' open' : ''}><summary><b>${open.length ? `${parts} on notice` : 'No notices running'}</b>${open.length ? `. Next to leave: ${esc(lvWhat(open[0]))} on ${esc(lvDate(open[0].ends))}` : ''}. Show all</summary>
    ${open.length ? `<ul>${open.map(row).join('')}</ul>` : ''}
    ${past.length ? `<div class="subh" style="margin-top:8px">Already left</div><ul>${past.map(row).join('')}</ul>` : ''}
    <div>${add}</div></details>`;
}
function lvBuildingSub(b) {
  const L = state.leaving || {}, bn = L['b:' + b.name];
  if (bn && bn.ends) return ` · ${lvChip([bn])}`;
  const n = new Set(b.items.flatMap(s => s.acc.split('+')).filter(a => { const x = L['u:' + a]; return x && x.ends && lvDays(x) >= 0; })).size;
  return n ? ` · <span class="chip warn">${n} on notice</span>` : '';
}
function lvUnits(building) { return [...H.byAcc.values()].filter(r => r.property === building && r.unit).sort((a, b) => String(a.unit).localeCompare(String(b.unit), undefined, { numeric: true })); }
function lvDialog() {
  const m = state.lv; if (!m) return '';
  const blds = buildingOrder(), units = lvUnits(m.building);
  const today = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="lv-h"><div class="panel-h"><h2 id="lv-h">${m.id ? 'Change notice' : 'Mark a notice'}</h2><button class="btn link" data-act="lv-x">Close</button></div><div class="panel-b">
    <p style="margin:0">For planning. It shows on this site's statement screens and the Final tab, never on the owner's PDF. Statements keep being made until you offboard the owner or remove the unit.</p>
    <div class="form">
      <div class="fld"><label for="lv-b">Building</label><select class="ed wide" id="lv-b" data-lv="building" ${m.id ? 'disabled' : ''}>${blds.map(b => `<option ${b === m.building ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
      <div class="fld"><label for="lv-u">Who gave notice</label><select class="ed wide" id="lv-u" data-lv="acc" ${m.id ? 'disabled' : ''}>
        <option value="" ${!m.acc ? 'selected' : ''}>The whole building</option>
        ${m.pool && m.pool.length > 1 ? `<option value="__pool" ${m.acc === '__pool' ? 'selected' : ''}>All ${m.pool.length} units on this statement</option>` : ''}
        ${units.map(r => { const o = lvOwner(r.acc); return `<option value="${esc(r.acc)}" ${r.acc === m.acc ? 'selected' : ''}>${esc(unitName(r))}${o ? ' · ' + esc(o) : ''}</option>`; }).join('')}</select></div>
      <div class="fld"><label for="lv-g">Notice received on</label><input class="ed" type="date" id="lv-g" data-lv="given" value="${esc(m.given || '')}" max="${iso(today)}"></div>
      <div class="fld"><label for="lv-e">Last day with us</label><input class="ed" type="date" id="lv-e" data-lv="ends" value="${esc(m.ends || '')}"><span class="help">The end of the notice period</span></div>
      <div class="fld" style="grid-column:1/-1"><label for="lv-n">Note (optional)</label><input class="ed" id="lv-n" data-lv="note" value="${esc(m.note || '')}" placeholder="e.g. Selling the unit, 3 months' notice by email" autocomplete="off"></div>
    </div>
    ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
    <div class="modal-act">${m.id ? `<button class="btn danger" data-act="lv-del" style="margin-right:auto">${state.confirm === 'lv-del' ? 'Yes, remove it' : 'Remove notice'}</button>` : ''}<button class="btn" data-act="lv-x">Cancel</button><button class="btn primary" data-act="lv-save">Save notice</button></div></div></div></div>`;
}
async function lvSaveAll(msg) {
  try { await state.store.saveLeaving(state.leaving); } catch (e) { return toast('Could not save the notice. Check your connection and try again.'); }
  state.lv = null; state.confirm = null; render(); toast(msg);
}
async function lvAction(act, t) {
  const m = state.lv, L = state.leaving || (state.leaving = {});
  const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  switch (act) {
    case 'lv-new': { const s = state.acc ? state.statements.get(state.acc) : null;
      state.lv = { building: (s && s.building) || state.building || buildingOrder()[0], acc: '', given: iso, ends: '', note: '' }; return render(); }
    case 'lv-open': { const s = state.statements.get(t.dataset.acc || state.acc); if (!s) return;
      const accs = s.acc.split('+'), have = lvFor(s.building, accs).find(n => n.kind === 'unit') || L['b:' + s.building];
      if (have) return lvAction('lv-edit', { dataset: { id: have.kind === 'building' ? 'b:' + have.building : 'u:' + have.acc } });
      state.lv = { building: s.building, acc: accs.length > 1 ? '__pool' : accs[0], pool: accs, given: iso, ends: '', note: '' }; return render(); }
    case 'lv-edit': { const n = L[t.dataset.id]; if (!n) return;
      state.lvOpen = !!document.querySelector('.lv-note[open]');
      state.lv = { id: t.dataset.id, building: n.building, acc: n.kind === 'unit' ? n.acc : '', given: n.given || '', ends: n.ends, note: n.note || '' }; return render(); }
    case 'lv-x': state.lv = null; state.confirm = null; return render();
    case 'lv-del': {
      if (state.confirm !== 'lv-del') { state.confirm = 'lv-del'; return render(); }
      const n = L[m.id]; delete L[m.id]; return lvSaveAll(`Notice removed for ${lvWhat(n)}`);
    }
    case 'lv-save': {
      if (!m.ends) { m.err = 'Pick the last day with us.'; return render(); }
      if (m.given && m.given > m.ends) { m.err = 'The last day is before the notice was received.'; return render(); }
      const base = { given: m.given || '', ends: m.ends, note: String(m.note || '').trim(), at: new Date().toISOString(), by: whoAmI() };
      const accs = m.id ? (m.acc ? [m.acc] : []) : m.acc === '__pool' ? m.pool : m.acc ? [m.acc] : [];
      if (accs.length) for (const a of accs) L['u:' + a] = Object.assign({ kind: 'unit', acc: a, building: m.building }, base);
      else L['b:' + m.building] = Object.assign({ kind: 'building', building: m.building }, base);
      state.lvOpen = true;
      return lvSaveAll(`${accs.length > 1 ? accs.length + ' units' : accs.length ? lvWhat(L['u:' + accs[0]]) : m.building} on notice until ${lvDate(m.ends)}`);
    }
  }
}

/* ------------------------------------------------------------------ pool or separate an owner's units */
function ownerUnitsInBuilding(s) {
  const c = ctx(), first = H.byAcc.get(s.acc.split('+')[0]);
  const me = first ? H.resolveUnit(first, state.monthId, c) : null;
  if (!me || !me.ownerId) return [];
  return [...H.byAcc.values()].filter(r => r.property === s.building && r.unit).filter(r => { const u = H.resolveUnit(r, state.monthId, c); return u.active && u.ownerId === me.ownerId && !u.split; });
}
function poolButton(s) {
  if (s.status !== 'draft') return '';
  const rows = ownerUnitsInBuilding(s);
  if (s.parts) { // already pooled: offer to take in the owner's other units in the building that sit on another statement
    const more = rows.length > s.parts.length ? ` · <button class="btn link" data-act="pool-units">Put all ${rows.length} of ${esc(s.owner || 'this owner')}'s units in ${esc(s.building)} on this statement</button>` : '';
    return `<button class="btn link" data-act="split-units" style="padding-left:0">Separate into one statement per unit</button>${more}`;
  }
  if (rows.length < 2) return '';
  return `<button class="btn link" data-act="pool-units" style="padding-left:0">Pool with ${esc(s.owner || 'this owner')}'s other ${rows.length - 1} ${rows.length === 2 ? 'unit' : 'units'} in ${esc(s.building)} (one statement)</button>`;
}
async function regroup(s, pool) {
  const rows = s.parts && !pool ? s.parts.map(p => H.byAcc.get(p.acc)) : ownerUnitsInBuilding(s);
  const accs = rows.map(r => r.acc);
  const involved = [...state.statements.values()].filter(x => x.acc.split('+').some(a => accs.includes(a)));
  const locked = involved.filter(x => x.status !== 'draft');
  if (locked.length) return toast(`${locked.map(x => H.unitLine(x)).join(', ')} ${locked.length === 1 ? 'is' : 'are'} already approved. Send ${locked.length === 1 ? 'it' : 'them'} back to review first.`);
  const c0 = H.compute(s);
  const patch = pool ? { pool: true, deal: s.deal, dealConfirmed: true, mgmtPct: H.toNum(s.mgmtPct), otaPct: H.toNum(s.otaPct), directPct: H.toNum(s.directPct), chargeCo: c0.co, coRate: H.toNum(s.coRate) } : { pool: false };
  for (const a of accs) H.setTerms(state.overrides, a, patch, state.monthId);
  await state.store.saveOverrides(state.overrides);
  const src = sourceFromStatements(involved);
  const notes = involved.map(x => x.note).filter(Boolean).join(' ');
  for (const x of involved) { clearTimeout(pending.get(x.acc)); pending.delete(x.acc); state.statements.delete(x.acc); await state.store.deleteStatement(state.monthId, x.acc); }
  const now = new Date().toISOString(), made = [];
  for (const g of H.statementGroups(ctx(), state.monthId)) {
    if (!g.some(r => accs.includes(r.acc))) continue;
    const n = H.newStatement(g, state.monthId, src.rev, src.exp, ctx());
    n.note = notes; n.createdAt = now; n.updatedAt = now; n.history = [{ at: now, what: pool ? 'Units pooled into one statement' : 'Split into one statement per unit', by: whoAmI() }];
    state.statements.set(n.acc, n); made.push(n); await state.store.saveStatement(state.monthId, n);
  }
  saveMonthSummarySoon(); syncExpOutSoon();
  state.acc = made[0] ? made[0].acc : null;
  render();
  toast(pool ? `${accs.length} units pooled into one statement. Future months will pool them too.` : `Split into ${made.length} statements. Future months will keep them separate.`);
}

/* ------------------------------------------------------------------ activity log: who did what, newest first */
function activityView() {
  const f = state.actF || (state.actF = { who: '', kind: 'all' });
  const all = [];
  for (const s of state.statements.values()) for (const h of (s.history || [])) all.push({ s, h });
  all.sort((a, b) => String(b.h.at).localeCompare(String(a.h.at)));
  const people = [...new Set(all.map(x => x.h.by || 'Office'))].sort();
  const isStatus = w => /^(Approved|Signed off|Sent back to review)/.test(w);
  const rows = all.filter(x => (!f.who || (x.h.by || 'Office') === f.who) && (f.kind === 'all' || (f.kind === 'status' ? isStatus(x.h.what) : !isStatus(x.h.what))));
  const when = at => new Date(at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="stage-head"><div><h1>Activity · ${esc(H.monthLabel(state.monthId))}</h1><p class="lead" style="margin:0">Who approved, signed off, sent back or changed each breakdown.</p></div>
    <div class="sum act-f"><label>Person <select data-actf="who"><option value="">Everyone</option>${people.map(p => `<option ${p === f.who ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label>Show <select data-actf="kind"><option value="all" ${f.kind === 'all' ? 'selected' : ''}>Everything</option><option value="status" ${f.kind === 'status' ? 'selected' : ''}>Approvals and sign-offs</option><option value="edits" ${f.kind === 'edits' ? 'selected' : ''}>Changes</option></select></label></div></div>
  ${rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Breakdown</th></tr></thead><tbody>
    ${rows.slice(0, 400).map(({ s, h }) => `<tr><td class="num" style="white-space:nowrap">${when(h.at)}</td><td>${esc(h.by || 'Office')}</td><td>${isStatus(h.what) ? `<b>${esc(h.what)}</b>` : esc(h.what)}</td>
      <td><button class="btn link" style="padding-left:0;text-align:left" data-gs="${esc(s.acc)}">${esc(s.building)} · ${esc(s.parts ? s.unit : H.unitLine(s))} · ${esc(s.owner || 'Owner not on file')}</button></td></tr>`).join('')}
  </tbody></table></div>` : `<div class="col"><div class="empty">Nothing logged${f.who || f.kind !== 'all' ? ' for this filter' : ''} in ${esc(H.monthLabel(state.monthId))} yet.</div></div>`}`;
}

/* ------------------------------------------------------------------ find a statement */
const STAGE_LABEL = { draft: 'To review', approved: 'Current statements', final: 'Final' };
function searchStatements(q) {
  const words = H.norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const s of state.statements.values()) {
    const units = (s.parts ? s.parts.map(p => p.unit) : [s.unit]).join(' ');
    const hay = H.norm([s.owner, s.building, units, 'unit ' + units, s.invNo, s.split, s.company, s.email, s.deal].join(' '));
    if (!words.every(w => hay.includes(w))) continue;
    const exactUnit = words.some(w => (s.parts ? s.parts.map(p => H.norm(p.unit)) : [H.norm(s.unit)]).includes(w));
    const ownerHit = words.every(w => H.norm(s.owner).includes(w));
    out.push({ s, score: (exactUnit ? 0 : 2) + (ownerHit ? 0 : 1) });
  }
  return out.sort((a, b) => a.score - b.score || String(a.s.owner).localeCompare(String(b.s.owner))).slice(0, 12).map(x => x.s);
}
function showSearch(q) {
  state.gs = q;
  const box = $('#gs-res'); if (!box) return;
  const hits = searchStatements(q);
  state.gsHits = hits; state.gsIdx = 0;
  if (!q.trim()) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = hits.length ? hits.map((s, i) => { const c = H.compute(s); return `<button class="gs-item" role="option" aria-selected="${i === 0}" data-gs="${esc(s.acc)}">
      <span class="name">${esc(s.owner || 'Owner not on file')}</span><span class="num">${H.moneySigned(c.payout)}</span>
      <span class="sub">${esc(s.building)} · ${esc(s.parts ? s.unit : H.unitLine(s))}</span><span class="chip">${esc(STAGE_LABEL[s.status] || s.status)}</span></button>`; }).join('')
    : `<div class="gs-none">No statement in ${esc(H.monthLabel(state.monthId))} matches "${esc(q)}".</div>`;
}
function openStatement(acc) {
  const s = state.statements.get(acc); if (!s) return;
  const stage = STAGES.find(x => x.key === s.status);
  state.gs = ''; state.confirm = null;
  if (stage.key === 'final') { state.tab = 'final'; render(); const row = document.querySelector(`[data-act="pdf-acc"][data-acc="${CSS.escape(acc)}"]`); if (row) { const tr = row.closest('tr'); tr.classList.add('flash'); tr.scrollIntoView({ block: 'center' }); } return; }
  state.tab = stage.tab; state.building = s.building; state.acc = acc; state.level = 'statement';
  const g = grpKey(s.building, DEAL_ORDER[dealRank(s)] || s.deal); const shut = collapsed(); if (shut.includes(g)) toggleGroup(g);
  render(); window.scrollTo(0, 0);
  const it = document.querySelector(`.item[data-acc="${CSS.escape(acc)}"]`); if (it) it.scrollIntoView({ block: 'nearest' });
}

/* what this property earned in the three months before, from months kept on this site */
function prevIds(id, n) { const out = []; for (let i = 1; i <= n; i++) out.push(addMonths(id, -i)); return out; }
function loadPrev(id) {
  const c = state.prevCache[id];
  if (c) return c === 'loading' ? null : c;
  state.prevCache[id] = 'loading';
  const done = list => { state.prevCache[id] = list; if (['review', 'current'].includes(state.tab)) render(); };
  const onSite = state.months.some(m => m.id === id);
  (onSite ? state.store.getStatements(id) : Promise.resolve([]))
    .then(list => list.length || !state.store.getHistory ? list
      : state.store.getHistory(id).then(h => (h && h.rows || []).map(r => Object.assign({ hist: true }, r))).catch(() => []))
    .then(done, () => done([]));
  return null;
}
function earnedIn(list, accs) {
  let turnover = 0, found = 0, payout = null, hp = 0, hn = 0;
  for (const st of list) {
    if (st.hist) { // a row from an older payout summary: one unit or a whole pool
      const inA = st.accs.filter(a => accs.includes(a));
      if (!inA.length) continue;
      if (inA.length < st.accs.length && accs.length === 1) continue; // pooled figure, not this unit's own
      turnover += st.gross || 0; hp += st.payout || 0;
      hn += inA.length < st.accs.length ? accs.length : inA.length;
      continue;
    }
    const stAccs = st.acc.split('+');
    if (!stAccs.some(a => accs.includes(a))) continue;
    const c = H.compute(st);
    if (st.parts) for (const p of st.parts) { if (accs.includes(p.acc)) { turnover += H.partRev(st, p); found++; } }
    else { turnover += c.gross; found++; }
    if (stAccs.length === accs.length && stAccs.every(a => accs.includes(a))) payout = c.payout;
  }
  if (hn) { found += hn; if (hn >= accs.length) payout = H.round2(hp); }
  return found ? { turnover: H.round2(turnover), payout, partial: found < accs.length } : null;
}
function earningsNote(s, c) {
  const accs = s.acc.split('+');
  const rows = prevIds(state.monthId, 3).reverse().map(id => ({ id, list: loadPrev(id) }));
  const loading = rows.some(r => r.list === null);
  const got = rows.map(r => ({ id: r.id, e: r.list ? earnedIn(r.list, accs) : null }));
  const have = got.filter(g => g.e);
  const avg = have.length ? have.reduce((t, g) => t + g.e.turnover, 0) / have.length : 0;
  const diff = avg ? (c.gross - avg) / avg : null;
  const mon = id => H.MONTHS[+id.slice(5) - 1].slice(0, 3);
  if (!have.length && !loading) return `<aside class="earn slim"><b>Previous 3 months:</b> none on file yet. This fills in as you close more months here. <span class="hint">On screen only.</span></aside>`;
  return `<aside class="earn" aria-label="Earnings in the previous three months">
    <div class="earn-h"><b>Previous 3 months</b><span>turnover${have.some(g => g.e.payout != null) ? ' · payout' : ''}</span></div>
    <div class="earn-g">${got.map(g => `<div><span class="k">${mon(g.id)}</span><span class="v num">${g.e ? H.money(g.e.turnover) : (loading ? '…' : 'not on file')}</span>${g.e && g.e.payout != null ? `<span class="p num">${H.moneySigned(g.e.payout)}</span>` : ''}</div>`).join('')}
      <div class="now"><span class="k">${mon(state.monthId)} (this)</span><span class="v num">${H.money(c.gross)}</span><span class="p num">${H.moneySigned(c.payout)}</span></div></div>
    <div class="earn-f">${have.length ? `3-month average ${H.money(H.round2(avg))}${have.length < 3 ? ` (from ${have.length} month${have.length === 1 ? '' : 's'})` : ''} · this month <b class="${diff < -0.15 ? 'down' : diff > 0.15 ? 'up' : ''}">${diff >= 0 ? '+' : ''}${Math.round(diff * 100)}%</b>` : (loading ? 'Loading earlier months…' : 'No earlier months on file yet. This fills in as you close more months here.')} · on screen only</div>
  </aside>`;
}
function adjustRow(s, c) {
  const down = s.revAdjDir !== 'up', pct = Math.round(Math.abs(H.toNum(s.revAdj)) * 100);
  return `<div class="row adj-row"><span class="l">Adjust revenue
      <span class="seg" role="group" aria-label="Direction"><button class="${down ? 'on' : ''}" data-act="adj-dir" data-dir="down" aria-pressed="${down}">Decrease</button><button class="${down ? '' : 'on'}" data-act="adj-dir" data-dir="up" aria-pressed="${!down}">Increase</button></span>
      <select class="ed" data-f="revAdjPct" aria-label="Adjust booking revenue by">${[0, 5, 10, 15, 20, 25, 30].map(v => `<option value="${v}" ${v === pct ? 'selected' : ''}>${v ? v + '%' : 'No change'}</option>`).join('')}</select></span>
    <span class="a hint" data-out="radj">${c.adj ? `Booking revenue ${H.money(c.revBase)} → ${H.money(c.book)}` : ''}</span></div>`;
}
// Always compares booking revenue on screen with the Beds24 upload. Never on the PDF.
function revCompare(s, c, ed) {
  const orig = H.origRev(s);
  if (orig == null) return '';
  return `<div class="row screen-only rev-cmp" data-out-html="revcmp">${revCompareInner(s, c, ed, orig)}</div>`;
}
function revCompareInner(s, c, ed, orig) {
  if (orig == null) orig = H.origRev(s);
  const dOrig = s.directOrig != null ? H.toNum(s.directOrig) : null;
  const d = H.round2(c.book - orig), dd = dOrig == null ? 0 : H.round2(c.directAll - dOrig);
  const from = s.live ? `Beds24 ${H.money(orig)} Booking.com · ${H.money(dOrig || 0)} direct` : `Beds24 upload ${H.money(orig)}`;
  const when = s.live ? ` · updated ${agoText(s.live)}` : '';
  if (Math.abs(d) < 0.005 && Math.abs(dd) < 0.005) return `<span class="l"><span class="hint">${from} · matches${when}</span></span><span></span>`;
  const sg = v => (v > 0 ? '+' : '−') + H.money(Math.abs(v));
  const bits = [];
  if (Math.abs(d) >= 0.005) bits.push(`booking revenue now ${H.money(c.book)} · ${sg(d)}${orig ? ` (${d > 0 ? '+' : '−'}${Math.abs(d / orig * 100).toFixed(1)}%)` : ''}`);
  if (Math.abs(dd) >= 0.005) bits.push(`direct now ${H.money(c.directAll)} · ${sg(dd)}`);
  return `<span class="l"><span class="cmp-flag">Changed from Beds24</span> <span class="hint">${from} · ${bits.join(' · ')}</span></span>
    <span>${ed ? '<button class="btn link" data-act="rev-revert">Revert to Beds24</button>' : ''}</span>`;
}
/* a pooled unit's booking box: its own direct share is shown inside it while direct bookings are counted in */
function partBox(s, i) { const m = H.movedShares(s); return m ? H.round2(H.toNum(s.parts[i].rev) + m[i]) : s.parts[i].rev; }
function inp(field, value, cls, extra) {
  return `<input class="ed ${cls}" data-f="${field}" value="${esc(value)}" ${extra || ''} autocomplete="off">`;
}
function amt(v) { const n = H.toNum(v); return n ? String(n) : '0'; }

function paper(s, c, ed, monthId) {
  const [Y, M] = (monthId || state.monthId).split('-').map(Number);
  const mname = H.MONTHS[M - 1];
  const out = (k, fn) => `<span class="a" data-out="${k}">${fn}</span>`;
  const row = (l, a, cls) => `<div class="row ${cls || ''}"><span class="l">${l}</span>${a}</div>`;
  const pct = (f, v) => ed ? `${inp(f, +(H.toNum(v) * 100).toFixed(4), 'small', 'inputmode="decimal"')}%` : `<span class="hint">${H.pctText(H.toNum(v))}</span>`;
  const money = (f, v) => ed ? inp(f, amt(v), 'money', 'inputmode="decimal"') : `<span class="a">${H.money(v)}</span>`;
  const expRows = s.expenses.map((e, i) => row(
    ed ? `${inp('exp.' + i + '.label', e.label, 'text')}` : esc(e.label),
    ed ? `<span class="l">${inp('exp.' + i + '.amount', amt(e.amount), 'money', 'inputmode="decimal"')}<button class="x" data-act="del-exp" data-i="${i}" aria-label="Remove ${esc(e.label)}">×</button></span>`
       : `<span class="a">${c.fixedDeal ? H.money(e.amount) : H.moneyNeg(H.toNum(e.amount))}</span>`)).join('')
    + (ed ? `<div class="row"><span class="l"><button class="btn link" data-act="add-exp">+ Add expense</button></span><span></span></div>` : '');
  const oi = s.otherIncome || { desc: '', amount: 0 }, adj = s.adj || { desc: '', amount: 0 };
  // Direct bookings: everything not through Booking.com. A tick moves them into booking revenue.
  const bookHint = s.directIn ? (s.live ? 'Booking.com plus direct bookings' : 'export total plus direct bookings') : s.live ? 'Booking.com, from Beds24' : 'total from the revenue export';
  const dRows = hint => {
    if (!ed) return c.direct ? row('Direct bookings', `<span class="a">${H.money(c.direct)}</span>`)
      : c.moved ? `<div class="row screen-only"><span class="l"><span class="hint">Booking revenue includes ${H.money(c.moved)} of direct bookings (one figure on the PDF)</span></span><span></span></div>` : '';
    // ticked: the direct amount shows inside the booking revenue box above and this box reads 0; unticking puts it back
    return (s.directIn ? row(`Direct bookings<span class="hint">${H.money(H.toNum(s.direct))} moved into booking revenue</span>`, `<input class="ed money" value="0" disabled aria-label="Direct bookings (moved into booking revenue)">`)
      : row(`Direct bookings<span class="hint">${s.live ? 'everything not through Booking.com' : hint}</span>`, money('direct', s.direct)))
      + `<div class="row"><span class="l"><label class="tick"><input type="checkbox" data-f="directIn" id="din-${esc(s.acc)}" ${s.directIn ? 'checked' : ''}> Count direct bookings as booking revenue on this statement</label></span><span></span></div>`;
  };
  const other = (ed || c.oia || c.adja) ? `<div class="sec">OTHER</div>
    ${ed || c.oia ? row(`Other income ${ed ? inp('oi.desc', oi.desc, 'text', 'placeholder="What for"') : (oi.desc ? '- ' + esc(oi.desc) : '')}<span class="hint">no management fee charged</span>`, money('oi.amount', oi.amount)) : ''}
    ${ed || c.adja ? row(`Adjustment ${ed ? inp('adj.desc', adj.desc, 'text', 'placeholder="Reason"') : (adj.desc ? '- ' + esc(adj.desc) : '')}<span class="hint">use a minus for a deduction</span>`, money('adj.amount', adj.amount)) : ''}` : '';
  let bodyHtml;
  if (c.prepaid) {
    const have = new Set(s.expenses.map(e => H.norm(e.label)));
    const quick = ['Wifi', 'Electricity', 'Water', 'Parking'].filter(k => !have.has(H.norm(k)));
    const ops = s.ops || { desc: '', amount: 0 };
    bodyHtml = `<div class="sec">REVENUE</div>
      ${s.parts ? s.parts.map((p, i) => row(`${esc(H.partName(p.unit))} turnover`, ed ? money('part.' + i + '.rev', partBox(s, i)) : `<span class="a">${H.money(H.partTurnover(s, p))}</span>`)).join('')
        : row(ed ? `Booking revenue<span class="hint">${bookHint}</span>` : 'Booking revenue', ed ? money('rev', s.directIn ? H.round2(H.toNum(s.rev) + H.toNum(s.direct)) : s.rev) : out('ota', H.money(c.ota)))}
      ${dRows('added to booking revenue')}
      ${revCompare(s, c, ed)}
      ${row('Gross turnover', out('gross', H.money(c.gross)), 'b')}
      <div class="sec">UNIT COSTS</div>
      ${row(`Rent paid to the owner for ${mname} ${Y}`, ed ? money('fixed', s.fixed) : out('rent', H.moneyNeg(c.rentCost)))}
      ${s.expenses.map((e, i) => row(ed ? inp('exp.' + i + '.label', e.label, 'text') : esc(e.label),
        ed ? `<span class="l">${inp('exp.' + i + '.amount', amt(e.amount), 'money', 'inputmode="decimal"')}<button class="x" data-act="del-exp" data-i="${i}" aria-label="Remove ${esc(e.label)}">×</button></span>` : `<span class="a">${H.moneyNeg(H.toNum(e.amount))}</span>`)).join('')}
      ${ed ? `<div class="row"><span class="l quick-add">${quick.map(k => `<button class="btn link" data-act="add-cost" data-label="${k}">+ ${k}</button>`).join('')}<button class="btn link" data-act="add-exp">+ Other cost</button></span><span></span></div>` : ''}
      ${row('Gross profit to the company', out('gp', H.money(c.grossProfit)), 'b')}
      <div class="sec">OPERATING COSTS</div>
      ${row(`Less: OTA commission ${pct('otaPct', s.otaPct)}`, out('otac', H.moneyNeg(c.otac)))}
      ${ed || c.dirc ? row(`Less: direct booking fee ${pct('directPct', s.directPct)}`, out('dirc', H.moneyNeg(c.dirc))) : ''}
      ${ed || c.ops ? row(`Less: ops costs ${ed ? inp('ops.desc', ops.desc, 'text', 'placeholder="Cleaning, linen, staff"') : (ops.desc ? '- ' + esc(ops.desc) : '')}`, ed ? money('ops.amount', ops.amount) : out('opsc', H.moneyNeg(c.ops))) : ''}
      ${other}`;
  } else if (c.fixedDeal) {
    bodyHtml = `<div class="sec">FIXED MANAGEMENT</div>
      ${row(`<b>${c.prepaid ? 'Fixed rental' : 'Fixed management amount'} for ${mname} ${Y}</b>`, money('fixed', s.fixed), 'b')}${ed && !monthId ? seasonHint(s) : ''}
      ${other}
      ${s.expenses.length || ed ? `<div class="sec">COSTS COVERED BY ${esc(String(H.SET['Trading as']).toUpperCase())} (FOR YOUR INFORMATION)</div>${expRows}` : ''}
      ${ed ? (s.parts ? s.parts.map((p, i) => row(`<span class="hint">${esc(H.partName(p.unit))} booking revenue (not on the owner's statement)</span>`, money('part.' + i + '.rev', p.rev))).join('') : row('<span class="hint">Booking revenue this month (not on the owner\'s statement)</span>', money('rev', s.rev))) : ''}`;
  } else {
    bodyHtml = `<div class="sec">INCOME</div>
      ${s.parts
        ? s.parts.map((p, i) => row(`${esc(H.partName(p.unit))} turnover${ed && s.live ? '<span class="hint">Booking.com</span>' : ''}`, ed ? money('part.' + i + '.rev', partBox(s, i)) : `<span class="a">${H.money(H.partTurnover(s, p))}</span>`)).join('')
          + dRows('added to the turnover above')
        : row(ed ? `Booking revenue<span class="hint">${bookHint}</span>` : 'Booking revenue', ed ? money('rev', s.directIn ? H.round2(H.toNum(s.rev) + H.toNum(s.direct)) : s.rev) : out('ota', H.money(c.ota)))
          + dRows('added to booking revenue')}
      ${ed ? adjustRow(s, c) + revCompare(s, c, ed) : revCompare(s, c, ed) + (c.adj ? `<div class="row screen-only"><span class="l"><span class="hint">Booking revenue ${c.adj < 0 ? 'decreased' : 'increased'} ${Math.round(Math.abs(c.adj) * 100)}% from ${H.money(c.revBase)} (not shown on the PDF)</span></span><span></span></div>` : '')}
      ${row('Gross turnover', out('gross', H.money(c.gross)), 'b')}
      ${c.company ? '' : row(`Less: OTA commission ${pct('otaPct', s.otaPct)}`, out('otac', H.moneyNeg(c.otac)))}
      ${(ed && !c.company) || c.dirc ? row(`Less: direct booking fee ${pct('directPct', s.directPct)}`, out('dirc', H.moneyNeg(c.dirc))) : ''}
      ${row(`Received by ${esc(H.SET['Trading as'])}`, out('recv', H.money(c.recv)), 'b')}
      ${ed && !c.company ? `<div class="row"><span class="l"><label class="tick"><input type="checkbox" data-f="chargeCo" id="co-${esc(s.acc)}" ${c.co ? 'checked' : ''}> Charge changeover fees on this statement</label></span><span></span></div>` : ''}
      ${c.co ? row(`Less: changeover fees ${ed ? `${inp('arrivals', s.arrivals || 0, 'small', 'inputmode="numeric"')} changeovers × R ${inp('coRate', s.coRate || 0, 'small', 'inputmode="decimal"')}` : `<span class="hint">${H.toNum(s.arrivals)} changeovers × R${H.toNum(s.coRate)}</span>`}`, out('coc', H.moneyNeg(c.coc))) : ''}
      ${c.co && s.coCount ? `<div class="row screen-only"><span class="l"><span class="hint">Beds24 count: ${s.coCount.arr} new ${s.coCount.arr === 1 ? 'arrival' : 'arrivals'} + ${s.coCount.mid} every-3rd-day ${s.coCount.mid === 1 ? 'clean' : 'cleans'} = ${s.coCount.arr + s.coCount.mid}${H.toNum(s.arrivals) !== s.coCount.arr + s.coCount.mid ? ` · changed to ${H.toNum(s.arrivals)}` : ''}</span></span><span></span></div>` : ''}
      ${row('Net income', out('net', H.money(c.net)), 'b')}
      <div class="sec">DEDUCTIONS</div>
      ${c.company ? '' : row(`Management fee ${pct('mgmtPct', s.mgmtPct)} <span class="hint">of net income</span>`, out('fee', H.moneyNeg(c.fee)))}
      ${expRows}
      ${row('Total deductions', out('ded', H.moneyNeg(c.fee + c.texp)), 'b')}
      ${other}`;
  }
  const split = H.shares(s, c.payout);
  return `<article class="paper">
    <div class="p-head"><div class="co"><img src="${window.HH_LOGO.onLight}" alt="${esc(H.SET['Trading as'])}"><span>${esc(H.SET['Company legal name'])} | Reg ${esc(H.SET['Registration number'])}</span></div>
      <div class="meta"><b>${esc(c.prepaid ? 'UNIT PERFORMANCE (INTERNAL)' : H.SET['Document title'])}</b>No. ${esc(s.invNo)}<br>Period: ${mname} ${Y}<br>Date: ${new Date(Y, M, 0).getDate()} ${mname} ${Y}</div></div>
    <div class="p-parties">
      <div><div class="lab">${c.prepaid ? 'Rented from' : 'Prepared for'}</div>${ed ? `<div>${inp('owner', s.owner, 'wide', 'placeholder="Owner name"')}</div><div style="margin-top:4px">${inp('email', s.email, 'wide', 'placeholder="Owner email (optional)"')}</div>${s.company || H.regVat(s) ? `<div class="s" style="margin-top:4px">${esc([s.company, H.regVat(s)].filter(Boolean).join(' | '))}</div>` : ''}` : `<div class="v">${esc(s.owner || '-')}</div>${s.company ? `<div class="s">${esc(s.company)}</div>` : ''}${H.regVat(s) ? `<div class="s">${esc(H.regVat(s))}</div>` : ''}${s.email ? `<div class="s">${esc(s.email)}</div>` : ''}`}</div>
      <div><div class="lab">Property</div><div class="v">${esc(s.building)}</div><div class="s">${esc(H.unitLine(s))}</div></div>
      <div><div class="lab">Arrangement</div>${ed ? `<div><select class="ed wide" data-f="deal" id="deal-${esc(s.acc)}">${H.DEALS.concat(H.DEALS.includes(s.deal) ? [] : [s.deal]).map(d => `<option ${d === s.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>` : ''}${(() => { const a = H.arrangement(s, c); return `<div class="v" data-out="arr0">${esc(a[0])}</div><div class="s" data-out="arr1">${esc(a[1])}</div>`; })()}</div>
    </div>
    <div class="p-body">
      ${bodyHtml}
      <div class="payout"><b>${H.payoutLabel(c)}</b><span class="a" data-out="payout">${H.moneySigned(c.payout)}</span></div>
      ${split.length ? `<div class="sec">OWNER SPLIT · ONE STATEMENT AND PAYOUT EACH</div>${split.map((p, i) => row(`${esc(p.name)} <span class="hint">${H.pctText(p.pct)} share</span>${monthId ? '' : ` <button class="btn link" data-act="pdf-share" data-i="${i}">PDF</button>`}`, out('split' + i, H.money(p.amount)))).join('')}` : ''}
      ${ed ? `<div style="padding:10px 10px 0"><div class="hint" style="margin-bottom:4px">Note printed on the statement (optional)</div><textarea class="ed" data-f="note" id="note-${esc(s.acc)}">${esc(s.note)}</textarea></div>` : (s.note ? `<div class="p-note">Note: ${esc(s.note)}</div>` : '')}
    </div>
    <div class="p-foot"><span>${esc(c.company ? 'Company-owned unit: no payout. The net amount stays with the company as retained earnings.' : c.prepaid ? 'Internal report: the rent was prepaid to the owner. Not for sending to the owner.' : (H.SET['Payment note'] || ''))}<br><i>${esc(H.SET['Footer message'] || '')}</i></span><span>${esc(s.invNo)} | ${esc(s.parts ? s.parts.length + " units" : s.acc)}</span></div>
  </article>`;
}

function sourcePanel(s, ed) {
  const bits = [];
  const bks = (s.revLines || []).flatMap(l => (l.bk || []).map(k => [l.unit].concat(k)));
  if (bks.length) {
    const dt = d => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${H.MONTHS[m - 1].slice(0, 3)}`; };
    bks.sort((a, b) => String(a[2]).localeCompare(String(b[2])));
    bits.push(`<details><summary>Beds24 bookings this month (${bks.length})</summary><div class="table-wrap"><table><thead><tr>${s.parts ? '<th>Unit</th>' : ''}<th>Booking</th><th>Stay</th><th class="r">Nights this month</th><th>Channel</th><th class="r">This month</th></tr></thead><tbody>${bks.map(k => `<tr>${s.parts ? `<td>${esc(k[0])}</td>` : ''}<td class="num">${esc(k[1])}</td><td>${dt(k[2])} to ${dt(k[3])}</td><td class="r num">${k[4]}</td><td>${k[5] ? 'Booking.com' : 'Direct'}${k[7] && !k[5] ? ` <span class="hint">${esc(k[7])}</span>` : ''}</td><td class="r num">${H.money(k[6])}</td></tr>`).join('')}</tbody></table></div><p class="hint" style="margin:4px 0 0">A stay's price is spread evenly over its nights, so a stay across two months is split between them.</p></details>`);
  } else if (s.revLines && s.revLines.length) bits.push(`<details><summary>Revenue lines from the export (${s.revLines.length})</summary><table>${s.revLines.map(l => `<tr><td>${esc(l.unit)}</td><td class="num">${H.money(l.amount)}</td></tr>`).join('')}</table></details>`);
  if (s.sheet) {
    const parts = [];
    if (s.sheet.owner) parts.push('owner on sheet: ' + esc(s.sheet.owner));
    if (s.sheet.total != null) parts.push('sheet total: <span class="num">' + H.money(s.sheet.total) + '</span>');
    if (s.sheet.note) parts.push('sheet note: ' + esc(s.sheet.note));
    if (parts.length) bits.push('<div>Expenses sheet: ' + parts.join(' · ') + '</div>');
  } else bits.push('<div>No row for this owner on the expenses sheet.</div>');
  if (s.dealStatus === 'To confirm') bits.push('<div>The deal terms for this owner are still marked "to confirm" in the owner register.</div>');
  const hist = (s.history || []).slice(-4).reverse().map(h => `${esc(h.what)} ${new Date(h.at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`).join(' · ');
  if (hist) bits.push(`<div>History: ${hist}</div>`);
  const pb = poolButton(s); if (pb) bits.push(`<div>${pb}</div>`);
  if (ed) bits.push(`<div>${state.confirm === 'remember-' + s.acc ? `<span class="confirm">Use this owner's name, email, deal type, fee %, commission %, changeover setting${H.isFixed(s.deal) ? ' and fixed amount' : ''} for future months? <button class="btn primary" data-act="remember-yes">Yes, remember</button><button class="btn" data-act="confirm-no">Cancel</button></span>` : `<button class="btn link" data-act="remember" style="padding-left:0">Remember these deal terms for future months</button>`}</div>`);
  return `<div class="src">${bits.join('')}</div>`;
}

function finalView() {
  const fin = inStage('final'), sm = summarise();
  const total = fin.reduce((t, s) => t + paid(s), 0);
  const order = buildingOrder();
  fin.sort((a, b) => order.indexOf(a.building) - order.indexOf(b.building) || (a.owner || '').localeCompare(b.owner || ''));
  const waiting = sm.draft + sm.approved;
  const pdfCount = fin.reduce((t, s) => t + (H.parseSplit(s.split).length || 1), 0);
  const pre = fin.filter(s => s.deal === 'Fixed rental').reduce((t, s) => t + H.toNum(s.fixed), 0);
  const own = fin.filter(s => s.deal === H.COMPANY).reduce((t, s) => t + H.compute(s).payout, 0);
  return `
  <div class="stage-head">
    <div><h1>Final · ${esc(H.monthLabel(state.monthId))}</h1><p class="lead" style="margin:0">Signed-off statements, ready to send to owners.</p></div>
    <div class="sum"><div><span class="k">Final</span><span class="v num">${fin.length} of ${sm.count}</span></div>
      <div><span class="k">Paid in advance</span><span class="v num">${H.money(pre)}</span></div>
      ${payButton('To pay at month end', total)}
      ${(t => t.nPaid + t.nUnpaid ? `<div><span class="k">Paid · ${t.nPaid}</span><span class="v num pay-yes">${H.money(t.paid)}</span></div><div><span class="k">Still to pay · ${t.nUnpaid}</span><span class="v num">${H.money(t.unpaid)}</span></div>` : '')(payTally(fin))}
      ${own ? `<div><span class="k">Retained earnings</span><span class="v num">${H.money(own)}</span></div>` : ''}
      <button class="btn primary big" data-act="zip" ${fin.length ? '' : 'disabled'}>Download all ${pdfCount} as ZIP</button></div>
  </div>
  ${payBreakdown(fin, false)}
  ${lvNote('final')}
  ${mailOn() && fin.length ? mailCardHtml() : ''}
  ${mailDialog()}
  ${waiting ? `<div class="notes" style="margin:0 0 14px"><div class="note info">${sm.draft ? `${sm.draft} still to review` : ''}${sm.draft && sm.approved ? ' and ' : ''}${sm.approved ? `${sm.approved} waiting for sign-off` : ''}. The ZIP holds final statements only.</div></div>` : ''}
  ${closeBox(fin, waiting)}
  ${fin.length ? finalTable(fin) : `<div class="col"><div class="empty">No final statements yet. Sign them off on Current statements.</div></div>`}`;
}
/* ------------------------------------------------------------------ bank payouts (Netbank bulk payment CSV)
   Office only. Bank details live in config/payees (office-only by the database rules), never in the code:
   { accounts: [{ id, number, name, ben }], byBuilding: { building: accountId },
     payees: { id: { accs: [register accounts], share: co-owner name or '', name, acct, sub, branch, my, ben, from, other } },
     months: { 'YYYY-MM': { on: [row keys], off: [row keys] } } }
   One CSV row per Management / Fixed management statement (one per co-owner on split statements).
   A payee is found by the register units it covers, so it still fits when units are pooled or unpooled. */
const PO_DEFAULT_ACCOUNTS = [
  { id: 'pmh', number: '', name: 'Happy Home Hotels', ben: 'Happy Home Payout' },
  { id: 'ccp', number: '', name: 'City Club Prop (Pty) Ltd', ben: '' },
];
// WEX, York, Signature and Riverlands are paid from Happy Home Hotels; the rest from City Club Prop
const PO_PMH_BUILDINGS = /wex|york|signature|riverlands/i;
const PO_HEADER = " ,from account description,my statement description',beneficiary account number,beneficiary sub account number,beneficiary account branch code,Benificiary name ,beneficiary statement description,amount";
function poBlank() { return { accounts: JSON.parse(JSON.stringify(PO_DEFAULT_ACCOUNTS)), byBuilding: {}, payees: {}, months: {} }; }
async function poLoad(force) {
  if (state.po.cfg && !force) return state.po.cfg;
  let c = null;
  try { c = state.store.getPayees ? await state.store.getPayees() : null; } catch (e) { state.po.err = 'Could not load the bank details. Check your connection and refresh.'; }
  c = Object.assign(poBlank(), c || {});
  if (!c.accounts.length) c.accounts = poBlank().accounts;
  state.po.cfg = c; poListen(); return c;
}
// Live: someone else (Layla on her Bank details tab, or another office login) saves bank details
// and this screen picks them up straight away, without a refresh.
let poLive = null;
function poListen() {
  if (poLive || !FB.db || !FB.db.fs) return;
  try {
    poLive = FB.db.fs.collection('config').doc('payees').onSnapshot(snap => {
      if (!snap.exists || snap.metadata.hasPendingWrites) return;
      let d; try { d = snap.data(); d = typeof d.json === 'string' ? JSON.parse(d.json) : d; } catch (e) { return; }
      const old = state.po.cfg; if (!old) return;
      const me = whoAmI(), news = Object.entries(d.payees || {}).filter(([id, x]) => x.by && x.by !== me && (!old.payees[id] || old.payees[id].at !== x.at));
      state.po.cfg = Object.assign(poBlank(), d);
      if (!news.length) return;
      const who = news[0][1].by.split('@')[0];
      toast(news.length === 1 ? `${who[0].toUpperCase() + who.slice(1)} updated ${news[0][1].name}'s bank details` : `${who[0].toUpperCase() + who.slice(1)} updated ${news.length} bank details`);
      if (state.po.edit) return; // don't wipe a dialog that's open
      if (state.role === 'accounts' ? acc.view === 'bank' : state.tab === 'payouts') render();
    }, () => { poLive = null; });
  } catch (e) { poLive = null; }
}
async function poSave(msg) {
  try { await state.store.savePayees(JSON.parse(JSON.stringify(state.po.cfg))); if (msg) toast(msg); }
  catch (e) { toast('Could not save the bank details. Check your connection and try again.'); }
}
const poNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const poDigits = s => String(s || '').replace(/\D+/g, '');
function poAcct(id) { const a = state.po.cfg.accounts; return a.find(x => x.id === id) || a[0]; }
function poDefaultFrom(building) {
  const c = state.po.cfg, set = c.byBuilding[building];
  if (set && c.accounts.some(a => a.id === set)) return set;
  const want = PO_PMH_BUILDINGS.test(building || '') ? 'pmh' : 'ccp';
  return (c.accounts.find(a => a.id === want) || c.accounts[0]).id;
}
const poKey = (s, i) => s.acc + (i == null ? '' : '#' + i);
function poShareOk(x, p) {
  if (!p) return !x.share;
  const a = poNorm(x.share), b = poNorm(p.name);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}
// payees whose units overlap this statement (and the same co-owner), best fit first
function poPayees(s, p) {
  const accs = s.acc.split('+');
  return Object.entries(state.po.cfg.payees).map(([id, x]) => ({ id, x, n: (x.accs || []).filter(a => accs.includes(a)).length }))
    .filter(r => r.n && poShareOk(r.x, p))
    .sort((a, b) => b.n - a.n || Math.abs((a.x.accs || []).length - accs.length) - Math.abs((b.x.accs || []).length - accs.length));
}
function poBuildingShort(b) { return b === '1 On Albert' ? 'Albert' : b === '22 On York' ? 'York' : b === 'City Club Signature' ? 'Signature' : b; }
function poLabel(s) {
  const u = s.parts ? s.parts.map(p => p.unit).filter(Boolean).join('/') : (s.unit || '');
  return (poBuildingShort(s.building) + (u ? ' ' + u : '')).trim();
}
function poRows() {
  const id = state.monthId, sel = (state.po.cfg.months[id] || {});
  const on = new Set(sel.on || []), off = new Set(sel.off || []);
  return finalKeys(list().filter(s => PAID_DEALS.includes(s.deal))).map(({ s, p, i }) => {
    const key = poKey(s, i), found = poPayees(s, p), pe = found[0] || null, x = pe ? pe.x : null;
    const amount = H.round2(p ? p.amount : H.compute(s).payout), rec = (s.paidOut || {})[payKey(i)] || null;
    const ready = !!(x && x.acct && x.branch), can = ready && amount > 0;
    const dflt = can && !x.other && s.status === 'final' && !rec;
    return { key, s, p, i, pid: pe && pe.id, x, more: found.length - 1, amount, rec, ready, can, from: (x && x.from && state.po.cfg.accounts.some(a => a.id === x.from)) ? x.from : poDefaultFrom(s.building),
      on: can && (on.has(key) || (!off.has(key) && dflt)) };
  });
}
function poCsvCell(v) { const t = String(v == null ? '' : v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }
function poCsv(rows, acct) {
  const lines = rows.map(r => [acct.number, acct.name, r.x.my, r.x.acct, r.x.sub || '', r.x.branch, r.x.name, r.x.ben, r.amount.toFixed(2)].map(poCsvCell).join(','));
  return [PO_HEADER, ...lines].join('\r\n'); // CRLF, no newline at the end, as Netbank's own export
}
function poSetOn(keys, on) {
  const id = state.monthId, c = state.po.cfg, m = c.months[id] = c.months[id] || { on: [], off: [] };
  const ks = new Set(keys);
  m.on = (m.on || []).filter(k => !ks.has(k)); m.off = (m.off || []).filter(k => !ks.has(k));
  (on ? m.on : m.off).push(...keys);
}

function payoutsView() {
  if (!state.monthId) return `<div class="col"><div class="empty">Open a month first.</div></div>`;
  if (!state.po.cfg) { poLoad().then(() => { if (state.tab === 'payouts') render(); }); return `<div class="loading">Loading bank details…</div>`; }
  const c = state.po.cfg, rows = poRows(), order = buildingOrder();
  rows.sort((a, b) => order.indexOf(a.s.building) - order.indexOf(b.s.building) || firstUnit(a.s).localeCompare(firstUnit(b.s), undefined, { numeric: true }) || (a.i || 0) - (b.i || 0));
  const missing = rows.filter(r => !r.ready).length, notFinal = rows.filter(r => r.s.status !== 'final').length;
  const dl = state.po.dl;
  const section = a => {
    const rs = rows.filter(r => r.from === a.id), picked = rs.filter(r => r.on), total = H.round2(picked.reduce((t, r) => t + r.amount, 0));
    const blds = [...new Set(rs.map(r => r.s.building))];
    const noNo = !poDigits(a.number);
    return `<section class="col po-sec">
      <div class="po-head"><div><h2>From ${esc(a.name || 'account')}</h2><span class="hint">${a.number ? 'Account ' + esc(a.number) : 'No account number yet'} · <button class="btn link" data-act="po-settings" style="padding:0">Change</button></span></div>
        <div class="po-tot"><span class="k">${picked.length} of ${rs.length} selected</span><span class="v num">${H.money(total)}</span></div>
        <button class="btn primary" data-act="po-dl" data-a="${esc(a.id)}" ${picked.length && !noNo ? '' : 'disabled'} title="${noNo ? 'Add this account number first (Change)' : ''}">Download CSV</button></div>
      ${dl && dl.a === a.id && dl.keys.length ? `<div class="note info po-dlnote">Downloaded ${dl.n} ${dl.n === 1 ? 'payment' : 'payments'} for ${H.money(dl.total)}. Once the bank has paid them: <button class="btn link" data-act="po-markpaid" data-a="${esc(a.id)}">Mark ${dl.keys.length === 1 ? 'it' : 'these ' + dl.keys.length} paid on Final</button><button class="btn link" data-act="po-dl-x">Not now</button></div>` : ''}
      ${rs.length ? `<div class="table-wrap"><table class="t po-t"><thead><tr><th><input type="checkbox" data-po-all="${esc(a.id)}" aria-label="Select all from ${esc(a.name)}" ${rs.some(r => r.can) && rs.filter(r => r.can).every(r => r.on) ? 'checked' : ''}></th><th>Owner and unit</th><th>Pay to</th><th>Statement descriptions</th><th class="r">Amount</th><th>From</th><th></th></tr></thead>
      ${blds.map(b => { const br = rs.filter(r => r.s.building === b), bc = br.filter(r => r.can);
        return `<tbody><tr class="bgrp"><td><input type="checkbox" data-po-b="${esc(b)}" data-a="${esc(a.id)}" aria-label="Select all in ${esc(b)}" ${bc.length ? '' : 'disabled'} ${bc.length && bc.every(r => r.on) ? 'checked' : ''}></td><td colspan="6"><b>${esc(b)}</b> <span class="bgrp-n">${br.filter(r => r.on).length} of ${br.length} · <span class="num">${H.money(br.filter(r => r.on).reduce((t, r) => t + r.amount, 0))}</span></span></td></tr>
        ${br.map(poRow).join('')}</tbody>`; }).join('')}
      </table></div>` : `<div class="empty">No payouts from this account this month.</div>`}
    </section>`;
  };
  return `
  <div class="stage-head">
    <div><h1>Bank payouts · ${esc(H.monthLabel(state.monthId))}</h1><p class="lead" style="margin:0">Tick the owners to pay, then download a Netbank bulk payment file for each account. Management and Fixed management payouts only.</p></div>
    <div class="sum"><button class="btn" data-act="po-import">Import bank details from a Netbank CSV</button><input type="file" id="po-file" accept=".csv,text/csv" multiple hidden></div>
  </div>
  ${state.po.err ? `<div class="note bad" style="margin-bottom:12px">${esc(state.po.err)}</div>` : ''}
  ${rows.length && (missing || notFinal) ? `<div class="notes" style="margin:0 0 14px">${missing ? `<div class="note">${missing} ${missing === 1 ? 'payout has' : 'payouts have'} no bank details yet, so ${missing === 1 ? 'it stays' : 'they stay'} off the file. Use <b>Add bank details</b> on the row, or import last month's Netbank CSV.</div>` : ''}${notFinal ? `<div class="note info">${notFinal} ${notFinal === 1 ? 'statement is' : 'statements are'} not signed off yet. ${notFinal === 1 ? 'It starts' : 'They start'} unticked; tick to pay anyway.</div>` : ''}</div>` : ''}
  ${poBenSection()}
  ${rows.length ? c.accounts.map(section).join('') : `<div class="col"><div class="empty">No Management or Fixed management statements in ${esc(H.monthLabel(state.monthId))} yet.</div></div>`}
  ${state.po.edit ? poEditDialog() : ''}${state.po.imp ? poImportDialog() : ''}${state.po.settings ? poSettingsDialog() : ''}`;
}
/* ---- Netbank "new / changed beneficiary" upload: beneficiaries whose details are new or changed since they were last loaded */
const PO_BEN_HEADER = 'Beneficiary name†,Beneficiary account number†,Branch code†,Beneficiary reference number,Beneficiary statement description†,My statement description,Daily payment limit†,Monthly payment limit†,Notification sms number,Notification email address,Notification fax number,Default notification';
function poBenCsv(list) { return [PO_BEN_HEADER, ...list.map(x => [x.name, x.acct, x.branch, '', '', '', '', '', '', '', '', ''].map(poCsvCell).join(','))].join('\r\n'); }
// imported from an earlier payment file = already on Netbank; anything added or changed here since = still to load
const poBenIsPending = x => !!x.acct && (x.bankAt ? !x.loadedAt || x.bankAt > x.loadedAt : !x.src && !x.loadedAt);
function poPayeeBuilding(x) { const r = H.byAcc.get((x.accs || [])[0]); return r ? r.property : ''; }
function poPayeeFor(x) { return (x.accs || []).length ? poMatchLabel({ accs: x.accs, share: x.share }) : 'Not linked to a unit'; }
function poBenPending() {
  const off = new Set(state.po.benOff || []);
  return Object.entries(state.po.cfg.payees).filter(([, x]) => poBenIsPending(x)).map(([pid, x]) => ({ pid, x, on: !off.has(pid),
    from: x.from && state.po.cfg.accounts.some(a => a.id === x.from) ? x.from : poDefaultFrom(poPayeeBuilding(x)), isNew: !x.loadedAt }))
    .sort((a, b) => a.x.name.localeCompare(b.x.name));
}
function poBenSection() {
  const c = state.po.cfg, pend = poBenPending(), open = !!state.po.benOpen, q = H.norm(state.po.benQ || ''), d = state.po.benDl;
  const found = q ? Object.entries(c.payees).filter(([, x]) => H.norm(x.name + ' ' + x.acct + ' ' + poPayeeFor(x)).includes(q)).slice(0, 12) : [];
  const row = r => `<tr><td><input type="checkbox" data-po-ben="${esc(r.pid)}" ${r.on ? 'checked' : ''} aria-label="Include ${esc(r.x.name)}"></td><td><b>${esc(r.x.name)}</b> <span class="chip ${r.isNew ? 'good' : 'warn'}">${r.isNew ? 'New' : 'Changed'}</span><div class="hint">${esc(poPayeeFor(r.x))}${r.x.by ? ` · ${r.isNew ? 'added' : 'changed'} by ${esc(String(r.x.by).split('@')[0])} ${esc(whenText(r.x.bankAt || r.x.at))}` : ''}</div>${r.x.was ? `<div class="hint">Was ${r.x.was.name !== r.x.name ? esc(r.x.was.name) + ' · ' : ''}<span class="num">${esc(r.x.was.acct)} · ${esc(r.x.was.branch)}</span></div>` : ''}</td><td class="num">${esc(r.x.acct)}</td><td class="num">${esc(r.x.branch)}</td><td class="r"><button class="btn link" data-act="po-ben-edit" data-pid="${esc(r.pid)}">Edit</button></td></tr>`;
  return `<section class="col po-sec po-ben">
    <button class="po-ben-h" data-act="po-ben" aria-expanded="${open}"><span class="caret" aria-hidden="true">▾</span><b>New and changed beneficiaries</b>${pend.length ? `<span class="chip warn">${pend.length} to load on Netbank</span>` : '<span class="chip good">All loaded</span>'}</button>
    ${open ? `<div class="po-ben-b">
      <p class="hint" style="margin:0">Load these on Netbank first (beneficiary upload), then pay them with the payment files below. Anyone you add, or whose account, branch or name you change, shows here until you mark them loaded.</p>
      <div class="mail-row"><button class="btn" data-act="po-ben-new">+ New beneficiary</button><input type="search" class="ed" id="po-ben-q" placeholder="Find a beneficiary to update" value="${esc(state.po.benQ || '')}" style="min-width:240px" aria-label="Find a beneficiary to update"></div>
      ${q ? (found.length ? `<div class="table-wrap"><table class="t"><tbody>${found.map(([pid, x]) => `<tr><td><b>${esc(x.name)}</b><div class="hint">${esc(poPayeeFor(x))}</div></td><td class="num">${esc(x.acct)} · ${esc(x.branch)}</td><td class="r"><button class="btn link" data-act="po-ben-edit" data-pid="${esc(pid)}">Update</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">No beneficiary matches.</p>') : ''}
      ${c.accounts.map(a => { const rs = pend.filter(r => r.from === a.id), n = rs.filter(r => r.on).length; if (!rs.length) return '';
        return `<div class="po-ben-acc"><div class="po-head"><div><h2>For ${esc(a.name)}</h2><span class="hint">${a.number ? 'Account ' + esc(a.number) : ''}</span></div><button class="btn primary" style="margin-left:auto" data-act="po-ben-dl" data-a="${esc(a.id)}" ${n ? '' : 'disabled'}>Download beneficiary CSV (${n})</button></div>
          ${d && d.a === a.id ? `<div class="note info po-dlnote">Downloaded ${d.pids.length}. Once Netbank has accepted them: <button class="btn link" data-act="po-ben-loaded">Mark ${d.pids.length === 1 ? 'it' : 'these ' + d.pids.length} as loaded</button><button class="btn link" data-act="po-ben-dl-x">Not now</button></div>` : ''}
          <div class="table-wrap"><table class="t po-t"><thead><tr><th></th><th>Beneficiary</th><th>Account number</th><th>Branch</th><th></th></tr></thead><tbody>${rs.map(row).join('')}</tbody></table></div></div>`; }).join('')}
      ${pend.length ? '' : '<p class="hint" style="margin:0">Nothing new or changed. Use + New beneficiary, or find someone above to update their account.</p>'}
    </div>` : ''}
  </section>`;
}
function poRow(r) {
  const x = r.x, s = r.s, who = r.p ? r.p.name : (s.owner || '-');
  const chips = [
    s.status !== 'final' ? `<span class="chip warn">${s.status === 'draft' ? 'In review' : 'Not signed off'}</span>` : '',
    r.rec ? `<span class="chip good" title="Marked paid ${esc(whenText(r.rec.at))}">Paid</span>` : '',
    x && x.other ? `<span class="chip" title="Left off the file unless you tick it">Paid another way</span>` : '',
    x && poBenIsPending(x) ? `<span class="chip warn" title="${x.was ? 'Account was ' + esc(x.was.acct) + '. ' : ''}Load it with the beneficiary CSV (New and changed beneficiaries) before paying">${x.was ? 'Account changed' : 'New account'}: load on Netbank first</span>` : '',
    r.amount <= 0 ? `<span class="chip bad">Nothing to pay</span>` : '',
    r.more > 0 ? `<span class="chip warn" title="These units have ${r.more + 1} different bank accounts on file. Unpool the statement on To review to pay each one separately.">${r.more + 1} bank accounts</span>` : '',
  ].join(' ');
  return `<tr class="${r.on ? 'po-on' : ''}"><td><input type="checkbox" data-po="${esc(r.key)}" ${r.on ? 'checked' : ''} ${r.can ? '' : 'disabled'} aria-label="Pay ${esc(who)}"></td>
    <td><b>${esc(who)}</b>${r.p ? ` <span class="chip">${H.pctText(r.p.pct)}</span>` : ''}<div class="hint">${esc(s.parts ? s.unit : H.unitLine(s))} · ${esc(s.deal)}</div>${chips ? `<div>${chips}</div>` : ''}</td>
    <td>${x && x.acct ? `${esc(x.name)}<div class="hint num">${esc(x.acct)} · branch ${esc(x.branch)}</div>` : '<span class="hint">No bank details</span>'}</td>
    <td>${x && x.acct ? `<div class="po-desc">${esc(x.my)}</div><div class="hint po-desc">${esc(x.ben)}</div>` : ''}</td>
    <td class="r num"><b>${H.moneySigned(r.amount)}</b></td>
    <td>${x ? `<select class="ed" data-po-from="${esc(r.pid)}" aria-label="Pay from">${state.po.cfg.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === r.from ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : ''}</td>
    <td class="r"><button class="btn link" data-act="po-edit" data-k="${esc(r.key)}">${x ? 'Edit' : 'Add bank details'}</button></td></tr>`;
}
function poEditDialog() {
  const e = state.po.edit, f = e.f, c = state.po.cfg;
  const fld = (k, label, help, attrs = '') => `<div class="fld"><label for="po-${k}">${label}</label><input class="ed" id="po-${k}" data-pof="${k}" value="${esc(f[k] || '')}" autocomplete="off" ${attrs}>${help ? `<span class="help">${help}</span>` : ''}</div>`;
  return `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true"><div class="panel-h"><h2>Bank details · ${esc(e.title)}</h2><button class="btn link" data-act="po-edit-x">Close</button></div><div class="panel-b">
    <p class="hint" style="margin:0">Kept for every month. Only office logins can see these.</p>
    <div class="form">
      ${fld('name', 'Beneficiary name')}
      ${fld('acct', 'Account number', '', 'inputmode="numeric"')}
      ${fld('branch', 'Branch code', '', 'inputmode="numeric"')}
      ${fld('sub', 'Sub account number', 'Usually empty', 'inputmode="numeric"')}
      ${fld('my', 'My statement description', 'Shows on your bank statement')}
      ${fld('ben', 'Beneficiary statement description', "Shows on the owner's statement")}
      <div class="fld"><label for="po-from">Pay from</label><select class="ed wide" id="po-from" data-pof="from">${c.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === f.from ? 'selected' : ''}>${esc(a.name)}${a.number ? ' · ' + esc(a.number) : ''}</option>`).join('')}</select></div>
      <div class="fld"><label>&nbsp;</label><label class="tick"><input type="checkbox" data-pof="other" ${f.other ? 'checked' : ''}> Paid another way: leave off the file unless I tick it</label></div>
    </div>
    ${e.err ? `<div class="note bad">${esc(e.err)}</div>` : ''}
    <div class="modal-act">${e.pid ? '<button class="btn danger" data-act="po-edit-del" style="margin-right:auto">Remove bank details</button>' : ''}<button class="btn" data-act="po-edit-x">Cancel</button><button class="btn primary" data-act="po-edit-save">Save</button></div></div></div></div>`;
}
function poOpenEdit(key) {
  const r = poRows().find(x => x.key === key); if (!r) return;
  const x = r.x || {}, a = poAcct(r.from), label = poLabel(r.s), who = r.p ? r.p.name : (r.s.owner || '');
  state.po.edit = { key, pid: r.pid || null, title: (who ? who + ' · ' : '') + label, f: r.x ? Object.assign({ sub: '', other: false }, x, { from: r.from }) : { name: (who ? who + ' - ' : '') + label, acct: '', branch: '', sub: '', my: label + ' Payout', ben: a.ben || label + ' Payout', from: r.from, other: false } };
  render(); const n = $('#po-acct'); if (n && !r.x) n.focus();
}
async function poSaveEdit() {
  const e = state.po.edit, f = e.f, c = state.po.cfg;
  const acct = poDigits(f.acct), branch = poDigits(f.branch), sub = poDigits(f.sub);
  if (!String(f.name || '').trim()) { e.err = 'Type the beneficiary name.'; return render(); }
  if (acct.length < 5 || acct.length > 16) { e.err = 'The account number should be 5 to 16 digits.'; return render(); }
  if (branch.length !== 6) { e.err = 'The branch code should be 6 digits.'; return render(); }
  if (!String(f.my || '').trim() || !String(f.ben || '').trim()) { e.err = 'Fill in both statement descriptions.'; return render(); }
  const r = poRows().find(x => x.key === e.key);
  const rec = { name: f.name.trim(), acct, branch, sub, my: f.my.trim(), ben: f.ben.trim(), from: f.from, other: !!f.other, at: new Date().toISOString(), by: whoAmI() };
  const prev = e.pid && c.payees[e.pid];
  // new or changed account: goes on the next Netbank beneficiary upload
  if (!prev || prev.acct !== acct || prev.branch !== branch || prev.name !== rec.name) {
    rec.bankAt = rec.at;
    // keep what Netbank has now, so the office can see what changed (until it is loaded)
    if (prev && prev.acct) rec.was = poBenIsPending(prev) && prev.was ? prev.was : { name: prev.name, acct: prev.acct, branch: prev.branch };
  }
  if (prev) Object.assign(prev, rec);
  else if (e.accs || r) c.payees['p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)] = Object.assign(e.accs ? { accs: e.accs, share: e.share || '' } : { accs: r.s.acc.split('+'), share: r.p ? r.p.name : '' }, rec);
  state.po.edit = null; render();
  await poSave('Bank details saved');
}

/* ---- import bank details from a Netbank bulk payment CSV (the file the bank accepts) */
function poParseCsv(text) {
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(x => String(x).trim()));
}
// which register units a bank line is for: building + unit numbers, else the owner's name
function poMatch(text) {
  const t = ' ' + poNorm(text) + ' ', units = unitIndex().map(u => ({ acc: u.r.acc, b: u.r.property, unit: String(u.r.unit || ''), owner: u.now.name || '', split: u.now.split || '' }));
  const STOP = new Set(['on', 'the', 'city', 'club', 'hotel', 'hotels', 'view', 'street']);
  const words = b => poNorm(b).split(' ').filter(w => w.length > 2 && !/^\d+$/.test(w) && !STOP.has(w));
  const blds = [...new Set(units.map(u => u.b))].filter(b => words(b).some(w => t.includes(' ' + w + ' ')));
  const nums = [...new Set((poNorm(text).match(/\b\d{3}\b/g) || []))];
  const ownerHit = list => {
    let best = [], len = 0;
    for (const u of list) for (const part of String(u.owner).split(/[\/&,+]|\band\b/i).map(poNorm).filter(x => x.length >= 4)) {
      if (t.includes(' ' + part + ' ') && part.length >= len) { if (part.length > len) best = []; len = part.length; best.push(u); }
    }
    return best;
  };
  let hit = [];
  for (const b of blds.length ? blds : [null]) {
    const inB = b ? units.filter(u => u.b === b) : units;
    let h = nums.length ? inB.filter(u => nums.some(n => new RegExp('(^|\\D)' + n + '(\\D|$)').test(u.unit))) : [];
    if (!h.length && b && inB.length === 1) h = inB;
    if (!h.length) h = ownerHit(inB);
    if (!h.length && b) { const nb = inB.filter(u => !u.unit); if (nb.length === 1) h = nb; }
    hit.push(...h);
  }
  hit = [...new Map(hit.map(u => [u.acc, u])).values()];
  if (!hit.length) return null;
  // a co-owner named on the line (split statements, e.g. City Club Signature)
  const names = H.parseSplit(hit[0].split).map(p => p.name);
  const share = names.find(n => poNorm(n).split(' ').some(w => w.length > 2 && t.includes(' ' + w + ' '))) || '';
  return { accs: hit.map(u => u.acc), share };
}
const poMatchLabel = m => m ? m.accs.map(a => { const r = H.byAcc.get(a); return r ? poBuildingShort(r.property) + (r.unit ? ' ' + r.unit : '') : a; }).join(', ') + (m.share ? ' · ' + m.share : '') : '';
async function poImportFiles(files) {
  const c = await poLoad(), lines = [];
  for (const file of files) {
    const rows = poParseCsv(await file.text());
    for (const r of rows) {
      if (r.length < 9 || !/^\d{5,}$/.test(poDigits(r[0])) || !poDigits(r[3])) continue; // header or blank
      const [fromNo, fromName, my, acct, sub, branch, name, ben] = r.map(x => String(x || '').trim());
      const text = my + ' ' + name, m = poMatch(text);
      lines.push({ fromNo: poDigits(fromNo), fromName, my, acct: poDigits(acct), sub: poDigits(sub), branch: poDigits(branch), name, ben, amount: H.toNum(r[8]), m, use: m ? 'y' : 'n', file: file.name });
    }
  }
  if (!lines.length) { toast('No payment lines found in that file'); return; }
  state.po.imp = { lines };
  render();
}
function poImportDialog() {
  const L = state.po.imp.lines, ok = L.filter(l => l.m && l.use === 'y').length;
  const opts = l => { const all = unitIndex().filter(u => u.now.deal !== H.COMPANY); return `<select class="ed" data-poi="${L.indexOf(l)}" aria-label="Units for this line"><option value="">Skip this line</option>${l.m ? `<option value="__m" ${l.use === 'y' ? 'selected' : ''}>${esc(poMatchLabel(l.m))}</option>` : ''}${all.map(u => `<option value="${esc(u.r.acc)}">${esc(poBuildingShort(u.r.property) + (u.r.unit ? ' ' + u.r.unit : '') + ' · ' + (u.now.name || ''))}</option>`).join('')}</select>`; };
  return `<div class="overlay"><div class="dialog wide-d" role="dialog" aria-modal="true"><div class="panel-h"><h2>Import bank details</h2><button class="btn link" data-act="po-imp-x">Close</button></div><div class="panel-b">
    <p style="margin:0">${L.length} payment lines found. ${ok} matched to units. Check each match, pick the unit for any that didn't match, then save. Amounts in the file are ignored: the month's payouts are used.</p>
    <div class="table-wrap"><table class="t"><thead><tr><th>Line in the file</th><th>Pay to</th><th>Units</th></tr></thead><tbody>
    ${L.map(l => `<tr><td>${esc(l.my)}<div class="hint">${esc(l.fromName)} · ${esc(l.fromNo)}</div></td><td>${esc(l.name)}<div class="hint num">${esc(l.acct)} · ${esc(l.branch)}</div></td><td>${opts(l)}${!l.m && l.use === 'n' ? ' <span class="chip warn">Not matched</span>' : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="modal-act"><button class="btn" data-act="po-imp-x">Cancel</button><button class="btn primary" data-act="po-imp-save">Save ${L.filter(l => l.use !== 'n').length} bank details</button></div></div></div></div>`;
}
async function poImportSave() {
  const c = state.po.cfg, L = state.po.imp.lines; let n = 0;
  for (const l of L) {
    if (l.use === 'n' || !l.acct) continue;
    const m = l.use === 'y' ? l.m : { accs: [l.use], share: '' };
    let a = c.accounts.find(x => poDigits(x.number) === l.fromNo);
    if (!a) {
      // fill in a default account's number by its name, else add the account
      a = c.accounts.find(x => !poDigits(x.number) && poNorm(x.name).split(' ')[0] === poNorm(l.fromName).split(' ')[0] && poNorm(l.fromName).includes(poNorm(x.name).split(' ').slice(0, 2).join(' ')));
      if (a) a.number = l.fromNo; else { a = { id: 'a' + l.fromNo, number: l.fromNo, name: l.fromName, ben: '' }; c.accounts.push(a); }
    }
    const same = Object.entries(c.payees).find(([, x]) => (x.share || '') === (m.share || '') && x.accs.length === m.accs.length && x.accs.every(y => m.accs.includes(y)));
    const rec = { accs: m.accs, share: m.share || '', name: l.name, acct: l.acct, sub: l.sub, branch: l.branch, my: l.my, ben: l.ben, from: a.id, other: same ? !!same[1].other : false, at: new Date().toISOString(), by: whoAmI(), src: l.file, bankAt: new Date().toISOString(), loadedAt: new Date().toISOString() }; // from a payment file: already on Netbank
    if (same) c.payees[same[0]] = rec; else c.payees['p' + Date.now().toString(36) + (n + 1) + Math.random().toString(36).slice(2, 5)] = rec;
    n++;
  }
  state.po.imp = null; render();
  await poSave(`${n} bank details saved`);
  render();
}

/* ---- the two paying accounts and which buildings use which */
function poSettingsDialog() {
  const d = state.po.settings, blds = [...new Set(list().filter(s => PAID_DEALS.includes(s.deal)).map(s => s.building).concat(buildingOrder()))];
  return `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true"><div class="panel-h"><h2>Paying accounts</h2><button class="btn link" data-act="po-set-x">Close</button></div><div class="panel-b">
    ${d.accounts.map((a, i) => `<div class="form"><div class="fld"><label>Account name</label><input class="ed" data-pos="${i}.name" value="${esc(a.name)}"></div><div class="fld"><label>Account number</label><input class="ed" data-pos="${i}.number" value="${esc(a.number)}" inputmode="numeric"></div>
      <div class="fld"><label>Default beneficiary statement description</label><input class="ed" data-pos="${i}.ben" value="${esc(a.ben || '')}"><span class="help">For new owners. Empty = same as my description.</span></div></div>`).join('<hr class="po-hr">')}
    <div><b>Default account per building</b><p class="hint" style="margin:2px 0 8px">Used for owners who have no account picked on their own bank details.</p>
    <div class="form">${blds.map(b => `<div class="fld"><label>${esc(b)}</label><select class="ed" data-posb="${esc(b)}">${d.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === (d.byBuilding[b] || (PO_PMH_BUILDINGS.test(b) ? 'pmh' : 'ccp')) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`).join('')}</div></div>
    ${d.err ? `<div class="note bad">${esc(d.err)}</div>` : ''}
    <div class="modal-act"><button class="btn" data-act="po-set-x">Cancel</button><button class="btn primary" data-act="po-set-save">Save</button></div></div></div></div>`;
}

async function payoutAction(act, t) {
  const c = state.po.cfg;
  switch (act) {
    case 'po-import': { const f = $('#po-file'); if (f) { f.value = ''; f.click(); } return; }
    case 'po-imp-x': state.po.imp = null; return render();
    case 'po-imp-save': return poImportSave();
    case 'po-edit': return poOpenEdit(t.dataset.k);
    case 'po-edit-x': state.po.edit = null; return render();
    case 'po-edit-save': return poSaveEdit();
    case 'po-edit-del': { const e = state.po.edit; if (e && e.pid) delete c.payees[e.pid]; state.po.edit = null; render(); return poSave('Bank details removed'); }
    case 'po-settings': state.po.settings = { accounts: JSON.parse(JSON.stringify(c.accounts)), byBuilding: Object.assign({}, c.byBuilding) }; return render();
    case 'po-set-x': state.po.settings = null; return render();
    case 'po-set-save': {
      const d = state.po.settings;
      for (const a of d.accounts) { a.number = poDigits(a.number); a.name = String(a.name || '').trim(); if (!a.name) { d.err = 'Each account needs a name.'; return render(); } }
      c.accounts = d.accounts; c.byBuilding = d.byBuilding; state.po.settings = null; render(); return poSave('Paying accounts saved');
    }
    case 'po-dl': {
      const a = poAcct(t.dataset.a), rows = poRows().filter(r => r.on && r.from === a.id);
      if (!rows.length) return;
      const name = `${a.name} payouts - ${H.monthLabel(state.monthId)}.csv`.replace(/[\\/:*?"<>|]+/g, '-');
      await saveBlob(name, new Blob([poCsv(rows, a)], { type: 'text/csv' }));
      const keys = rows.filter(r => !r.rec && r.s.status === 'final').map(r => r.key);
      state.po.dl = { a: a.id, n: rows.length, total: H.round2(rows.reduce((x, r) => x + r.amount, 0)), keys };
      await poSave(); return render();
    }
    case 'po-dl-x': state.po.dl = null; return render();
    case 'po-ben': state.po.benOpen = !state.po.benOpen; return render();
    case 'po-ben-new': {
      const from = c.accounts[0].id;
      state.po.edit = { key: null, pid: null, accs: [], share: '', title: 'New beneficiary', f: { name: '', acct: '', branch: '', sub: '', my: '', ben: poAcct(from).ben || '', from, other: false } };
      render(); const n = $('#po-name'); if (n) n.focus(); return;
    }
    case 'po-ben-edit': {
      const x = c.payees[t.dataset.pid]; if (!x) return;
      state.po.edit = { key: null, pid: t.dataset.pid, title: x.name, f: Object.assign({ sub: '', other: false }, x, { from: x.from || poDefaultFrom(poPayeeBuilding(x)) }) };
      return render();
    }
    case 'po-ben-dl': {
      const a = poAcct(t.dataset.a), list = poBenPending().filter(r => r.from === a.id && r.on);
      if (!list.length) return;
      const name = `${a.name} new and changed beneficiaries - ${new Date().toISOString().slice(0, 10)}.csv`.replace(/[\\/:*?"<>|]+/g, '-');
      await saveBlob(name, new Blob([poBenCsv(list.map(r => r.x))], { type: 'text/csv' }));
      state.po.benDl = { a: a.id, pids: list.map(r => r.pid) }; return render();
    }
    case 'po-ben-loaded': {
      const d = state.po.benDl; if (!d) return; const now = new Date().toISOString();
      for (const id of d.pids) if (c.payees[id]) c.payees[id].loadedAt = now;
      state.po.benDl = null; state.po.benOff = []; render(); return poSave(`${d.pids.length} ${d.pids.length === 1 ? 'beneficiary' : 'beneficiaries'} marked as loaded on Netbank`);
    }
    case 'po-ben-dl-x': state.po.benDl = null; return render();
    case 'po-markpaid': {
      const d = state.po.dl; if (!d) return;
      const rows = poRows().filter(r => d.keys.includes(r.key) && !r.rec);
      for (const r of rows) setPaid(r.s, r.i, true);
      state.po.dl = null; render(); toast(`${rows.length} ${rows.length === 1 ? 'payout' : 'payouts'} marked paid`); return;
    }
  }
}
document.addEventListener('change', e => {
  const d = e.target.dataset || {}, c = state.po && state.po.cfg;
  if (e.target.id === 'po-file' && e.target.files.length) { poImportFiles([...e.target.files]).catch(x => toast('Could not read that file: ' + (x.message || x))); return; }
  if (!c) return;
  if (d.po != null) { poSetOn([d.po], e.target.checked); render(); poSave(); return; }
  if (d.poBen != null) { const off = new Set(state.po.benOff || []); if (e.target.checked) off.delete(d.poBen); else off.add(d.poBen); state.po.benOff = [...off]; render(); return; }
  if (d.poAll != null || d.poB != null) {
    const keys = poRows().filter(r => r.can && r.from === (d.poAll != null ? d.poAll : d.a) && (d.poB == null || r.s.building === d.poB)).map(r => r.key);
    poSetOn(keys, e.target.checked); render(); poSave(); return;
  }
  if (d.poFrom != null) { const x = c.payees[d.poFrom]; if (x) { x.from = e.target.value; render(); poSave('Moved to ' + poAcct(x.from).name); } return; }
  if (d.pof != null && state.po.edit) { state.po.edit.f[d.pof] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; state.po.edit.err = ''; return; }
  if (d.poi != null && state.po.imp) { const l = state.po.imp.lines[+d.poi], v = e.target.value; l.use = v === '__m' ? 'y' : v || 'n'; render(); return; }
  if (d.pos != null && state.po.settings) { const [i, k] = d.pos.split('.'); state.po.settings.accounts[+i][k] = e.target.value; return; }
  if (d.posb != null && state.po.settings) { state.po.settings.byBuilding[d.posb] = e.target.value; return; }
});
document.addEventListener('input', e => {
  const d = e.target.dataset || {};
  if (e.target.id === 'po-ben-q' && state.po) { state.po.benQ = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#po-ben-q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } return; }
  if (d.pof != null && state.po && state.po.edit && e.target.type !== 'checkbox') state.po.edit.f[d.pof] = e.target.value;
  if (d.pos != null && state.po && state.po.settings) { const [i, k] = d.pos.split('.'); state.po.settings.accounts[+i][k] = e.target.value; }
});

// every email row on the Final tab (one per co-owner on split statements)
function finalKeys(list) { return list.flatMap(s => { const sh = H.shares(s, H.compute(s).payout); return (sh.length ? sh.map((p, i) => ({ s, p, i })) : [{ s, p: null, i: null }]); }); }
function finalTable(fin) {
  const mo = mailOn(), shut = collapsed(), locked = isClosed(), pf = state.payF || 'all';
  const show = r => pf === 'all' || (PAID_DEALS.includes(r.s.deal) && (pf === 'paid') === !!(r.s.paidOut || {})[payKey(r.i)]);
  const blds = [...new Set(fin.filter(s => finalKeys([s]).some(show)).map(s => s.building))];
  const allKeys = finalKeys(fin).filter(r => mo && recipientsFor(r.s, r.p).length).map(r => jobKey(r.s.acc, r.i));
  const cols = (mo ? 1 : 0) + 7;
  const payCell = (s, p, i) => {
    if (!PAID_DEALS.includes(s.deal)) return `<td><span class="hint" title="${s.deal === 'Fixed rental' ? 'Paid in advance' : 'Nothing paid out'}">${s.deal === 'Fixed rental' ? 'Prepaid' : '-'}</span></td>`;
    const rec = (s.paidOut || {})[payKey(i)], amt = p ? p.amount : H.compute(s).payout, moved = rec && Math.abs(H.toNum(rec.amount) - amt) > 0.004;
    return `<td><button class="pay-tog ${rec ? 'on' : ''}" data-act="pay-tog" data-acc="${esc(s.acc)}"${i != null ? ` data-i="${i}"` : ''} aria-pressed="${!!rec}" title="${rec ? `Marked paid ${esc(whenText(rec.at))}${rec.by ? ' by ' + esc(rec.by) : ''}. Click to mark unpaid.` : 'Click when this payout has been paid'}">${rec ? 'Paid' : 'Unpaid'}</button>${rec ? `<span class="pay-when">${esc(whenText(rec.at))}</span>` : ''}${moved ? `<span class="chip warn" title="Marked paid at ${esc(H.money(rec.amount))}; the statement now says ${esc(H.money(amt))}">was ${esc(H.money(rec.amount))}</span>` : ''}</td>`;
  };
  const row = ({ s, p, i }) => {
    const c = H.compute(s), to = mo ? recipientsFor(s, p) : [], k = jobKey(s.acc, i);
    return `<tr>${mo ? `<td><input type="checkbox" data-sel="${esc(k)}" ${state.sel.has(k) ? 'checked' : ''} ${to.length ? '' : 'disabled'} aria-label="Select ${esc(p ? p.name : (s.owner || s.acc))}"></td>` : ''}<td><b>${esc(p ? p.name : (s.owner || '-'))}</b>${p ? ` <span class="chip">${H.pctText(p.pct)} share</span>` : ''}${s.reopenedAt && !p ? ' <span class="chip" title="Reopened and signed off again">corrected</span>' : ''}${!p || i === 0 ? ' ' + lvChip(lvFor(s.building, s.acc.split('+'))) : ''}</td><td>${esc(s.parts ? s.unit : H.unitLine(s))}</td><td>${esc(s.deal)}${s.deal === 'Fixed rental' ? ' <span class="chip">prepaid</span>' : ''}</td><td>${mo ? emailCell(s, i, to) : esc(p ? '' : (s.email || ''))}</td>
      <td class="r num">${H.moneySigned(p ? p.amount : c.payout)}</td>
      ${payCell(s, p, i)}
      <td class="r"><button class="btn link" data-act="pdf-acc" data-acc="${esc(s.acc)}"${p ? ` data-i="${i}"` : ''}>PDF</button>${!p || i === 0 ? (locked ? '' : `<button class="btn link" data-act="reopen" data-acc="${esc(s.acc)}">Reopen</button>`) : ''}</td></tr>`;
  };
  const t = payTally(fin);
  return `<div class="pay-f"><span class="seg" role="group" aria-label="Show">${[['all', 'All'], ['unpaid', `Unpaid (${t.nUnpaid})`], ['paid', `Paid (${t.nPaid})`]].map(([k, l]) => `<button class="${pf === k ? 'on' : ''}" data-act="pay-f" data-f="${k}" aria-pressed="${pf === k}">${l}</button>`).join('')}</span>
    ${t.changed ? `<span class="chip warn">${t.changed} marked paid ${t.changed === 1 ? 'has' : 'have'} changed since</span>` : ''}</div>
  ${blds.length ? '' : `<div class="col"><div class="empty">${pf === 'paid' ? 'Nothing marked paid yet.' : 'Everything is paid.'}</div></div>`}
  <div class="table-wrap"${blds.length ? '' : ' hidden'}><table class="t fin-t"><thead><tr>${mo ? `<th><input type="checkbox" data-sel-all="1" aria-label="Select all with an email" ${allKeys.length && allKeys.every(k => state.sel.has(k)) ? 'checked' : ''}></th>` : ''}<th>Owner</th><th>Unit</th><th>Deal</th><th>Email</th><th class="r">Payout</th><th>Paid</th><th></th></tr></thead>
    ${blds.map(b => {
      const items = fin.filter(s => s.building === b), rows = finalKeys(items), g = 'final|' + b, closed = shut.includes(g);
      const keys = rows.filter(r => mo && recipientsFor(r.s, r.p).length).map(r => jobKey(r.s.acc, r.i));
      const sent = mo ? rows.filter(r => { const j = lastJob(r.s.acc, r.i); return j && j.status === 'sent' && !j.test && !changedSince(r.s, j); }).length : 0;
      const pay = items.reduce((t, s) => t + paid(s), 0), pt = payTally(items), ck = 'paybld|' + b;
      return `<tbody class="fin-b"><tr class="bgrp">${mo ? `<td><input type="checkbox" data-sel-b="${esc(b)}" aria-label="Select all in ${esc(b)} with an email" ${keys.length ? '' : 'disabled'} ${keys.length && keys.every(k => state.sel.has(k)) ? 'checked' : ''}></td>` : ''}<td colspan="${cols - (mo ? 1 : 0)}"><button class="grp-btn" data-grp="${esc(g)}" aria-expanded="${!closed}"><span class="caret" aria-hidden="true">▾</span><span>${esc(b)}</span></button>
        <span class="bgrp-n">${items.length} ${items.length === 1 ? 'statement' : 'statements'}${mo ? ` · ${sent} of ${rows.length} emailed` : ''}${pay ? ` · to pay <span class="num">${H.money(pay)}</span>` : ''}${pt.nPaid + pt.nUnpaid ? ` · <span class="pay-yes">paid <span class="num">${H.money(pt.paid)}</span></span> · unpaid <span class="num">${H.money(pt.unpaid)}</span>` : ''}</span>
        ${pt.nUnpaid ? (state.confirm === ck ? `<span class="confirm">Mark all ${pt.nUnpaid} unpaid in ${esc(b)} as paid? <button class="btn primary" data-act="pay-bld-yes" data-b="${esc(b)}">Yes</button><button class="btn" data-act="confirm-no">Cancel</button></span>` : `<button class="btn link" data-act="pay-bld" data-b="${esc(b)}">Mark all paid</button>`) : ''}</td></tr>
        ${closed ? '' : rows.filter(show).map(row).join('')}</tbody>`;
    }).join('')}
  </table></div>`;
}
// "Close off the month": confirms and locks this month's final statements.
function closeBox(fin, waiting) {
  const m = monthMeta(state.monthId); if (!m || !fin.length) return '';
  const label = H.monthLabel(state.monthId);
  if (m.closed) return `<div class="close-box done"><div><b>${esc(label)} is closed off.</b> These ${m.closed.count} statements are the month's finals, saved ${esc(whenText(m.closed.at))}${m.closed.by ? ' by ' + esc(m.closed.by) : ''}. They can still be downloaded and emailed, but not changed.${m.closed.left ? ` ${m.closed.left} ${m.closed.left === 1 ? 'statement was' : 'statements were'} not signed off when it closed and ${m.closed.left === 1 ? 'stays' : 'stay'} in History as ${m.closed.left === 1 ? 'it was' : 'they were'}.` : ''}</div>
    ${state.confirm === 'reopen-month' ? `<span class="confirm">Reopen ${esc(label)} so statements can be changed again? <button class="btn primary" data-act="reopen-month-yes">Yes, reopen</button><button class="btn" data-act="confirm-no">Cancel</button></span>` : '<button class="btn link" data-act="reopen-month">Reopen the month</button>'}</div>`;
  if (state.confirm === 'close-month') return `<div class="close-box"><div>${waiting
      ? `<b>Not yet.</b> ${waiting} ${waiting === 1 ? 'statement is' : 'statements are'} still in To review or Current statements. Sign everything off first, then close off ${esc(label)}.`
      : `<b>Close off ${esc(label)}?</b> This saves the ${fin.length} statements below as the month's finals and locks them: no more reopening, changes or re-uploads. Downloads and emails still work.`}</div>
    <span>${waiting ? '' : '<button class="btn primary" data-act="close-yes">Yes, close off</button>'}<button class="btn" data-act="confirm-no">${waiting ? 'OK' : 'Cancel'}</button></span></div>`;
  return `<div class="close-box"><div>${waiting ? `When everything is signed off, close off ${esc(label)} to lock in the finals.` : `Everything is signed off. Close off ${esc(label)} to lock these in as the month's finals.`}</div><button class="btn ${waiting ? '' : 'primary'}" data-act="close-month">Close off the month</button></div>`;
}
async function closeMonth(force) {
  const id = state.monthId, m = monthMeta(id), fin = inStage('final'), left = inStage('draft').concat(inStage('approved'));
  if (!m || (left.length && !force)) { state.confirm = 'close-month'; render(); return false; }
  state.confirm = null; state.busy = 'Saving the finals…'; render();
  let ok = true;
  try {
    for (const [acc, t] of pending.entries()) { clearTimeout(t); const x = state.statements.get(acc); if (x) await state.store.saveStatement(id, x); } pending.clear();
    for (const x of fin) { logTo(x, 'Month closed off'); await state.store.saveStatement(id, x); }
    for (const x of left) { logTo(x, 'Month closed off before this was signed off'); await state.store.saveStatement(id, x); }
    if (state.store.saveClosed) await state.store.saveClosed(id, fin);
    m.closed = { at: new Date().toISOString(), by: whoAmI(), count: fin.length, total: H.round2(fin.reduce((t, x) => t + paid(x), 0)), left: left.length };
    m.summary = summarise(); await state.store.saveMonth(m);
    syncExpOut(id);
    if (!force) toast(`${H.monthLabel(id)} closed off. ${fin.length} finals saved.`);
  } catch (e) { delete m.closed; ok = false; toast('Could not close off the month. Check your connection and try again.'); }
  state.busy = ''; render();
  return ok;
}
/* Start the next month: the latest month is closed off as it stands (nothing deleted), then the new month opens empty, ready for its files. */
function newMonthDialog() {
  const prev = state.months[0], next = addMonths(prev.id, 1), open = !prev.closed;
  const rows = prev.id === state.monthId ? [...state.statements.values()] : null;
  const cnt = k => rows ? rows.filter(x => x.status === k).length : ((prev.summary || {})[k] || 0);
  const nd = cnt('draft'), na = cnt('approved'), nf = cnt('final'), left = nd + na;
  return `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true"><div class="panel-h"><h2>Start ${esc(H.monthLabel(next))}</h2><button class="btn link" data-act="confirm-no">Close</button></div><div class="panel-b">
    ${open ? `<p style="margin:0 0 10px">${esc(H.monthLabel(prev.id))} gets closed off first, so its tabs are cleared and nothing in it can change by accident.</p>
      <div class="note${left ? '' : ' info'}">${left ? `<b>${left} ${left === 1 ? 'statement was' : 'statements were'} not signed off</b> (${nd} in To review, ${na} in Current statements). They are not deleted and not emailed. They stay in ${esc(H.monthLabel(prev.id))}'s History exactly as they are, and you can reopen the month later if you need one.` : `All ${nf} statements are final.`}</div>
      <p class="saved" style="margin:10px 0 0">${nf} final ${nf === 1 ? 'statement is' : 'statements are'} saved as ${esc(H.monthLabel(prev.id))}'s finals. Emails and downloads still work.</p>`
      : `<p style="margin:0">${esc(H.monthLabel(prev.id))} is already closed off.</p>`}
    <p style="margin:10px 0 0">${esc(H.monthLabel(next))} opens empty. Upload its Beds24 export and expenses sheet to make the statements.</p>
    <div class="modal-act"><button class="btn" data-act="confirm-no">Cancel</button><button class="btn primary" data-act="new-month-yes">${open ? `Close ${esc(H.monthLabel(prev.id))} and start ${esc(H.monthLabel(next))}` : `Start ${esc(H.monthLabel(next))}`}</button></div></div></div></div>`;
}
async function startNextMonth() {
  const prev = state.months[0], next = addMonths(prev.id, 1);
  state.confirm = null;
  if (!prev.closed) {
    if (state.monthId !== prev.id) await openMonth(prev.id, true);
    if (!(await closeMonth(true))) return;
  }
  const meta = { id: next, label: H.monthLabel(next), createdAt: new Date().toISOString(), started: { at: new Date().toISOString(), by: whoAmI() } };
  try { await state.store.saveMonth(meta); } catch (e) { return toast('Could not start the month. Check your connection.'); }
  state.months.unshift(meta); state.months.sort((a, b) => b.id.localeCompare(a.id));
  await openMonth(next, true);
  state.tab = 'upload'; state.building = null; state.acc = null; state.level = 'building'; render();
  toast(`${H.monthLabel(next)} started. Upload its files to make the statements.`);
}
async function reopenMonth() {
  const id = state.monthId, m = monthMeta(id); if (!m || !m.closed) return;
  const was = m.closed; delete m.closed; state.confirm = null;
  try { m.reopened = { at: new Date().toISOString(), by: whoAmI(), closedAt: was.at }; await state.store.saveMonth(m); syncExpOut(id); toast(`${H.monthLabel(id)} reopened. Statements can be changed again.`); }
  catch (e) { m.closed = was; toast('Could not reopen the month. Check your connection.'); }
  render();
}

async function loadHistory() {
  const h = state.hist;
  if (h.loading) return;
  h.loading = true;
  const rows = [];
  for (const m of state.months) {
    const list = m.id === state.monthId ? [...state.statements.values()] : await state.store.getStatements(m.id);
    for (const s of list) rows.push({ id: m.id, s });
  }
  h.rows = rows; h.loading = false;
  if (state.tab === 'history') render();
}
const STATUS_WORD = { draft: ['To review', 'warn'], approved: ['Current', ''], final: ['Final', 'good'] };
function historyBrowser() {
  const h = state.hist;
  if (!h.rows) { setTimeout(loadHistory, 0); return `<div class="col"><div class="empty">Loading past statements…</div></div>`; }
  const wide = window.innerWidth > 980;
  const blds = buildingOrder().filter(b => h.rows.some(r => r.s.building === b));
  if (h.b && !blds.includes(h.b)) h.b = null;
  if (!h.b && wide) h.b = blds[0];
  const inB = h.rows.filter(r => r.s.building === h.b);
  const owners = [...new Set(inB.map(r => r.s.owner || 'Owner not on file'))].sort((a, b) => a.localeCompare(b));
  if (h.o && !owners.includes(h.o)) h.o = null;
  if (!h.o && wide) h.o = owners[0];
  const inO = inB.filter(r => (r.s.owner || 'Owner not on file') === h.o);
  const units = [...new Map(inO.map(r => [r.s.acc, r.s])).values()].sort((a, b) => String(a.unit).localeCompare(String(b.unit), undefined, { numeric: true }));
  if (h.acc && !units.some(u => u.acc === h.acc)) h.acc = null;
  if (!h.acc && wide && units.length) h.acc = units[0].acc;
  const months = inO.filter(r => r.s.acc === h.acc).sort((a, b) => b.id.localeCompare(a.id));
  const count = (list, f) => list.filter(f).length;
  return `
  <div class="browser hist" data-level="${h.level}">
    <section class="col c-building"><div class="col-title">Building</div>
      <ul class="list">${blds.map(b => `<li><button class="item" data-hb="${esc(b)}" aria-current="${b === h.b}"><span class="name">${esc(b)}</span></button></li>`).join('')}</ul>
    </section>
    <section class="col c-owner"><div class="col-title"><button class="btn link back" data-hback="building">‹ Buildings</button><span>Owner</span><span>${owners.length}</span></div>
      <ul class="list">${owners.map(o => { const accs = new Set(inB.filter(r => (r.s.owner || 'Owner not on file') === o).map(r => r.s.acc)); return `<li><button class="item" data-ho="${esc(o)}" aria-current="${o === h.o}"><span class="name">${esc(o)}</span><span class="unit">${accs.size} unit${accs.size === 1 ? '' : 's'}</span></button></li>`; }).join('')}</ul>
    </section>
    <section class="col c-unit"><div class="col-title"><button class="btn link back" data-hback="owner">‹ Owners</button><span>Unit</span><span>${units.length}</span></div>
      <ul class="list">${units.map(u => `<li><button class="item" data-hu="${esc(u.acc)}" aria-current="${u.acc === h.acc}"><span class="name">${esc(H.unitLine(u))}</span><span class="cnt">${count(inO, r => r.s.acc === u.acc)} mo</span></button></li>`).join('')}</ul>
    </section>
    <section class="col c-st"><div class="col-title"><button class="btn link back" data-hback="unit">‹ Units</button><span>${h.acc ? esc(h.o) + ' · ' + esc(H.unitLine(units.find(u => u.acc === h.acc) || {})) : 'Statements'}</span><span></span></div>
      ${months.length ? `<ul class="list">${months.map(r => { const c = H.compute(r.s); const [w, t] = STATUS_WORD[r.s.status] || ['', '']; return `<li class="hist-row">
        <div><b>${esc(H.monthLabel(r.id))}</b><div class="sub"><span class="num">${H.moneySigned(c.payout)}</span> <span class="chip ${t}">${w}</span> <span class="saved">${esc(r.s.deal)}</span></div></div>
        <div class="hist-act"><button class="btn" data-act="hist-view" data-id="${r.id}" data-acc="${esc(r.s.acc)}" aria-pressed="${!!(h.view && h.view.id === r.id && h.view.acc === r.s.acc)}">${h.view && h.view.id === r.id && h.view.acc === r.s.acc ? 'Hide' : 'View'}</button><button class="btn link" data-act="hist-pdf" data-id="${r.id}" data-acc="${esc(r.s.acc)}">PDF</button></div></li>`; }).join('')}</ul>`
        : `<div class="empty">Pick a unit to see its statements month by month.</div>`}
      ${(() => { const v = h.view && months.find(r => r.id === h.view.id && r.s.acc === h.view.acc); return v ? `<div class="paper-wrap">${paper(v.s, H.compute(v.s), false, v.id)}</div>` : ''; })()}
    </section>
  </div>`;
}

function historyView() {
  if (!state.months.length) return `<h1>History</h1><div class="col"><div class="empty">Past months appear here once you create your first month on the Upload tab.</div></div>`;
  return `
  <h1>History</h1>
  <p class="lead">Find any past statement by building, owner and unit.</p>
  ${historyBrowser()}
  <h2 style="margin:26px 0 10px">All months</h2>
  <div class="table-wrap"><table class="t"><thead><tr><th>Month</th><th class="r">To review</th><th class="r">Current</th><th class="r">Final</th><th class="r">Total payout</th><th>Files</th><th></th></tr></thead><tbody>
  ${state.months.map(m => { const x = m.id === state.monthId ? summarise() : (m.summary || {}); return `<tr>
    <td><b>${esc(H.monthLabel(m.id))}</b>${m.id === state.monthId ? ' <span class="chip good">open</span>' : ''}</td>
    <td class="r num">${x.draft ?? '-'}</td><td class="r num">${x.approved ?? '-'}</td><td class="r num">${x.final ?? '-'}</td>
    <td class="r num">${x.total != null ? H.money(x.total) : '-'}</td>
    <td class="saved">${esc([m.revenueFile, m.expensesFile].filter(Boolean).join(', '))}</td>
    <td class="r" style="white-space:nowrap">${state.confirm === 'del-' + m.id
      ? `<span class="confirm">Delete ${esc(H.monthLabel(m.id))} for good? <button class="btn danger" data-act="del-yes" data-id="${m.id}">Delete</button><button class="btn" data-act="confirm-no">Keep</button></span>`
      : `<button class="btn" data-act="open-month" data-id="${m.id}">Open</button> <button class="btn link" data-act="zip-month" data-id="${m.id}">Download final</button> <button class="btn link danger" data-act="del" data-id="${m.id}">Delete</button>`}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}

/* ------------------------------------------------------------------ owners
   The Owners tab edits who each unit belongs to and on what terms. Unit terms live in
   state.overrides (per account, with an optional start month); owner details live in
   state.ownersSaved. Statements for the open month are rebuilt to match. */
function ctx() { return { overrides: state.overrides, owners: H.ownerBook(state.ownersSaved) }; }
function thisMonthId() { const d = new Date(); return H.monthId(d.getFullYear(), d.getMonth() + 1); }
function ownMonth() { return state.monthId || thisMonthId(); }
function addMonths(id, n) { const [y, m] = id.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return H.monthId(d.getFullYear(), d.getMonth() + 1); }
function monthSelect(attr, sel) {
  const base = ownMonth(), opts = [];
  for (let i = -3; i <= 12; i++) opts.push(addMonths(base, i));
  return `<select class="ed wide" ${attr}>${opts.map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${esc(H.monthLabel(m))}</option>`).join('')}</select>`;
}
function unitName(r) { return r.unit ? (/^\d/.test(r.unit) ? 'Unit ' + r.unit : r.unit) : 'All units'; }

/** Every unit in the register with who holds it now and any change waiting to start. */
function unitIndex() {
  const M = ownMonth(), c = ctx(), out = [];
  for (const r of H.byAcc.values()) {
    const now = H.resolveUnit(r, M, c);
    const ov = state.overrides[r.acc];
    const next = ov && ov.from && ov.from > M ? H.resolveUnit(r, ov.from, c) : null;
    out.push({ r, now, next, from: next ? ov.from : (ov && ov.from) || null });
  }
  return out;
}
function ownerSummary(units) {
  const blds = [...new Set(units.map(u => u.r.property))];
  const n = units.length;
  if (!n) return 'No units';
  return blds.length > 1 ? `${blds.length} buildings · ${n} units` : `${n === 1 && !units[0].r.unit ? 'Whole building' : n + (n === 1 ? ' unit' : ' units')} · ${blds[0]}`;
}
function unitsOf(idx, id) {
  return idx.filter(u => (u.now.active && u.now.ownerId === id) || (u.next && u.next.active && u.next.ownerId === id));
}

async function saveOwnerData(from) {
  await state.store.saveOwners(state.ownersSaved);
  await state.store.saveOverrides(state.overrides);
  if (state.monthId && (!from || from <= state.monthId)) return reconcile(state.monthId);
  return null;
}
function logOwner(id, text) {
  const o = state.ownersSaved[id] = Object.assign({}, H.ownerBook(state.ownersSaved)[id] || { id }, state.ownersSaved[id] || {});
  o.log = [{ at: new Date().toISOString(), text }].concat(o.log || []).slice(0, 40);
}

/** Offboard: no statements for any of the owner's units from `from`, owner kept (archived) with the reason. */
function offboardOwner(id, reason, from, by) {
  const book = H.ownerBook(state.ownersSaved), x = book[id]; if (!x) return 0;
  const names = [];
  for (const r of H.byAcc.values()) {
    const t = H.resolveUnit(r, from, ctx());
    if (t.active && t.ownerId === id) { H.setTerms(state.overrides, r.acc, { active: false }, from); names.push(r.property + ' ' + unitName(r)); }
  }
  const at = new Date().toISOString();
  state.ownersSaved[id] = Object.assign({}, x, state.ownersSaved[id] || {}, { archived: true, offboard: { reason, from, at, by } });
  logOwner(id, `${H.monthLabel(from)} · offboarded${names.length ? ` (${names.length} ${names.length === 1 ? 'unit' : 'units'})` : ''} by ${by}: ${reason}`);
  return names.length;
}
const offNote = x => x.offboard ? `Offboarded ${new Date(x.offboard.at).toLocaleDateString('en-ZA')} by ${x.offboard.by}, no statements from ${H.monthLabel(x.offboard.from)}. Reason: ${x.offboard.reason}` : 'Archived';

function ownersView() {
  const o = state.own, book = H.ownerBook(state.ownersSaved), idx = unitIndex();
  const q = H.norm(o.q);
  const nOff = Object.values(book).filter(x => x.archived).length;
  const list = Object.values(book).filter(x => o.showOff ? x.archived : (!x.archived || x.id === o.sel))
    .map(x => ({ x, units: unitsOf(idx, x.id) }))
    .filter(({ x, units }) => !q || H.norm(x.name).includes(q) || units.some(u => H.norm(u.r.property + ' ' + u.r.unit).includes(q)))
    .sort((a, b) => a.x.name.localeCompare(b.x.name));
  const free = idx.filter(u => u.now.active && !u.now.ownerId);
  if (o.sel && !book[o.sel]) o.sel = null;
  if (!o.sel && list.length && window.innerWidth > 980) o.sel = list[0].x.id;
  const cur = o.sel ? book[o.sel] : null;
  return `
  <div class="stage-head"><div><h1>Manage owners</h1><p class="lead" style="margin:0">Who each statement is made out to, and on what deal. Changes start from the month you pick; statements already approved or signed off keep what they had.</p></div></div>
  ${lvNote('owners')}
  <div class="own" data-level="${o.sel && o.level === 'detail' ? 'detail' : 'list'}">
    <section class="col own-list">
      <div class="search"><input class="ed" id="own-q" placeholder="Search owners or units" value="${esc(o.q)}" autocomplete="off"><button class="btn primary" data-act="own-new">+ Onboard owner</button></div>
      ${nOff ? `<div class="own-off"><button class="btn link" data-act="own-showoff">${o.showOff ? '‹ Current owners' : `Offboarded owners (${nOff})`}</button></div>` : ''}
      <ul class="list">${list.map(({ x, units }) => `<li><button class="item" data-own="${esc(x.id)}" aria-current="${x.id === o.sel}"><span class="name">${esc(x.name)}</span>${x.archived ? '<span class="chip">offboarded</span>' : ''}<span class="sub">${x.archived && x.offboard ? esc(H.monthLabel(x.offboard.from) + ' · ' + x.offboard.reason) : esc(ownerSummary(units))}${H.parseSplit(x.split).length ? ` · ${H.parseSplit(x.split).length} co-owners` : ''}</span></button></li>`).join('')}
      ${free.length ? `<li class="grp-note">${free.length} managed ${free.length === 1 ? 'unit has' : 'units have'} no owner: ${free.map(u => esc(u.r.property + ' ' + unitName(u.r))).join(', ')}</li>` : ''}</ul>
    </section>
    <section class="own-detail">${cur ? ownerPanel(cur, unitsOf(idx, cur.id)) : `<div class="panel"><div class="empty">Pick an owner, or add a new one.</div></div>`}</section>
  </div>
  ${o.modal ? ownerModal(idx, book) : ''}`;
}

/* a different company per building (e.g. one entity per development), printed on that building's statements */
function entityFields(f, units) {
  const blds = [...new Set(units.map(u => u.r.property))];
  const reg = b => (units.find(u => u.r.property === b && u.r.entity) || { r: {} }).r.entity;
  if (blds.length < 2 && !blds.some(reg) && !Object.keys(f.entities).length) return '';
  const val = (b, k) => { const e = f.entities[b]; return e && e.company ? (e[k] || '') : ((reg(b) || {})[k] || ''); };
  const inp = (b, k, label, ph) => `<div class="fld"><label>${label}</label><input class="ed" data-of="ent:${esc(b)}:${k}" value="${esc(val(b, k))}" placeholder="${esc(ph)}" autocomplete="off" aria-label="${esc(label + ' for ' + b)}"></div>`;
  return `<div class="subh">Company per building</div>
    <p class="saved" style="margin:0 0 8px">Fill these in when a building is owned by its own company. They print on that building's statements instead of the company above. Leave a building empty to use the company above.</p>
    ${blds.map(b => `<div class="ent-b"><b>${esc(b)}</b><div class="form">${inp(b, 'company', 'Company name', 'e.g. Blok Urban Living 17 (Pty) Ltd')}${inp(b, 'regNo', 'Registration no.', '2023/229633/07')}${inp(b, 'vatNo', 'VAT no.', '4440318097')}</div></div>`).join('')}`;
}
function ownerPanel(x, units) {
  const o = state.own, f = o.form && o.form.id === x.id ? o.form : (o.form = { id: x.id, name: x.name, company: x.company || '', regNo: x.regNo || '', vatNo: x.vatNo || '', entities: JSON.parse(JSON.stringify(x.entities || {})), email: x.email || '', phone: x.phone || '', bank: x.bank || '', notes: x.notes || '', split: x.split || '', splitEmails: Object.assign({}, x.splitEmails || {}), edits: {}, from: ownMonth(), dirty: false });
  const M = ownMonth();
  const fld = (k, label, help, ph) => `<div class="fld"><label for="of-${k}">${label}</label><input class="ed" id="of-${k}" data-of="${k}" value="${esc(f[k])}" placeholder="${esc(ph || '')}" autocomplete="off">${help ? `<span class="help">${help}</span>` : ''}</div>`;
  const split = H.parseSplit(f.split), splitSum = split.reduce((t, p) => t + p.pct, 0);
  const rows = units.sort((a, b) => a.r.property.localeCompare(b.r.property) || String(a.r.unit).localeCompare(String(b.r.unit), undefined, { numeric: true })).map(u => {
    const acc = u.r.acc, e = f.edits[acc] || {};
    const leaving = u.next && u.now.ownerId === x.id && (u.next.ownerId !== x.id || !u.next.active);
    const joining = u.next && u.now.ownerId !== x.id;
    const t = joining ? u.next : u.now;
    const deal = e.deal ?? t.deal, fixedDeal = H.isFixed(deal);
    const [y, m] = (joining ? u.from : M).split('-').map(Number);
    const fixed = e.fixed ?? (t.fixed != null ? t.fixed : H.fixedFor(u.r, m, null));
    const mg = e.mgmtPct ?? t.mgmtPct, co = e.chargeCo ?? t.chargeCo, rate = e.coRate ?? t.coRate;
    const sea = fixedDeal ? seasonDraft(u.r, t, e) : null;
    const nb = book => book;
    const status = joining ? `<span class="pill">Joins ${esc(H.monthLabel(u.from))}</span>`
      : leaving ? `<span class="chip warn">${u.next.active ? 'Moves to ' + esc(u.next.name || 'no owner') : 'Stops'} from ${esc(H.monthLabel(u.from))}</span>`
      : `<span class="saved">${u.from ? 'Since ' + esc(H.monthLabel(u.from)) : 'From the register'}</span>`;
    return `<tr>
      <td>${esc(u.r.property)}</td><td><b>${esc(unitName(u.r))}</b></td>
      <td><select class="ed" data-ou="${esc(acc)}" data-k="deal" aria-label="Deal for ${esc(unitName(u.r))}">${H.DEALS.map(d => `<option ${d === deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>${!t.confirmed && !e.deal ? '<span class="chip warn" style="margin-left:6px">to confirm</span>' : ''}</td>
      <td class="r" style="white-space:nowrap">${fixedDeal ? `${sea.on ? `<span class="saved">Seasonal</span>` : `R <input class="ed money" data-ou="${esc(acc)}" data-k="fixed" value="${esc(H.toNum(fixed) || 0)}" inputmode="decimal" aria-label="Fixed amount">`}<div><label class="tick"><input type="checkbox" data-ou="${esc(acc)}" data-k="seasonOn" ${sea.on ? 'checked' : ''}> Peak and off-peak</label></div>` : `<input class="ed small" data-ou="${esc(acc)}" data-k="mgmtPct" value="${esc(+(H.toNum(mg) * 100).toFixed(4))}" inputmode="decimal" aria-label="Management fee"> %`}</td>
      <td style="white-space:nowrap">${fixedDeal ? '<span class="saved">n/a for fixed</span>' : `<label class="tick"><input type="checkbox" data-ou="${esc(acc)}" data-k="chargeCo" ${co ? 'checked' : ''} aria-label="Charge changeover"> R <input class="ed small" data-ou="${esc(acc)}" data-k="coRate" value="${esc(H.toNum(rate))}" inputmode="decimal" aria-label="Changeover per arrival"></label>`}</td>
      <td>${status}${(n => n.length ? '<br>' + lvChip(n) : '')(lvFor(u.r.property, [acc]))}</td>
      <td class="r" style="white-space:nowrap">${u.next ? `<button class="btn link" data-act="own-undo" data-acc="${esc(acc)}">Cancel change</button>` : `<button class="btn link" data-act="own-move" data-acc="${esc(acc)}">Change owner</button><button class="btn link danger" data-act="own-remove" data-acc="${esc(acc)}">Remove</button>`}</td></tr>${sea && sea.on ? seasonRow(acc, sea) : ''}`;
  }).join('');
  const log = (x.log || []).slice(0, 8);
  return `<div class="panel">
    <div class="panel-h"><div><button class="btn link back" data-act="own-back">‹ Owners</button><h2>${esc(x.name)}</h2><div class="saved">${units.length ? esc(ownerSummary(units)) : 'No units yet'}</div></div>
      <div class="own-act">${x.archived ? `<button class="btn" data-act="own-unarchive">Restore owner</button>` : `<button class="btn danger" data-act="own-off">Offboard owner</button>`}
        <span class="from-pick"><label for="of-from">Changes start</label>${monthSelect('id="of-from" data-of="from"', f.from)}</span>
        <button class="btn primary" data-act="own-save" ${f.dirty ? '' : 'disabled'}>Save changes</button></div></div>
    <div class="panel-b">
      ${x.archived ? `<div class="note warn">${esc(offNote(x))}</div>` : ''}
      <div class="subh">Owner details, as printed on the statement</div>
      <div class="form">
        ${fld('name', 'Name on statement', 'Shown under "Prepared for"')}
        ${fld('company', 'Company name on the invoice (optional)', '', 'e.g. Blok Urban Living 17 (Pty) Ltd')}
        ${fld('regNo', 'Company registration no. (optional)', '', 'e.g. 2023/229633/07')}
        ${fld('vatNo', 'VAT no. (optional)', 'Printed on the statement under the company name', 'e.g. 4440318097')}
        ${fld('email', 'Email', 'Final statements are emailed here. Separate several addresses with a comma.', 'owner@example.com')}
        ${fld('phone', 'Phone (optional)')}
        ${fld('bank', 'Bank and account (for payouts, never printed)')}
        ${fld('notes', 'Notes (internal, never printed)')}
        <div class="fld" style="grid-column:1/-1"><label for="of-split">Co-owners and shares (leave empty for one owner)</label><input class="ed" id="of-split" data-of="split" value="${esc(f.split)}" placeholder="e.g. Emanuel 25%; Martin 50%; Byron 25%" autocomplete="off">
          <span class="help">${split.length ? `Each co-owner gets their own statement and payout: ${split.map(p => esc(p.name) + ' ' + H.pctText(p.pct)).join(', ')}${Math.abs(splitSum - 1) > 1e-6 ? ` <b class="warn-t">Shares add up to ${H.pctText(splitSum)}, not 100%.</b>` : ''}` : 'One statement and payout for this owner. Several units in one building on the same deal go on one statement.'}</span></div>
        ${split.map(p => `<div class="fld"><label for="of-se-${esc(H.ownerSlug(p.name))}">Email for ${esc(p.name)}</label><input class="ed" id="of-se-${esc(H.ownerSlug(p.name))}" data-of="se:${esc(p.name)}" value="${esc(f.splitEmails[p.name] || '')}" placeholder="${esc(p.name.toLowerCase())}@example.com" autocomplete="off"><span class="help">${esc(p.name)}'s own statement is emailed here.</span></div>`).join('')}
      </div>
      ${entityFields(f, units)}
      <div class="subh">Buildings and units <button class="btn" data-act="own-add">+ Add building or units</button></div>
      ${rows ? `<div class="table-wrap"><table class="t asg"><thead><tr><th>Building</th><th>Unit</th><th>Deal</th><th class="r">Fee / amount</th><th>Changeover</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="empty" style="padding:18px">No units yet. Add a building or units to start making statements for ${esc(x.name)}.</div>`}
      ${log.length ? `<div class="subh">Ownership history</div><div class="saved">${log.map(l => esc(l.text)).join(' · ')}</div>` : ''}
    </div></div>`;
}

/* peak and off-peak fixed amounts: what the editor shows, from unsaved edits, then saved terms, then the register's month schedule */
function seasonHint(s) {
  const m = +String(state.monthId || '').slice(5); if (!m) return '';
  const ss = s.acc.split('+').map(a => H.byAcc.get(a)).filter(Boolean).map(r => H.resolveUnit(r, state.monthId, ctx()).season).filter(Boolean);
  if (!ss.length) return '';
  const pk = ss[0].months.includes(m);
  return `<div class="sea-hint">${pk ? 'Peak' : 'Off-peak'} amount for ${esc(H.MONTHS[m - 1])} (peak ${esc(H.seasonText(ss[0]))}: ${H.money(ss[0].peak)}, off-peak ${H.money(ss[0].off)}). Set in Manage owners.</div>`;
}
function seasonDraft(r, t, e) {
  const sch = H.REG.schedule[r.acc], hi = sch ? Math.max(...sch) : null, lo = sch ? Math.min(...sch) : null;
  const base = t.season || (sch && hi !== lo ? { peak: hi, off: lo, months: sch.map((v, i) => v === hi ? i + 1 : 0).filter(Boolean) } : null);
  const on = e.seasonOn != null ? !!e.seasonOn : !!t.season;
  const flat = H.toNum(t.fixed != null ? t.fixed : H.fixedFor(r, 1, null));
  return { on, fromRegister: !t.season && !!base, peak: e.peak ?? (base ? base.peak : flat), off: e.off ?? (base ? base.off : flat), months: e.months || (base && base.months) || H.PEAK };
}
function seasonRow(acc, sea) {
  return `<tr class="sea-row"><td></td><td colspan="6"><div class="sea">
    <label>Peak R <input class="ed money" data-ou="${esc(acc)}" data-k="peak" value="${esc(H.toNum(sea.peak))}" inputmode="decimal" aria-label="Peak fixed amount"></label>
    <label>Off-peak R <input class="ed money" data-ou="${esc(acc)}" data-k="off" value="${esc(H.toNum(sea.off))}" inputmode="decimal" aria-label="Off-peak fixed amount"></label>
    <span class="sea-m"><span class="saved">Peak months</span>${[10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<label class="sea-c ${sea.months.includes(n) ? 'on' : ''}"><input type="checkbox" data-ou="${esc(acc)}" data-k="sm:${n}" ${sea.months.includes(n) ? 'checked' : ''}>${H.MONTHS[n - 1].slice(0, 3)}</label>`).join('')}</span>
    <span class="saved">${sea.months.length ? `Peak ${esc(H.seasonText({ months: sea.months }))}, off-peak the rest of the year.` : 'No peak months ticked: off-peak all year.'}${sea.fromRegister ? ' Filled in from the register; save to use it.' : ''}</span></div></td></tr>`;
}
function ownerModal(idx, book) {
  const o = state.own, m = o.modal;
  const head = (title) => `<div class="panel-h"><h2>${esc(title)}</h2><button class="btn link" data-act="own-close">Close</button></div>`;
  const owners = Object.values(book).filter(x => !x.archived).sort((a, b) => a.name.localeCompare(b.name));
  let bodyHtml = '';
  if (m.kind === 'new') {
    bodyHtml = `${head('New owner')}<div class="panel-b">
      <div class="fld"><label for="om-name">Name on statement</label><input class="ed" id="om-name" data-om="name" value="${esc(m.name || '')}" autocomplete="off"></div>
      <div class="fld"><label for="om-email">Email (optional)</label><input class="ed" id="om-email" data-om="email" value="${esc(m.email || '')}" autocomplete="off"></div>
      ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
      <div class="modal-act"><button class="btn" data-act="own-close">Cancel</button><button class="btn primary" data-act="own-new-yes">Create owner</button></div></div>`;
  } else if (m.kind === 'add') {
    const blds = [...new Set(idx.map(u => u.r.property))];
    const b = m.building || blds[0];
    const inB = idx.filter(u => u.r.property === b).sort((x, y) => String(x.r.unit).localeCompare(String(y.r.unit), undefined, { numeric: true }));
    const sel = m.units || [];
    const taken = inB.filter(u => sel.includes(u.r.acc) && u.now.active && u.now.ownerId && u.now.ownerId !== o.sel);
    const fixedDeal = H.isFixed(m.deal);
    bodyHtml = `${head('Add to ' + (book[o.sel] || {}).name)}<div class="panel-b">
      <div class="fld"><label for="om-b">Building</label><select class="ed wide" id="om-b" data-om="building">${blds.map(x => `<option ${x === b ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div class="subh">Units <button class="btn link" data-act="own-all">${inB.every(u => sel.includes(u.r.acc)) ? 'Clear' : 'Select the whole building'}</button></div>
      <div class="units">${inB.map(u => { const on = sel.includes(u.r.acc); const who = !u.now.active ? 'Not managed' : u.now.ownerId === o.sel ? 'This owner' : (u.now.name || 'No owner yet');
        return `<label class="unit-opt ${on ? 'on' : ''}"><input type="checkbox" data-om-unit="${esc(u.r.acc)}" ${on ? 'checked' : ''} ${u.now.active && u.now.ownerId === o.sel ? 'disabled' : ''}><span>${esc(unitName(u.r))}<small>${esc(who)}</small></span></label>`; }).join('')}</div>
      ${sel.length ? `<div class="note info">${sel.length} ${sel.length === 1 ? 'unit' : 'units'} selected.${taken.length ? ' ' + taken.map(u => `${esc(unitName(u.r))} belongs to ${esc(u.now.name)}`).join('; ') + '; ' + (taken.length === 1 ? 'it moves' : 'they move') + ' to this owner from the month below.' : ''}</div>` : ''}
      <div class="form">
        <div class="fld"><label for="om-deal">Deal</label><select class="ed wide" id="om-deal" data-om="deal">${H.DEALS.map(d => `<option ${d === m.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
        ${fixedDeal ? `<div class="fld"><label for="om-fixed">Fixed amount per unit (R)</label><input class="ed" id="om-fixed" data-om="fixed" value="${esc(m.fixed || '')}" inputmode="decimal" placeholder="Leave empty to use the register"></div>`
          : `<div class="fld"><label for="om-pct">Management fee %</label><input class="ed" id="om-pct" data-om="pct" value="${esc(m.pct)}" inputmode="decimal"></div>`}
        <div class="fld"><label for="om-from">Starts from</label>${monthSelect('id="om-from" data-om="from"', m.from)}</div>
        ${fixedDeal ? '' : `<div class="fld"><label>Changeover fee</label><label class="tick"><input type="checkbox" data-om="chargeCo" ${m.chargeCo ? 'checked' : ''}> Charge R <input class="ed small" data-om="coRate" value="${esc(m.coRate)}" inputmode="decimal" aria-label="Changeover per arrival"> per arrival</label></div>`}
      </div>
      <div class="modal-act"><button class="btn" data-act="own-close">Cancel</button><button class="btn primary" data-act="own-add-yes" ${sel.length ? '' : 'disabled'}>Add ${sel.length || ''} ${sel.length === 1 ? 'unit' : 'units'}</button></div></div>`;
  } else if (m.kind === 'move') {
    const u = idx.find(x => x.r.acc === m.acc);
    bodyHtml = `${head(`Change owner of ${u.r.property} ${unitName(u.r)}`)}<div class="panel-b">
      <div><div class="subh">Current owner</div><b>${esc(u.now.name || 'No owner')}</b></div>
      <div class="fld"><label for="om-to">New owner</label><select class="ed wide" id="om-to" data-om="to"><option value="">Choose an owner…</option><option value="__new" ${m.to === '__new' ? 'selected' : ''}>+ A new owner</option>${owners.filter(x => x.id !== u.now.ownerId).map(x => `<option value="${esc(x.id)}" ${x.id === m.to ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      ${m.to === '__new' ? `<div class="fld"><label for="om-newname">New owner's name</label><input class="ed" id="om-newname" data-om="newName" value="${esc(m.newName || '')}" autocomplete="off"></div>` : ''}
      <div class="form">
        <div class="fld"><label for="om-from">New owner from</label>${monthSelect('id="om-from" data-om="from"', m.from)}<span class="help">${esc(H.monthLabel(addMonths(m.from, -1)))} and earlier stay with ${esc(u.now.name || 'the current owner')}</span></div>
        <div class="fld"><label for="om-deal">Deal for the new owner</label><select class="ed wide" id="om-deal" data-om="deal"><option value="">Keep the same deal (${esc(u.now.deal)})</option>${H.DEALS.map(d => `<option ${d === m.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      </div>
      <div class="note info">If ${esc(H.monthLabel(m.from))}'s statement is still in review, it changes to the new owner straight away. Approved statements keep the old owner.</div>
      ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
      <div class="modal-act"><button class="btn" data-act="own-close">Cancel</button><button class="btn primary" data-act="own-move-yes">Change owner</button></div></div>`;
  } else if (m.kind === 'offboard') {
    const x = book[o.sel], held = idx.filter(u => { const t = H.resolveUnit(u.r, m.from, ctx()); return t.active && t.ownerId === o.sel; });
    bodyHtml = `${head('Offboard ' + x.name)}<div class="panel-b">
      <p style="margin:0">Stops statements for all of ${esc(x.name)}'s units. Their history, past statements and payouts stay on file, and you can restore them later.</p>
      <div class="fld"><label for="om-reason">Reason for offboarding</label><textarea class="ed" id="om-reason" data-om="reason" rows="3" placeholder="e.g. Sold the unit to …, moved to another agent, contract ended">${esc(m.reason || '')}</textarea></div>
      <div class="fld"><label for="om-from">No statements from</label>${monthSelect('id="om-from" data-om="from"', m.from)}<span class="help">${esc(H.monthLabel(addMonths(m.from, -1)))} is their last statement.</span></div>
      <div class="note info">${held.length ? `${held.length} ${held.length === 1 ? 'unit stops' : 'units stop'}: ${held.map(u => esc(u.r.property + ' ' + unitName(u.r))).join(', ')}. To hand a unit to a new owner instead, use Change owner first.` : 'They hold no units from that month.'}</div>
      ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
      <div class="modal-act"><button class="btn" data-act="own-close">Cancel</button><button class="btn danger" data-act="own-off-yes">Offboard</button></div></div>`;
  } else if (m.kind === 'remove') {
    const u = idx.find(x => x.r.acc === m.acc);
    bodyHtml = `${head(`Remove ${u.r.property} ${unitName(u.r)}`)}<div class="panel-b">
      <p style="margin:0">Stop making statements for this unit. Use Change owner instead if someone else now owns it.</p>
      <div class="fld"><label for="om-from">Last statement is for the month before</label>${monthSelect('id="om-from" data-om="from"', m.from)}</div>
      <div class="modal-act"><button class="btn" data-act="own-close">Cancel</button><button class="btn danger" data-act="own-remove-yes">Remove from ${esc(H.monthLabel(m.from))}</button></div></div>`;
  }
  return `<div class="overlay" data-act-overlay="1"><div class="dialog" role="dialog" aria-modal="true">${bodyHtml}</div></div>`;
}

/* rebuild the open month's statements so they match owners and terms */
function sourceFromStatements(list) {
  const rev = { byAccount: {}, unmatched: [] }, exp = [];
  for (const s of list || state.statements.values()) {
    const parts = s.parts || [{ acc: s.acc, unit: s.unit, rev: s.rev }];
    for (const p of parts) rev.byAccount[p.acc] = { total: H.toNum(p.rev), lines: (s.revLines || []).filter(l => !s.parts || l.acc === p.acc) };
    for (const p of parts) {
      const pre = s.parts ? H.partName(p.unit) + ' · ' : '';
      const items = (s.expenses || []).filter(e => !pre || String(e.label).startsWith(pre)).map(e => ({ label: String(e.label).slice(pre.length), amount: e.amount }));
      exp.push({ acc: p.acc, label: p.acc, items, total: s.parts ? null : (s.sheet ? s.sheet.total : null), owner: s.sheet ? s.sheet.owner : '', note: '', otherIncome: s.parts ? null : s.otherIncome });
    }
  }
  return { rev, exp };
}
const FIG_SKIP = new Set(['createdAt', 'updatedAt', 'history']);
function canon(v) { return Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).filter(k => !FIG_SKIP.has(k) && v[k] !== undefined).sort().reduce((o, k) => (o[k] = canon(v[k]), o), {}) : v; }
function sameFigures(a, b) { return JSON.stringify(canon(a)) === JSON.stringify(canon(b)); }
async function reconcile(id, fresh) {
  if (isClosed(id)) return { made: 0, updated: 0, kept: 0, dropped: 0 }; // a closed month keeps what it had
  if (!fresh && !state.statements.size && (monthMeta(id) || {}).started) return { made: 0, updated: 0, kept: 0, dropped: 0 }; // started, files not in yet
  // fresh = {rev, exp} from an upload (either may be null); otherwise use what the month was made from
  let src = state.source && state.source.id === id ? state.source : null;
  if (!src) { try { src = await state.store.getSource(id); } catch (e) { src = null; } }
  const prevExp = src && !src.derived ? src.exp || null : null; // the sheet the drafts were last made from
  if (fresh) {
    src = Object.assign({ id }, src || {}, fresh.rev ? { rev: fresh.rev } : {}, fresh.exp ? { exp: fresh.exp } : {});
    try { await state.store.saveSource(id, src); } catch (e) { /* too big or offline: statements still hold the figures */ }
  }
  if (!src || (!src.rev && !src.exp)) src = Object.assign({ id, derived: true }, sourceFromStatements());
  if (src.rev && H.splitReserve(src.rev) && !src.derived) { try { await state.store.saveSource(id, src); } catch (e) { /* statements hold the figures */ } }
  state.source = src;
  const c = ctx(), now = new Date().toISOString();
  const unsaved = [...pending.keys()];
  for (const acc of unsaved) clearTimeout(pending.get(acc));
  pending.clear();
  const groups = H.statementGroups(c, id);
  const old = [...state.statements.values()];
  const keep = old.filter(s => s.status !== 'draft' || s.edited);
  const held = new Set(keep.flatMap(s => s.acc.split('+')));
  const wanted = new Set(groups.map(H.groupKey));
  const writes = [], drops = [];
  let made = 0, updated = 0, kept = 0;
  const typedExp = []; // edited drafts whose hand-typed expenses were kept over the sheet
  for (const rows of groups) {
    const key = H.groupKey(rows);
    const cur = state.statements.get(key);
    if (cur && (cur.status !== 'draft' || cur.edited)) {
      if (cur.status === 'draft') {
        const f = H.newStatement(rows, id, null, null, c); Object.assign(cur, { owner: f.owner, ownerId: f.ownerId, email: f.email, company: f.company, regNo: f.regNo, vatNo: f.vatNo, split: f.split });
        if (src.rev && src.rev.live && fresh && fresh.rev && takeLiveRev(cur, H.newStatement(rows, id, src.rev, null, c))) { logTo(cur, 'Revenue updated from Beds24'); updated++; }
        if (fresh && fresh.exp) {
          const f = H.newStatement(rows, id, null, fresh.exp, c);
          if (takeSheetExp(cur, f, prevExp ? H.newStatement(rows, id, null, prevExp, c) : null)) { logTo(cur, 'Expenses updated from the sheet'); updated++; }
          else if (f.expenses.length && JSON.stringify(f.expenses) !== JSON.stringify(cur.expenses)) typedExp.push(cur.owner || key);
        }
        writes.push(cur);
      }
      else if (cur.status === 'approved') { // invoice details only, never the figures
        const f = H.newStatement(rows, id, null, null, c);
        if (f.company !== (cur.company || '') || f.regNo !== (cur.regNo || '') || f.vatNo !== (cur.vatNo || '')) { Object.assign(cur, { company: f.company, regNo: f.regNo, vatNo: f.vatNo }); writes.push(cur); }
      }
      kept++; continue;
    }
    if (!cur && rows.some(r => held.has(r.acc))) { kept++; continue; }
    const s = H.newStatement(rows, id, src.rev, src.exp, c);
    s.createdAt = cur ? cur.createdAt : now; s.updatedAt = now;
    s.history = cur ? (cur.history || []) : [{ at: now, what: src.rev && src.rev.live ? 'Created from Beds24' : 'Created from upload', by: whoAmI() }];
    if (cur && !fresh) s.history = s.history.concat({ at: now, what: 'Updated from Manage owners', by: whoAmI() }).slice(-60);
    if (!cur && !src.rev && !src.exp) continue;
    if (cur && sameFigures(cur, s)) { kept++; continue; } // nothing changed: no save needed
    state.statements.set(key, s); writes.push(s); cur ? updated++ : made++;
  }
  for (const s of old) if (!wanted.has(s.acc) && s.status === 'draft' && !s.edited) { state.statements.delete(s.acc); drops.push(s.acc); }
  for (const acc of unsaved) { const s = state.statements.get(acc); if (s && !writes.includes(s)) writes.push(s); }
  for (let i = 0; i < writes.length; i += 6) await Promise.all(writes.slice(i, i + 6).map(s => state.store.saveStatement(id, s)));
  for (const acc of drops) await state.store.deleteStatement(id, acc);
  const meta = monthMeta(id);
  syncExpOutSoon();
  if (meta) { const lo = computeLeftOut(id, src.derived ? null : src); if (lo) meta.leftOut = lo; meta.summary = summarise(); meta.updatedAt = now; await state.store.saveMonth(meta); }
  return { made, updated, kept, dropped: drops.length, typedExp };
}

function ownFormField(k, v) { const f = state.own.form; if (!f) return; if (k.startsWith('se:')) f.splitEmails[k.slice(3)] = v.trim();
  else if (k.startsWith('ent:')) { const i = k.lastIndexOf(':'), b = k.slice(4, i), panel = document.querySelectorAll(`[data-of^="ent:${CSS.escape(b)}:"]`); f.entities[b] = Object.fromEntries([...panel].map(el => [el.dataset.of.slice(el.dataset.of.lastIndexOf(':') + 1), el.value.trim()])); }
  else f[k] = v; f.dirty = true; const b = $('[data-act="own-save"]'); if (b) b.disabled = false; }
async function ownersAction(act, t) {
  const o = state.own, book = H.ownerBook(state.ownersSaved), M = ownMonth();
  switch (act) {
    case 'own-back': o.level = 'list'; return render();
    case 'own-close': o.modal = null; return render();
    case 'own-new': o.modal = { kind: 'new' }; render(); const n = $('#om-name'); if (n) n.focus(); return;
    case 'own-new-yes': {
      const name = String(o.modal.name || '').trim();
      if (!name) { o.modal.err = 'Type the owner\'s name.'; return render(); }
      let id = H.ownerSlug(name), i = 2; while (book[id]) id = H.ownerSlug(name) + '-' + i++;
      state.ownersSaved[id] = { id, name, email: String(o.modal.email || '').trim(), company: '', phone: '', bank: '', notes: '', split: '', archived: false, log: [{ at: new Date().toISOString(), text: 'Owner created ' + new Date().toLocaleDateString('en-ZA') }] };
      await state.store.saveOwners(state.ownersSaved);
      o.sel = id; o.form = null; o.level = 'detail'; o.showOff = false;
      o.modal = { kind: 'add', building: null, units: [], deal: 'Management', pct: 20, fixed: '', from: M, chargeCo: false, coRate: 0 };
      render(); return toast(name + ' added. Now pick their building and units.');
    }
    case 'own-add': o.modal = { kind: 'add', building: null, units: [], deal: 'Management', pct: 20, fixed: '', from: M, chargeCo: false, coRate: 0 }; return render();
    case 'own-all': {
      const b = o.modal.building || [...new Set([...H.byAcc.values()].map(r => r.property))][0];
      const idx = unitIndex().filter(u => u.r.property === b && !(u.now.active && u.now.ownerId === o.sel));
      const all = idx.every(u => o.modal.units.includes(u.r.acc));
      o.modal.units = all ? [] : idx.map(u => u.r.acc); return render();
    }
    case 'own-add-yes': {
      const m = o.modal, x = book[o.sel];
      const patch = { ownerId: o.sel, active: true, deal: m.deal, dealConfirmed: true };
      if (H.isFixed(m.deal)) { if (String(m.fixed).trim() !== '') patch.fixed = H.toNum(m.fixed); }
      else { patch.mgmtPct = H.toNum(m.pct) / 100; patch.chargeCo = !!m.chargeCo; patch.coRate = H.toNum(m.coRate); }
      const names = [];
      for (const acc of m.units) {
        const r = H.byAcc.get(acc), prevOwner = H.resolveUnit(r, m.from, ctx());
        if (prevOwner.active && prevOwner.ownerId && prevOwner.ownerId !== o.sel) logOwner(prevOwner.ownerId, `${H.monthLabel(m.from)} · ${r.property} ${unitName(r)} moved to ${x.name}`);
        H.setTerms(state.overrides, acc, patch, m.from); names.push(unitName(r));
      }
      logOwner(o.sel, `${H.monthLabel(m.from)} · ${H.byAcc.get(m.units[0]).property} ${names.join(', ')} added (${m.deal}${H.isFixed(m.deal) ? '' : ' ' + H.toNum(m.pct) + '%'})`);
      o.modal = null; state.busy = 'Saving…'; render();
      const res = await saveOwnerData(m.from); state.busy = ''; render();
      return toast(`${names.length} ${names.length === 1 ? 'unit' : 'units'} added to ${x.name} from ${H.monthLabel(m.from)}${res ? '. ' + reconcileNote(res) : ''}`);
    }
    case 'own-move': { const u = unitIndex().find(x => x.r.acc === t.dataset.acc); o.modal = { kind: 'move', acc: t.dataset.acc, to: '', from: M, deal: '', cur: u.now.ownerId }; return render(); }
    case 'own-move-yes': {
      const m = o.modal, r = H.byAcc.get(m.acc), before = H.resolveUnit(r, m.from, ctx());
      let to = m.to;
      if (to === '__new') {
        const name = String(m.newName || '').trim();
        if (!name) { m.err = 'Type the new owner\'s name.'; return render(); }
        let id = H.ownerSlug(name), i = 2; while (book[id]) id = H.ownerSlug(name) + '-' + i++;
        state.ownersSaved[id] = { id, name, email: '', company: '', phone: '', bank: '', notes: '', split: '', archived: false };
        to = id;
      }
      if (!to) { m.err = 'Choose the new owner.'; return render(); }
      const nb = H.ownerBook(state.ownersSaved);
      const patch = { ownerId: to, active: true };
      if (m.deal) Object.assign(patch, { deal: m.deal, dealConfirmed: true });
      H.setTerms(state.overrides, m.acc, patch, m.from);
      logOwner(to, `${H.monthLabel(m.from)} · ${r.property} ${unitName(r)} taken over from ${before.name || 'no owner'}`);
      if (before.ownerId) logOwner(before.ownerId, `${H.monthLabel(m.from)} · ${r.property} ${unitName(r)} moved to ${nb[to].name}`);
      o.modal = null; state.busy = 'Saving…'; render();
      const res = await saveOwnerData(m.from); state.busy = ''; render();
      return toast(`${r.property} ${unitName(r)} moves to ${nb[to].name} from ${H.monthLabel(m.from)}${res ? '. ' + reconcileNote(res) : ''}`);
    }
    case 'own-remove': o.modal = { kind: 'remove', acc: t.dataset.acc, from: M }; return render();
    case 'own-remove-yes': {
      const m = o.modal, r = H.byAcc.get(m.acc), before = H.resolveUnit(r, m.from, ctx());
      H.setTerms(state.overrides, m.acc, { active: false }, m.from);
      if (before.ownerId) logOwner(before.ownerId, `${H.monthLabel(m.from)} · ${r.property} ${unitName(r)} removed`);
      o.modal = null; state.busy = 'Saving…'; render();
      const res = await saveOwnerData(m.from); state.busy = ''; render();
      return toast(`No statements for ${r.property} ${unitName(r)} from ${H.monthLabel(m.from)}${res ? '. ' + reconcileNote(res) : ''}`);
    }
    case 'own-undo': {
      const acc = t.dataset.acc, ov = state.overrides[acc];
      if (!ov) return;
      const prev = ov.prev || {};
      if (Object.keys(prev).length) state.overrides[acc] = prev; else delete state.overrides[acc];
      await saveOwnerData(null); render(); return toast('Change cancelled');
    }
    case 'own-save': {
      const f = o.form, x = book[f.id];
      const split = H.parseSplit(f.split);
      if (split.length && Math.abs(split.reduce((t, p) => t + p.pct, 0) - 1) > 1e-6) return toast('Co-owner shares must add up to 100%');
      const changed = ['name', 'company', 'regNo', 'vatNo', 'email', 'phone', 'bank', 'notes', 'split'].filter(k => String(x[k] || '') !== String(f[k] || ''));
      const ents = Object.fromEntries(Object.entries(f.entities || {}).filter(([b, e]) => e && (e.company || e.regNo || e.vatNo)));
      if (JSON.stringify(ents) !== JSON.stringify(x.entities || {})) { changed.push('entities'); logOwner(f.id, `${H.monthLabel(f.from)} · invoice company per building updated`); }
      const emailAt = new Date().toISOString();
      if (JSON.stringify(x.splitEmails || {}) !== JSON.stringify(f.splitEmails || {})) changed.push('splitEmails');
      state.ownersSaved[f.id] = Object.assign({}, x, state.ownersSaved[f.id] || {}, { name: f.name.trim() || x.name, company: f.company, regNo: f.regNo.trim(), vatNo: f.vatNo.trim(), entities: ents, email: f.email.trim(), phone: f.phone, bank: f.bank, notes: f.notes, split: f.split.trim(), emailAt, splitEmails: Object.fromEntries(Object.entries(f.splitEmails || {}).filter(([k, v]) => v && H.parseSplit(f.split).some(p => p.name === k))) });
      if (changed.includes('name')) logOwner(f.id, `${H.monthLabel(f.from)} · name changed from ${x.name} to ${f.name.trim()}`);
      if (changed.includes('split')) logOwner(f.id, `${H.monthLabel(f.from)} · co-owners set to ${f.split.trim() || 'none'}`);
      for (const [acc, e] of Object.entries(f.edits)) {
        const patch = {};
        if (e.deal != null) Object.assign(patch, { deal: e.deal, dealConfirmed: true });
        if (e.mgmtPct != null) patch.mgmtPct = H.toNum(e.mgmtPct) / 100;
        if (e.fixed != null) patch.fixed = H.toNum(e.fixed);
        if (e.chargeCo != null) patch.chargeCo = !!e.chargeCo;
        if (e.coRate != null) patch.coRate = H.toNum(e.coRate);
        if (e.seasonOn != null || e.peak != null || e.off != null || e.months) {
          const r = H.byAcc.get(acc), t = H.resolveUnit(r, f.from, ctx()), sea = seasonDraft(r, t, e);
          patch.season = sea.on ? { peak: H.toNum(sea.peak), off: H.toNum(sea.off), months: sea.months.slice().sort((a, b) => a - b) } : null;
          if (sea.on) logOwner(f.id, `${H.monthLabel(f.from)} · ${r.property} ${unitName(r)}: fixed ${H.money(patch.season.peak)} peak (${H.seasonText(patch.season)}), ${H.money(patch.season.off)} off-peak`);
          else if (t.season) logOwner(f.id, `${H.monthLabel(f.from)} · ${r.property} ${unitName(r)}: back to one fixed amount all year`);
        }
        const pend = state.overrides[acc] && state.overrides[acc].from;
        if (Object.keys(patch).length) H.setTerms(state.overrides, acc, patch, pend && pend > f.from ? pend : f.from);
      }
      const nUnits = Object.keys(f.edits).length;
      if (nUnits) logOwner(f.id, `${H.monthLabel(f.from)} · deal terms changed on ${nUnits} ${nUnits === 1 ? 'unit' : 'units'}`);
      o.form = null; state.busy = 'Saving…'; render();
      const res = await saveOwnerData(f.from); syncContacts(); state.busy = ''; render();
      return toast(`Saved${res ? '. ' + reconcileNote(res) : ''}`);
    }
    case 'own-showoff': o.showOff = !o.showOff; o.sel = null; o.form = null; o.level = 'list'; return render();
    case 'own-off': o.modal = { kind: 'offboard', reason: '', from: addMonths(M, 1) }; render(); { const r = $('#om-reason'); if (r) r.focus(); } return;
    case 'own-off-yes': {
      const m = o.modal, reason = String(m.reason || '').trim(), x = book[o.sel];
      if (reason.length < 3) { m.err = 'Give a reason for offboarding.'; return render(); }
      const n = offboardOwner(o.sel, reason, m.from, whoAmI() || 'office');
      o.modal = null; state.busy = 'Saving…'; render();
      const res = await saveOwnerData(m.from); syncContacts(); state.busy = ''; render();
      return toast(`${x.name} offboarded${n ? `: ${n} ${n === 1 ? 'unit stops' : 'units stop'} from ${H.monthLabel(m.from)}` : ''}${res ? '. ' + reconcileNote(res) : ''}`);
    }
    case 'own-unarchive': {
      const x = book[o.sel];
      state.ownersSaved[o.sel] = Object.assign({}, x, state.ownersSaved[o.sel] || {}, { archived: false, offboard: null });
      logOwner(o.sel, `Restored by ${whoAmI() || 'office'}${x.offboard ? ' (was offboarded: ' + x.offboard.reason + ')' : ''}`);
      await state.store.saveOwners(state.ownersSaved); o.showOff = false; syncContacts();
      render(); return toast(x.name + ' restored. Add their units again to start statements.');
    }
  }
}
function reconcileNote(res) {
  const bits = [];
  if (res.made || res.updated || res.dropped) bits.push(`${H.monthLabel(state.monthId)} drafts updated`);
  return bits.join('') || `${H.monthLabel(state.monthId)} statements already approved stay as they were`;
}

/* ------------------------------------------------------------------ accounts login
   The accounts PIN opens an expenses-only screen. It reads and writes only the `exp/`
   documents (building, unit, owner and expense lines). On claude.ai the database rules
   keep `months/` and `config/` (where revenue lives) unreadable to anyone below Editor,
   so revenue never reaches her browser. The owner's screen copies expenses both ways. */
function partItems(s, p) {
  const pre = s.parts ? H.partName(p.unit) + ' · ' : '';
  return (s.expenses || []).filter(e => !pre || String(e.label).startsWith(pre)).map(e => ({ label: String(e.label).slice(pre.length), amount: H.toNum(e.amount) }));
}
function expSnapshot(s) {
  const parts = s.parts || [{ acc: s.acc, unit: s.unit }];
  const co = H.compute(s).co;
  // Changeovers are counted per statement, so a pooled owner's count sits on the first unit.
  return parts.map((p, i) => Object.assign({ acc: p.acc, building: s.building, unit: p.unit || '', owner: s.owner || '', deal: s.deal || '', items: partItems(s, p) },
    co && i === 0 ? { co: true, arrivals: H.toNum(s.arrivals), coUnits: parts.length } : { co: false }));
}
/* expenses typed in by accounts go into draft statements */
async function syncExpIn(id, again) {
  if (!state.store.getExpUnits || isClosed(id)) return 0; // a closed month takes no more changes from accounts
  let docs; try { docs = await state.store.getExpUnits(id); } catch (e) { return 0; }
  state.expDocs = Object.fromEntries(docs.map(d => [d.acc, d]));
  let applied = 0, waiting = 0; const deals = [], cos = [];
  for (const d of docs) {
    if (d.by !== 'accounts') continue;
    const s = [...state.statements.values()].find(x => x.acc.split('+').includes(d.acc));
    if (!s) continue;
    s.expApplied = s.expApplied || {};
    const okDeal = teamCan(d.byEmail, 'deal'), okCo = teamCan(d.byEmail, 'changeovers'), okExp = teamCan(d.byEmail, 'expenses');
    // accounts moved the unit to another deal: same as the office dropdown (back to review if signed off)
    if (okDeal && d.dealSet && d.deal && H.DEALS.includes(d.deal) && d.deal !== s.deal && !(s.expApplied[d.acc] && s.expApplied[d.acc] >= d.at)) {
      applyDeal(s, d.deal, d.byEmail || 'Accounts'); deals.push(s);
    }
    // accounts switched changeover fees on or off for the unit (Management units only)
    if (okCo && d.coSet && typeof d.chargeCo === 'boolean' && !H.isFixed(s.deal) && s.deal !== H.COMPANY && d.chargeCo !== H.compute(s).co && !(s.expApplied[d.acc] && s.expApplied[d.acc] >= d.at)) {
      s.chargeCo = d.chargeCo;
      if (s.status !== 'draft') s.status = 'draft';
      logTo(s, `Changeover fees switched ${d.chargeCo ? 'on' : 'off'}`, d.byEmail || 'Accounts');
      for (const a of (s.parts ? s.parts.map(p => p.acc) : [s.acc])) H.setTerms(state.overrides, a, { chargeCo: d.chargeCo }, state.monthId);
      touch(s); cos.push(s);
    }
    if (s.expApplied[d.acc] && s.expApplied[d.acc] >= d.at) continue;
    if (s.status !== 'draft') { waiting++; continue; }
    const p = (s.parts || [{ acc: s.acc, unit: s.unit }]).find(x => x.acc === d.acc);
    const pre = s.parts ? H.partName(p.unit) + ' · ' : '';
    const keep = (s.expenses || []).filter(e => pre && !String(e.label).startsWith(pre));
    const was = JSON.stringify(s.expenses);
    if (okExp) s.expenses = keep.concat((d.items || []).map(i => ({ label: pre + i.label, amount: H.toNum(i.amount) })));
    const arr = okCo && d.co && d.arrivals != null && H.toNum(d.arrivals) !== H.toNum(s.arrivals);
    if (arr) s.arrivals = H.toNum(d.arrivals);
    s.expApplied[d.acc] = d.at;
    if (arr || was !== JSON.stringify(s.expenses)) logTo(s, arr ? `Expenses and changeovers (${H.toNum(d.arrivals)}) updated by accounts` : 'Expenses updated by accounts', d.byEmail || 'Accounts');
    await state.store.saveStatement(id, s); applied++;
  }
  const both = [...new Set(deals.concat(cos))];
  if (both.length) {
    toast(both.length === 1 ? `Accounts updated ${both[0].owner || both[0].acc} (deal or changeover fees)` : `Accounts updated the deal or changeover fees on ${both.length} statements`);
    try { await state.store.saveOverrides(state.overrides); } catch (e) { /* saved with the next change */ }
  }
  // a new deal rebuilds untouched drafts from the upload, so accounts' expenses and changeovers go back on after
  if (deals.length && !again) { try { await reconcile(id); } catch (e) { /* next open */ } return applied + await syncExpIn(id, true); }
  if (applied) toast(`${applied} expense ${applied === 1 ? 'update' : 'updates'} from accounts added to drafts`);
  if (waiting) toast(`${waiting} expense ${waiting === 1 ? 'change' : 'changes'} from accounts wait on approved statements. Send them back to review to take them.`);
  return applied;
}
/* the owner's statements are copied out so accounts sees the current expenses */
async function syncExpOut(id) {
  if (!state.store.saveExpUnit || !id) return;
  if (!state.statements.size && (monthMeta(id) || {}).started) return; // nothing for accounts until the files are in
  const docs = state.expDocs || {};
  const units = [];
  const writes = [];
  const now = new Date().toISOString();
  for (const s of state.statements.values()) for (const u of expSnapshot(s)) {
    units.push({ acc: u.acc, building: u.building, unit: u.unit, owner: u.owner, deal: u.deal });
    const d = docs[u.acc];
    if (d && d.by === 'accounts' && !(s.expApplied && s.expApplied[u.acc] >= d.at)) continue; // not taken in yet
    if (d && JSON.stringify(d.items) === JSON.stringify(u.items) && d.owner === u.owner && d.deal === u.deal && !d.dealSet && !d.coSet && !!d.co === !!u.co && H.toNum(d.arrivals) === H.toNum(u.arrivals)) continue;
    const doc = Object.assign({}, u, { at: now, by: 'owner' });
    docs[u.acc] = doc; writes.push(doc);
  }
  state.expDocs = docs;
  const meta = { id, label: H.monthLabel(id), closed: isClosed(id), units: units.sort((a, b) => a.building.localeCompare(b.building) || String(a.unit).localeCompare(String(b.unit), undefined, { numeric: true })) };
  try {
    if (JSON.stringify(state.expMeta) !== JSON.stringify(meta)) { await state.store.saveExpMonth(meta); state.expMeta = meta; }
    for (let i = 0; i < writes.length; i += 6) await Promise.all(writes.slice(i, i + 6).map(d => state.store.saveExpUnit(id, d)));
  } catch (e) { /* retried on the next change */ }
}
const syncExpOutSoon = (() => { let tm; return () => { clearTimeout(tm); tm = setTimeout(() => syncExpOut(state.monthId), 2500); }; })();


/* ------------------------------------------------------------------ emailing statements to owners
   The site puts each email (with its PDF) in the `outbox` collection with a send time.
   A small Google Apps Script running as accounts@ checks the outbox every few minutes
   and sends what is due from that mailbox, then marks it sent. Netlify copy only. */
const ACC_ROLE = () => state.role === 'accounts';
// The office and the accounts login share the emailing code; this says whose statements and addresses.
function MC() {
  return ACC_ROLE() ? { month: acc.id, get: a => (acc.finals || []).find(x => x.acc === a), finals: () => acc.finals || [], to: accRecipients }
    : { month: state.monthId, get: a => state.statements.get(a), finals: () => inStage('final'), to: recipientsFor };
}
const rr = () => ACC_ROLE() ? accRender() : render();
function accRecipients(s, share) {
  const c = (acc.contacts || []).find(x => x.id === s.ownerId);
  if (share) { const m = (c && c.splitEmails) || {}; const k = Object.keys(m).find(n => H.norm(n) === H.norm(share.name)); return emailList(k ? m[k] : ''); }
  return emailList(c ? c.email : s.email);
}
const MAIL_FROM = 'accounts@thehappyhomeza.com';
const MAIL_DEFAULT = {
  auto: 'off', autoTime: '18:00',
  subject: 'Your City Club Hotels owner statement for {month} - {building} {unit}',
  body: 'Dear {name},\n\nPlease find attached your owner statement for {month} ({building} {unit}).\n\nIf you have any questions, simply reply to this email.\n\nKind regards,\nCity Club Hotels Accounts',
};
const mailOn = () => !!(FB.db && FB.db.fs);
const mailCfg = () => Object.assign({}, MAIL_DEFAULT, state.mail || {});
const emailList = t => String(t || '').split(/[,;\s]+/).map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
function recipientsFor(s, share) {
  const o = s.ownerId ? H.ownerBook(state.ownersSaved)[s.ownerId] : null;
  if (share) { const m = (o && o.splitEmails) || {}; const k = Object.keys(m).find(n => H.norm(n) === H.norm(share.name)); return emailList(k ? m[k] : ''); }
  return emailList((o && o.email) || s.email);
}
function mailText(t, s, share) {
  const v = { name: share ? share.name : (s.owner || 'owner'), month: H.monthLabel(MC().month), building: s.building || '', unit: s.parts ? H.shortUnit(s) : H.unitLine(s) };
  return String(t).replace(/\{(name|month|building|unit)\}/g, (m, k) => v[k]);
}
const jobKey = (acc, i) => acc + '|' + (i == null ? -1 : i);
function lastJob(acc, i) {
  return (state.outbox || []).filter(j => jobKey(j.acc, j.share < 0 ? null : j.share) === jobKey(acc, i) && j.status !== 'cancelled')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
}
async function loadOutbox() {
  if (!mailOn() || !MC().month) { state.outbox = []; return; }
  try { const q = await FB.db.fs.collection('outbox').where('month', '==', MC().month).get(); state.outbox = q.docs.map(d => Object.assign({ id: d.id }, d.data())); }
  catch (e) { state.outbox = state.outbox || []; }
}
async function blobB64(b) {
  const u = new Uint8Array(await b.arrayBuffer()); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
const whenText = iso => new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Queue emails. picks = [{acc, i}] (i = co-owner index or null). to = override address (test). */
async function queueMail(picks, sendAt, test, toOverride) {
  const cfg = mailCfg(), now = new Date().toISOString(); let n = 0; const skipped = [];
  for (const p of picks) {
    const s = MC().get(p.acc); if (!s || s.status !== 'final') continue;
    const sh = H.shares(s, H.compute(s).payout), share = p.i == null ? null : sh[p.i];
    if (sh.length && !share) { picks.push(...sh.map((x, i) => ({ acc: p.acc, i }))); continue; }
    const to = test ? [test] : toOverride && toOverride.length ? toOverride : MC().to(s, share);
    if (!to.length) { skipped.push(share ? share.name : (s.owner || s.acc)); continue; }
    if (!test) await cancelMail(s.acc, p.i == null ? null : p.i); // a new send replaces one still waiting, never doubles it
    const pdf = await H.statementPdf(s, MC().month, share);
    const job = { month: MC().month, acc: s.acc, share: p.i == null ? -1 : p.i, owner: share ? share.name : (s.owner || ''), to, from: MAIL_FROM,
      subject: (test ? '[TEST] ' : '') + mailText(cfg.subject, s, share), body: mailText(cfg.body, s, share), filename: H.fileName(s, MC().month, share),
      pdf: await blobB64(pdf), sendAt: sendAt || now, status: 'queued', test: !!test, createdAt: now, createdBy: whoAmI() };
    const id = `${MC().month}_${s.acc}_${job.share}_${Date.now().toString(36)}${n}`;
    await FB.db.fs.collection('outbox').doc(id).set(job);
    state.outbox = (state.outbox || []).concat(Object.assign({ id }, job));
    if (!test && !ACC_ROLE()) { logTo(s, `Email to ${to.join(', ')} ${sendAt && sendAt > now ? 'scheduled for ' + whenText(sendAt) : 'queued to send now'}`); touch(s); }
    n++;
  }
  return { n, skipped };
}
async function cancelMail(acc, i) {
  if (!mailOn()) return 0; let n = 0;
  for (const j of (state.outbox || []).filter(j => j.acc === acc && j.status === 'queued' && (i === undefined || j.share === (i == null ? -1 : i)))) {
    try { await FB.db.fs.collection('outbox').doc(j.id).update({ status: 'cancelled', pdf: '' }); j.status = 'cancelled'; n++; } catch (e) { /* already picked up */ }
  }
  return n;
}
/** Next time the clock shows hh:mm (today if still ahead, otherwise tomorrow). */
function nextAt(hhmm) {
  const [h, m] = String(hhmm || '18:00').split(':').map(Number), d = new Date();
  d.setHours(h || 0, m || 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); return d.toISOString();
}
/* sign-off sends automatically when switched on in Email settings (never twice) */
async function autoMail(s) {
  const cfg = mailCfg(); if (!mailOn() || cfg.auto === 'off') return;
  const sh = H.shares(s, H.compute(s).payout);
  const picks = (sh.length ? sh.map((x, i) => i) : [null]).filter(i => { const j = lastJob(s.acc, i); return !j || j.status === 'failed'; }).map(i => ({ acc: s.acc, i }));
  if (!picks.length) return;
  const r = await queueMail(picks, autoSendAt(cfg));
  if (r.skipped.length) toast(`No email on file for ${r.skipped.join(', ')}. Add it in Manage owners.`);
  if (state.tab === 'final') rr();
}
function mailPicks() {
  if (state.sel.size) return [...state.sel].map(k => { const [acc, i] = k.split('|'); return { acc, i: +i < 0 ? null : +i }; });
  const out = [];
  for (const s of MC().finals()) {
    const sh = H.shares(s, H.compute(s).payout);
    (sh.length ? sh.map((x, i) => i) : [null]).forEach(i => { const j = lastJob(s.acc, i); if (MC().to(s, i == null ? null : sh[i]).length && !(j && ['queued', 'sending', 'sent'].includes(j.status) && !(j.status === 'sent' && !j.test && changedSince(s, j)))) out.push({ acc: s.acc, i }); });
  }
  return out;
}
// automatic sends: at the chosen date and time (straight away once it has passed)
function autoSendAt(cfg) {
  if (cfg.auto === 'now') return null;
  const at = cfg.autoAt ? new Date(cfg.autoAt).toISOString() : nextAt(cfg.autoTime);
  return at > new Date().toISOString() ? at : null;
}
function localInput(iso) { const d = new Date(iso), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
// queued or sending well past its time: the Apps Script mailer is not running
const stuck = j => j && ['queued', 'sending'].includes(j.status) && Date.parse(j.sendAt) < Date.now() - 15 * 60000;
// signed off again after the owner was emailed: the owner has an older version
const changedSince = (s, j) => !!(s.finalAt && (j.sentAt || j.sendAt) && s.finalAt > (j.sentAt || j.sendAt));
/* Final rows: the address can be added or changed in place; it saves on the owner */
function emailCell(s, i, to) {
  const k = jobKey(s.acc, i), ed = state.emailEd && state.emailEd.k === k;
  if (ed) return `<span class="em-ed"><input class="ed wide" id="em-in" data-em="1" value="${esc(state.emailEd.v)}" placeholder="owner@example.com" inputmode="email" autocomplete="off" aria-label="Email address">
    <button class="btn primary" data-act="mail-ed-yes">Save</button><button class="btn link" data-act="mail-ed-no">Cancel</button>${state.emailEd.err ? `<span class="warn-t">${esc(state.emailEd.err)}</span>` : ''}</span>`;
  const j = lastJob(s.acc, i), batch = !j && to.length ? batchAt() : null;
  return `${to.length ? esc(to.join(', ')) : '<span class="chip warn">No email</span>'} <button class="btn link" data-act="mail-ed" data-k="${esc(k)}">${to.length ? 'Change' : 'Add email'}</button>${batch ? ` <button class="btn link" data-act="mail-join" data-k="${esc(k)}">Send with the others at ${esc(whenText(batch))}</button>` : ''} ${mailStatusHtml(s, i)}`;
}
// the time most emails still waiting to go out this month are scheduled for
function batchAt() {
  const now = new Date().toISOString(), c = {};
  for (const j of state.outbox || []) if (j.status === 'queued' && !j.test && j.sendAt > now) c[j.sendAt] = (c[j.sendAt] || 0) + 1;
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}
function mailStatusHtml(s, i) {
  const j = lastJob(s.acc, i);
  if (!j) return '';
  if (stuck(j)) return `<span class="chip bad" title="Due ${esc(whenText(j.sendAt))}. The mailer has not picked it up.">Waiting for mailer</span> <button class="btn link" data-act="mail-cancel" data-acc="${esc(s.acc)}"${i != null ? ` data-i="${i}"` : ''}>Cancel</button>`;
  if (j.status === 'queued') return `<span class="chip">${j.sendAt > new Date().toISOString() ? 'Scheduled ' + esc(whenText(j.sendAt)) : 'Sending soon'}</span> <button class="btn link" data-act="mail-cancel" data-acc="${esc(s.acc)}"${i != null ? ` data-i="${i}"` : ''}>Cancel</button>`;
  if (j.status === 'sending') return '<span class="chip">Sending…</span>';
  const again = `<button class="btn link" data-act="mail-resend" data-k="${esc(jobKey(s.acc, i))}">${j.status === 'failed' ? 'Try again' : 'Resend'}</button>`;
  if (j.status === 'sent' && !j.test && changedSince(s, j)) return `<span class="chip warn" title="Emailed ${esc(whenText(j.sentAt || j.sendAt))}, then reopened and signed off again">Changed since emailed</span> ${again}`;
  if (j.status === 'sent') return `<span class="chip good">${j.test ? 'Test sent' : 'Emailed'} ${esc(whenText(j.sentAt || j.sendAt))}</span> ${again}`;
  if (j.status === 'failed') return `<span class="chip bad" title="${esc(j.error || '')}">Not sent</span> ${again}`;
  return '';
}
function mailDialog() {
  const m = state.mailUi; if (!m || !m.open) return '';
  const head = t => `<div class="panel-h"><h2>${esc(t)}</h2><button class="btn link" data-act="mail-close">Close</button></div>`;
  if (m.open === 'send') {
    const picks = mailPicks();
    const missing = picks.filter(p => { const s = MC().get(p.acc); if (!s) return false; const sh = H.shares(s, H.compute(s).payout); return !MC().to(s, p.i == null ? null : sh[p.i]).length; }).length;
    return `<div class="overlay" data-act-overlay="1"><div class="dialog" role="dialog" aria-modal="true">${head(`Email ${picks.length} ${picks.length === 1 ? 'statement' : 'statements'} to owners`)}<div class="panel-b">
      <p style="margin:0">Each owner gets their PDF from <b>${MAIL_FROM}</b>.</p>
      ${m.resend ? (() => { const [ra, ri] = [...state.sel][0].split('|'); const j = lastJob(ra, +ri < 0 ? null : +ri), s = MC().get(ra), sh = s ? H.shares(s, H.compute(s).payout) : [];
        const to = s ? MC().to(s, +ri < 0 ? null : sh[+ri]) : [];
        if (m.to == null) m.to = to.join(', ');
        return `<div class="note warn">${j && j.status === 'sent' ? `This was already emailed on ${esc(whenText(j.sentAt || j.sendAt))}${j.to ? ' to ' + esc(j.to.join(', ')) : ''}.` : 'The last email did not go out.'} It will be sent again with the statement as it is now.</div>
        <div class="fld"><label for="mail-to">Send to</label><input class="ed wide" id="mail-to" data-mail="to" value="${esc(m.to)}" inputmode="email" autocomplete="off"><span class="help">Fix the address here if it was wrong. Separate several with a comma.</span></div>
        <label class="tick"><input type="checkbox" data-mail="save" ${m.save !== false ? 'checked' : ''}> Also save this as ${esc(s ? (+ri < 0 ? s.owner : (sh[+ri] || {}).name) || 'the owner' : 'the owner')}'s email for next time</label>`; })() : ''}
      <label class="tick"><input type="radio" name="mail-when" data-mail="when" value="now" ${m.when !== 'later' ? 'checked' : ''}> Send now</label>
      <label class="tick"><input type="radio" name="mail-when" data-mail="when" value="later" ${m.when === 'later' ? 'checked' : ''}> Send at <input type="datetime-local" class="ed" data-mail="at" value="${esc(m.at || localInput(nextAt(mailCfg().autoTime)))}"></label>
      ${m.resend ? '' : (k => k ? `<div class="note warn">${k} of these ${k === 1 ? 'was' : 'were'} already emailed and will be sent again.</div>` : '')(picks.filter(p => { const j = lastJob(p.acc, p.i); return j && j.status === 'sent'; }).length)}
      ${missing ? `<div class="note warn">${missing} of these ${missing === 1 ? 'has' : 'have'} no email address and will be skipped. Add it in Manage owners.</div>` : ''}
      ${m.err ? `<div class="note bad">${esc(m.err)}</div>` : ''}
      <div class="modal-act"><button class="btn" data-act="mail-close">Cancel</button><button class="btn primary" data-act="mail-send-yes" ${m.busy ? 'disabled' : ''}>${m.busy ? 'Preparing PDFs…' : m.when === 'later' ? 'Schedule' : m.resend ? 'Send again' : 'Send now'}</button></div></div></div></div>`;
  }
  const c = Object.assign(mailCfg(), m.draft || {});
  return `<div class="overlay" data-act-overlay="1"><div class="dialog" role="dialog" aria-modal="true">${head('Email settings')}<div class="panel-b">
    <div class="fld"><label for="mail-auto">When a statement is signed off</label><select class="ed wide" id="mail-auto" data-mail="auto">
      ${[['off', 'Don\'t email it automatically'], ['now', 'Email the owner straight away'], ['at', 'Email the owner at a date and time I pick']].map(([v, l]) => `<option value="${v}" ${c.auto === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${c.auto === 'at' ? `<div class="fld"><label for="mail-autoat">Send on</label><input type="datetime-local" class="ed" id="mail-autoat" data-mail="autoAt" value="${esc(c.autoAt ? localInput(c.autoAt) : localInput(nextAt(c.autoTime)))}"><span class="help">Statements signed off before then wait and all go out at this time. After it has passed they go straight away.</span></div>` : ''}
    <div class="fld"><label for="mail-subj">Subject</label><input class="ed wide" id="mail-subj" data-mail="subject" value="${esc(c.subject)}"></div>
    <div class="fld"><label for="mail-body">Message</label><textarea class="ed wide" id="mail-body" data-mail="body" rows="8">${esc(c.body)}</textarea><span class="help">{name}, {month}, {building} and {unit} are filled in for each owner.</span></div>
    <div class="note info">Emails go out from ${MAIL_FROM} through the mailer script. To check it works, send yourself a test.</div>
    <div class="modal-act"><button class="btn" data-act="mail-test">Send me a test</button><button class="btn primary" data-act="mail-save">Save</button></div></div></div></div>`;
}
/** Saves a corrected address on the owner (office: owner profile, accounts: contacts list). */
async function saveOwnerEmail(p, email, where) {
  const s = MC().get(p.acc); if (!s || !s.ownerId) return;
  const sh = H.shares(s, H.compute(s).payout), share = p.i == null ? null : sh[p.i];
  try {
    if (ACC_ROLE()) {
      if (!acc.contacts || !acc.contacts.length) await accLoadContacts();
      const c = (acc.contacts || []).find(x => x.id === s.ownerId); if (!c) return;
      if (share) c.splitEmails = Object.assign({}, c.splitEmails || {}, { [share.name]: email }); else c.email = email;
      Object.assign(c, { at: new Date().toISOString(), by: 'accounts', byEmail: whoAmI() });
      await state.store.saveContact(c);
    } else {
      const o = H.ownerBook(state.ownersSaved)[s.ownerId]; if (!o) return;
      const patch = share ? { splitEmails: Object.assign({}, o.splitEmails || {}, { [share.name]: email }) } : { email };
      state.ownersSaved[s.ownerId] = Object.assign({}, o, state.ownersSaved[s.ownerId] || {}, patch, { emailAt: new Date().toISOString() });
      logOwner(s.ownerId, `Statement email set to ${email} ${where || 'when resending'}`);
      await state.store.saveOwners(state.ownersSaved); syncContacts();
    }
  } catch (e) { toast(where ? 'Could not save the address. Check your connection.' : 'Sent, but could not save the new address on the owner'); }
}
function mailCardHtml() { const n = mailPicks().length, cfg = mailCfg(), ui = state.mailUi || {};
    const done = MC().finals().some(s => { const sh = H.shares(s, H.compute(s).payout); return (sh.length ? sh.map((x, i) => i) : [null]).some(i => { const j = lastJob(s.acc, i); return j && ['sent', 'queued', 'sending'].includes(j.status); }); });
    const line = state.sel.size ? `Sends to the ${n} ticked ${n === 1 ? 'statement' : 'statements'}.` : n ? `Sends to all ${n} not emailed yet. Tick rows below to choose.`
      : done ? 'Everyone with an email address has already been emailed. To send one again, tick its row or click Resend.' : `Nobody to send to yet. Add owner emails in ${ACC_ROLE() ? 'Owners' : 'Manage owners'}.`;
    const late = (state.outbox || []).filter(j => j.month === MC().month && stuck(j));
    const lateNote = late.length ? `<div class="mail-warn"><b>${late.length} ${late.length === 1 ? 'email has' : 'emails have'} not gone out.</b> ${late.length === 1 ? 'It was' : 'They were'} due ${esc(whenText(late.map(j => j.sendAt).sort()[0]))}, but the mailer has not picked ${late.length === 1 ? 'it' : 'them'} up. ${ACC_ROLE() ? 'Please let Josh know.' : 'Open the mailer in Apps Script (signed in as accounts@) and check Executions for the error. ' + (late.length === 1 ? 'It sends' : 'They send') + ' by themselves once it runs again.'}</div>` : '';
    return `<div class="mail-card"><div class="mail-h"><b>Email statements to owners</b><span class="saved">${esc(line)}</span></div>${lateNote}
    <div class="mail-row"><button class="btn primary" data-act="mail-now" ${n ? '' : 'disabled'}>Send now</button><span class="or">or send on</span>
      <input type="datetime-local" class="ed" data-mail="at" aria-label="Date and time to send" value="${esc(ui.at || localInput(nextAt(cfg.autoTime)))}">
      <button class="btn" data-act="mail-schedule" ${n ? '' : 'disabled'}>Schedule</button>
      <span class="mail-links">${ACC_ROLE() ? '' : '<button class="btn link" data-act="mail-settings">Email settings</button>'}<button class="btn link" data-act="mail-refresh">Refresh sent status</button></span></div>
    ${ACC_ROLE() ? '' : `<div class="saved">${cfg.auto === 'off' ? 'Automatic emails are off.' : cfg.auto === 'now' ? 'Statements are emailed automatically when signed off.' : 'Statements signed off are emailed automatically on ' + esc(whenText(autoSendAt(cfg) || new Date().toISOString())) + '.'}</div>`}</div>`; }
function mailField(el) {
  const m = state.mailUi = state.mailUi || {}, k = el.dataset.mail;
  if (k === 'when' || k === 'at') { m[k] = el.value; if (k === 'at') m.when = 'later'; m.err = ''; return; }
  if (k === 'to') { m.to = el.value; m.err = ''; return; }
  if (k === 'save') { m.save = el.checked; return; }
  m.draft = m.draft || {}; m.draft[k] = el.value;
}
async function mailAction(act, t) {
  if (state.preview && ['mail-send-yes', 'mail-test', 'mail-save', 'mail-ed-yes', 'mail-join', 'mail-cancel'].includes(act)) { state.mailUi = {}; state.emailEd = null; rr(); return toast(PREVIEW_MSG); }
  const m = state.mailUi = state.mailUi || {};
  switch (act) {
    case 'mail-close': state.mailUi = {}; return rr();
    case 'mail-settings': state.mailUi = { open: 'settings', draft: {} }; return rr();
    case 'mail-resend': { state.sel = new Set([t.dataset.k]); state.mailUi = { open: 'send', when: 'now', resend: true }; return rr(); }
    case 'mail-now': case 'mail-schedule': {
      if (!mailPicks().length) return toast('Nothing to email: tick owners that have an email address');
      const pk = mailPicks(), one = pk.length === 1 ? lastJob(pk[0].acc, pk[0].i) : null;
      if (one && ['sent', 'failed'].includes(one.status)) state.sel = new Set([jobKey(pk[0].acc, pk[0].i)]); // a single already-emailed row: resend with the address editable
      state.mailUi = { open: 'send', when: act === 'mail-now' ? 'now' : 'later', at: m.at, resend: !!(one && ['sent', 'failed'].includes(one.status)) }; return rr();
    }
    case 'mail-save': {
      const dr = Object.assign({}, m.draft || {}); if (dr.autoAt) { const d = new Date(dr.autoAt); if (!isNaN(d)) dr.autoAt = d.toISOString(); else delete dr.autoAt; }
      if (dr.auto === 'at' && !dr.autoAt && !mailCfg().autoAt) dr.autoAt = nextAt(mailCfg().autoTime);
      state.mail = Object.assign(mailCfg(), dr);
      try { await state.store.saveMail(state.mail); } catch (e) { return toast('Could not save. Check your connection.'); }
      state.mailUi = {}; rr(); return toast('Email settings saved');
    }
    case 'mail-test': {
      const s = MC().finals()[0]; if (!s) return toast('Sign off one statement first, then send the test');
      const me = FB.user && FB.user.email; if (!me) return toast('Sign in on the Netlify site to send a test');
      state.mail = Object.assign(mailCfg(), m.draft || {});
      await queueMail([{ acc: s.acc, i: H.shares(s, H.compute(s).payout).length ? 0 : null }], null, me);
      state.mailUi = {}; rr(); return toast(`Test queued to ${me}. It should arrive within 5 minutes.`);
    }
    case 'mail-send-yes': {
      let at = null;
      if (m.when === 'later') { const v = m.at || localInput(nextAt(mailCfg().autoTime)); const d = new Date(v); if (isNaN(d)) { m.err = 'Pick a date and time'; return rr(); } at = d.toISOString(); }
      m.busy = true; rr();
      const picks = mailPicks(); if (!picks.length) { state.mailUi = {}; rr(); return toast('Nothing to email: tick owners that have an email address'); }
      try {
        let over = null;
        if (m.resend) {
          over = emailList(m.to); const bad = badEmails(m.to);
          if (!over.length || bad.length) { m.busy = false; m.err = bad.length ? 'Check this address: ' + bad.join(', ') : 'Type the email address to send to'; return rr(); }
          if (m.save !== false) await saveOwnerEmail(picks[0], over.join(', '));
        }
        const r = await queueMail(picks, at, null, over);
        state.sel = new Set(); state.mailUi = {}; rr();
        toast(`${r.n} ${r.n === 1 ? 'email' : 'emails'} ${at ? 'scheduled for ' + whenText(at) : 'queued, sending within 5 minutes'}${r.skipped.length ? `. No email for ${r.skipped.join(', ')}` : ''}`);
      } catch (e) { m.busy = false; m.err = 'Could not queue the emails: ' + (e.message || e.code || e); rr(); }
      return;
    }
    case 'mail-ed': {
      const [a, ii] = t.dataset.k.split('|'), i = +ii < 0 ? null : +ii, st = MC().get(a); if (!st) return;
      const sh = H.shares(st, H.compute(st).payout);
      state.emailEd = { k: t.dataset.k, acc: a, i, v: MC().to(st, i == null ? null : sh[i]).join(', ') };
      rr(); const el = $('#em-in'); if (el) { el.focus(); el.select(); } return;
    }
    case 'mail-ed-no': state.emailEd = null; return rr();
    case 'mail-ed-yes': {
      const e = state.emailEd; if (!e) return;
      const v = emailList(e.v).join(', ');
      if (!v || badEmails(e.v).length) { e.err = 'Check the address'; return rr(); }
      const j = lastJob(e.acc, e.i);
      await saveOwnerEmail({ acc: e.acc, i: e.i }, v, 'on the Final tab');
      state.emailEd = null;
      // an email still waiting goes to the new address at the same time
      if (j && j.status === 'queued' && !stuck(j)) { const r = await queueMail([{ acc: e.acc, i: e.i }], j.sendAt > new Date().toISOString() ? j.sendAt : null); rr(); return toast(r.n ? `Saved. The scheduled email now goes to ${v}` : 'Saved'); }
      rr(); return toast('Email saved on the owner');
    }
    case 'mail-join': {
      const [a, ii] = t.dataset.k.split('|'), at = batchAt(); if (!at) return;
      const r = await queueMail([{ acc: a, i: +ii < 0 ? null : +ii }], at); rr();
      return toast(r.n ? `Scheduled for ${whenText(at)}` : 'No email address for this one');
    }
    case 'mail-cancel': { const n = await cancelMail(t.dataset.acc, t.dataset.i == null ? null : +t.dataset.i); rr(); return toast(n ? 'Email cancelled' : 'Too late to cancel, it is already sending'); }
    case 'mail-refresh': await loadOutbox(); return rr();
  }
}


/* ------------------------------------------------------------------ owner contacts
   `contacts/{ownerId}` holds each owner's name, units and statement emails only (no bank
   details or terms), so the accounts login can keep the email addresses up to date.
   The office copies names out; emails edited by accounts come back into the owner profile. */
function contactUnits() {
  const units = {};
  for (const u of unitIndex()) if (u.now.active && u.now.ownerId) (units[u.now.ownerId] = units[u.now.ownerId] || []).push(u.r.property + ' ' + unitName(u.r));
  return units;
}
// each unit's deal, fee and fixed amount for the accounts Owners tab (what the open month uses)
function contactTerms() {
  const out = {}, M = ownMonth();
  for (const u of unitIndex()) {
    if (!u.now.active || !u.now.ownerId) continue;
    const st = [...state.statements.values()].find(x => x.acc.split('+').includes(u.r.acc));
    const fixed = st && H.isFixed(st.deal) && st.fixed != null ? H.toNum(st.fixed) : H.toNum(H.fixedFor(u.r, +M.slice(5), state.overrides[u.r.acc]));
    (out[u.now.ownerId] = out[u.now.ownerId] || []).push({ acc: u.r.acc, unit: u.r.property + ' ' + unitName(u.r), deal: st ? st.deal : u.now.deal, mgmtPct: H.round2((st ? H.toNum(st.mgmtPct) : H.toNum(u.now.mgmtPct)) * 100), fixed, ...(u.now.season ? { season: u.now.season } : {}) });
  }
  return out;
}
// Accounts changed a unit's deal, management fee or fixed amount on the Owners tab: same as the office doing it.
async function applyContactTerms(list) {
  const M = state.monthId, closed = M && isClosed(M), from = M ? (closed ? addMonths(M, 1) : M) : ownMonth();
  let n = 0, rebuild = false, ignored = false; const touched = new Set();
  for (const c of list) {
    if (!c.termEdits) continue;
    const o = state.ownersSaved[c.id] = Object.assign({}, H.ownerBook(state.ownersSaved)[c.id] || { id: c.id }, state.ownersSaved[c.id] || {});
    o.termsAt = o.termsAt || {};
    const okTerms = teamCan(c.byEmail, 'deal');
    for (const [a, e] of Object.entries(c.termEdits)) {
      if (!e || String(e.at || '') <= String(o.termsAt[a] || '')) continue;
      o.termsAt[a] = e.at;
      if (!okTerms) { ignored = true; continue; } // switched off: marked as seen, never applied
      const r = H.byAcc.get(a); if (!r) continue;
      const st = M ? [...state.statements.values()].find(x => x.acc.split('+').includes(a)) : null;
      const cur = st ? { deal: st.deal, mgmtPct: H.toNum(st.mgmtPct), fixed: H.toNum(st.fixed) } : { deal: H.resolveUnit(r, from, ctx()).deal, mgmtPct: H.toNum(H.resolveUnit(r, from, ctx()).mgmtPct), fixed: null };
      const patch = {}, said = [];
      if (e.deal && H.DEALS.includes(e.deal) && e.deal !== cur.deal) { Object.assign(patch, { deal: e.deal, dealConfirmed: true }); said.push('deal ' + e.deal); }
      if (e.mgmtPct != null && e.mgmtPct !== '' && Math.abs(H.toNum(e.mgmtPct) / 100 - cur.mgmtPct) > 1e-6) { patch.mgmtPct = H.toNum(e.mgmtPct) / 100; said.push('management fee ' + H.toNum(e.mgmtPct) + '%'); }
      if (e.fixed != null && e.fixed !== '' && (cur.fixed == null || Math.abs(H.toNum(e.fixed) - cur.fixed) > 0.004)) { patch.fixed = H.toNum(e.fixed); said.push('fixed amount ' + H.money(H.toNum(e.fixed))); }
      if (!said.length) continue;
      const by = c.byEmail || 'Accounts', label = r.property + ' ' + unitName(r);
      H.setTerms(state.overrides, a, patch, from);
      logOwner(c.id, `${H.monthLabel(from)} · ${label}: ${said.join(', ')} (set by ${by})`);
      n++;
      if (!st || closed) continue;
      // the open month's statement takes it straight away (back to review if it was approved or signed off)
      const whole = !st.parts || st.parts.length === 1;
      if (patch.deal && whole) applyDeal(st, patch.deal, by);
      else if (patch.deal) rebuild = true;
      if (whole || !st.parts) {
        if (patch.mgmtPct != null) st.mgmtPct = patch.mgmtPct;
        if (patch.fixed != null && H.isFixed(st.deal)) st.fixed = patch.fixed;
      } else { if (patch.mgmtPct != null) st.mgmtPct = patch.mgmtPct; if (patch.fixed != null) rebuild = true; }
      if (st.status !== 'draft' && !isClosed()) st.status = 'draft';
      logTo(st, `${label}: ${said.join(', ')}`, by);
      touch(st); touched.add(st);
      if (patch.deal) rebuild = true;
    }
  }
  if (!n) { if (ignored) { try { await state.store.saveOwners(state.ownersSaved); } catch (e) { /* next time */ } } return 0; }
  await state.store.saveOwners(state.ownersSaved);
  await state.store.saveOverrides(state.overrides);
  if (rebuild && M && !closed) { try { await reconcile(M); await syncExpIn(M, true); } catch (e) { /* next open */ } }
  toast(n === 1 ? 'Accounts changed the deal terms on 1 unit' : `Accounts changed the deal terms on ${n} units`);
  return n;
}
/* invoice details for the accounts Owners tab: the owner's company, plus what each building prints */
function contactInv(o, terms) {
  const blds = [...new Set(terms.map(t => (H.byAcc.get(t.acc) || {}).property).filter(Boolean))];
  const by = {};
  for (const b of blds) {
    const own = (o.entities || {})[b], reg = ([...H.byAcc.values()].find(r => r.property === b && r.entity) || {}).entity;
    const e = own && own.company ? own : reg && reg.company ? reg : null;
    by[b] = e ? { company: e.company || '', regNo: e.regNo || '', vatNo: e.vatNo || '' } : { company: '', regNo: '', vatNo: '' };
  }
  return { company: o.company || '', regNo: o.regNo || '', vatNo: o.vatNo || '', by };
}
async function applyInvEdits(list) {
  let n = 0;
  for (const c of list) {
    const q = c.invEdit; if (!q || !q.at) continue;
    if (!teamCan(c.byEmail, 'invoice')) continue; // the office copy below drops it
    const o = H.ownerBook(state.ownersSaved)[c.id]; if (!o || String(q.at) <= String(o.invAt || '')) continue;
    const by = Object.fromEntries(Object.entries(q.by || {}).filter(([b, e]) => e && e.company));
    state.ownersSaved[c.id] = Object.assign({}, o, state.ownersSaved[c.id] || {}, { company: String(q.company || '').trim(), regNo: String(q.regNo || '').trim(), vatNo: String(q.vatNo || '').trim(), entities: by, invAt: q.at });
    logOwner(c.id, `Invoice company details updated by ${c.byEmail || 'accounts'}`);
    n++;
  }
  if (!n) return 0;
  await state.store.saveOwners(state.ownersSaved);
  if (state.monthId && !isClosed(state.monthId)) { try { await reconcile(state.monthId); } catch (e) { /* next open */ } }
  toast(n === 1 ? 'Accounts updated one owner\'s invoice details' : `Accounts updated ${n} owners' invoice details`);
  return n;
}
/* accounts' onboarding requests (their own docs) and offboard requests (on an owner's doc) */
async function applyOwnerRequests(list) {
  const M = state.monthId, closed = M && isClosed(M), first = M ? (closed ? addMonths(M, 1) : M) : ownMonth();
  let n = 0, low = null; const said = [];
  for (const c of list) {
    if (c.request === 'onboard' && !teamCan(c.byEmail, 'onboard')) { try { await state.store.deleteContact(c.id); } catch (e) { /* next time */ } continue; }
    if (c.offboardReq && !c.request && !teamCan(c.byEmail, 'onboard')) continue; // the office copy below drops it
    if (c.request === 'onboard') {
      const name = String(c.name || '').trim(), by = c.byEmail || 'Accounts', from = c.from && c.from >= first ? c.from : first;
      // take the request off first, so a second office tab cannot apply it twice
      try { await state.store.deleteContact(c.id); } catch (e) { continue; }
      if (name) {
        const book = H.ownerBook(state.ownersSaved);
        let id = H.ownerSlug(name), i = 2; while (book[id]) id = H.ownerSlug(name) + '-' + i++;
        state.ownersSaved[id] = { id, name, email: String(c.email || '').trim(), company: '', phone: '', bank: '', notes: c.note ? 'Onboarding note: ' + c.note : '', split: '', archived: false, emailAt: c.at, onboard: { at: c.at, by, from, note: c.note || '' } };
        logOwner(id, `Owner onboarded by ${by}${c.note ? ': ' + c.note : ''}`);
        const patch = { ownerId: id, active: true, deal: H.DEALS.includes(c.deal) ? c.deal : 'Management', dealConfirmed: true };
        if (H.isFixed(patch.deal)) { if (c.fixed != null && c.fixed !== '') patch.fixed = H.toNum(c.fixed); }
        else if (patch.deal !== H.COMPANY) patch.mgmtPct = H.toNum(c.mgmtPct === '' || c.mgmtPct == null ? 20 : c.mgmtPct) / 100;
        const names = [];
        for (const a of c.units || []) {
          const r = H.byAcc.get(a); if (!r) continue;
          const prev = H.resolveUnit(r, from, ctx());
          if (prev.active && prev.ownerId && prev.ownerId !== id) logOwner(prev.ownerId, `${H.monthLabel(from)} · ${r.property} ${unitName(r)} moved to ${name}`);
          H.setTerms(state.overrides, a, patch, from); names.push(r.property + ' ' + unitName(r));
        }
        if (names.length) logOwner(id, `${H.monthLabel(from)} · ${names.join(', ')} added (${patch.deal}${patch.mgmtPct != null ? ' ' + H.round2(patch.mgmtPct * 100) + '%' : ''}, set by ${by})`);
        said.push(name + ' onboarded'); n++; if (!low || from < low) low = from;
      }
      continue;
    }
    const q = c.offboardReq; if (!q || !q.reason) continue;
    const o = H.ownerBook(state.ownersSaved)[c.id]; if (!o || o.archived || String(q.at || '') <= String((o.offboard || {}).at || '')) continue;
    const from = q.from && q.from >= first ? q.from : first;
    offboardOwner(c.id, String(q.reason).trim(), from, q.byEmail || 'Accounts');
    said.push(o.name + ' offboarded'); n++; if (!low || from < low) low = from;
  }
  if (!n) return 0;
  await saveOwnerData(low);
  toast('Accounts: ' + said.join(', '));
  return n;
}
const sameContact = (a, b) => (a.name || '') === (b.name || '') && (a.email || '') === (b.email || '')
  && JSON.stringify(a.splitEmails || {}) === JSON.stringify(b.splitEmails || {}) && JSON.stringify(a.coOwners || []) === JSON.stringify(b.coOwners || []) && JSON.stringify(a.units || []) === JSON.stringify(b.units || []) && JSON.stringify(a.terms || []) === JSON.stringify(b.terms || []) && JSON.stringify(a.offboard || null) === JSON.stringify(b.offboard || null) && !a.offboardReq && JSON.stringify(a.inv || null) === JSON.stringify(b.inv || null) && !a.invEdit;
async function syncContacts() {
  if (!state.store || !state.store.listContacts || state.role === 'accounts') return false;
  let list; try { list = await state.store.listContacts(); } catch (e) { return false; }
  const have = Object.fromEntries(list.map(c => [c.id, c]));
  // emails accounts changed after the office last did come into the owner profile
  let changed = false;
  const book0 = H.ownerBook(state.ownersSaved);
  for (const c of list) {
    const o = book0[c.id]; if (!o || c.by !== 'accounts' || String(c.at || '') <= String(o.emailAt || '')) continue;
    if (!teamCan(c.byEmail, 'owners') && !teamCan(c.byEmail, 'email')) continue; // put back by the office copy below
    const se = c.splitEmails || {};
    if ((c.email || '') === (o.email || '') && JSON.stringify(se) === JSON.stringify(o.splitEmails || {})) continue;
    state.ownersSaved[c.id] = Object.assign({}, o, state.ownersSaved[c.id] || {}, { email: c.email || '', splitEmails: se, emailAt: c.at });
    logOwner(c.id, `Statement email changed to ${c.email || 'none'} by ${c.byEmail || 'accounts'}`);
    changed = true;
  }
  if (changed) { try { await state.store.saveOwners(state.ownersSaved); } catch (e) { /* next time */ } }
  try { if (await applyContactTerms(list)) changed = true; } catch (e) { /* next time */ }
  try { if (await applyInvEdits(list)) changed = true; } catch (e) { /* next time */ }
  try { if (await applyOwnerRequests(list)) { changed = true; list = list.filter(c => !c.request); } } catch (e) { /* next time */ }
  const book = H.ownerBook(state.ownersSaved), units = contactUnits(), terms = contactTerms(), now = new Date().toISOString(), writes = [];
  for (const [id, o] of Object.entries(book)) {
    if (!units[id] && !(o.archived && o.offboard)) continue;
    const c = { id, name: o.name, email: o.email || '', splitEmails: o.splitEmails || {}, coOwners: H.parseSplit(o.split).map(p => p.name), units: units[id] || [], terms: terms[id] || [] };
    if (o.archived && o.offboard) c.offboard = o.offboard;
    c.inv = contactInv(o, terms[id] || []);
    // keep accounts' edits on the doc (their times say what is already applied)
    if (have[id] && have[id].termEdits) c.termEdits = have[id].termEdits;
    if (!have[id] || !sameContact(have[id], c)) writes.push(Object.assign(c, { at: now, by: 'office', byEmail: whoAmI() }));
  }
  for (let i = 0; i < writes.length; i += 8) { try { await Promise.all(writes.slice(i, i + 8).map(c => state.store.saveContact(c))); } catch (e) { break; } }
  return changed;
}

/* accounts: Owners tab, statement emails only */
async function accLoadContacts() {
  if (!accCan('owners') && !accCan('email')) { acc.contacts = []; return; }
  try { acc.contacts = state.store.listContacts ? (await state.store.listContacts()).sort((a, b) => (a.name || '').localeCompare(b.name || '')) : []; } catch (e) { acc.contacts = null; }
}
const badEmails = t => String(t || '').split(/[,;\s]+/).filter(Boolean).filter(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
const contactMissing = c => !emailList(c.email).length || (c.coOwners || []).some(n => !emailList((c.splitEmails || {})[n]).length);
const bldOf = u => (H.byAcc.get(u.acc) || {}).property || String(u.unit || '').replace(/\s+(Unit|Units|Rooms|All).*$/, '');
function accOwnersView() {
  if (acc.contacts == null) return `<div class="col"><div class="empty">The owner list is not switched on for this login yet. Ask the office to update the database rules.</div></div>`;
  const q = H.norm(acc.oq || '');
  const reqs = acc.contacts.filter(c => c.request), gone = acc.contacts.filter(c => !c.request && c.offboard).sort((a, b) => String(b.offboard.at).localeCompare(String(a.offboard.at)));
  const live = acc.contacts.filter(c => !c.request && (!c.offboard || (c.units || []).length));
  const list = live.filter(c => (!q || H.norm(c.name + ' ' + (c.units || []).join(' ') + ' ' + (c.email || '')).includes(q)) && (!acc.onlyMissing || contactMissing(c)));
  const missing = live.filter(contactMissing).length;
  const field = (id, key, val, label) => `<input class="ed wide" data-ac="${esc(id)}" data-ack="${esc(key)}" value="${esc(val || '')}" placeholder="owner@example.com" aria-label="${esc(label)}" autocomplete="off" inputmode="email">`;
  const termRows = (c, b) => (c.terms || []).filter(u => !b || bldOf(u) === b).map(u => { const e = (c.termEdits || {})[u.acc] || {}, deal = e.deal || u.deal, fixed = H.isFixed(deal);
    if (!accCan('deal')) return `<div class="acc-term"><span class="u">${esc(u.unit)}</span><span>${esc(deal)}${deal === H.COMPANY ? '' : fixed ? (u.season ? ` · peak ${H.money(u.season.peak)}, off-peak ${H.money(u.season.off)}` : u.fixed != null && u.fixed !== '' ? ' · ' + H.money(H.toNum(u.fixed)) : '') : u.mgmtPct != null && u.mgmtPct !== '' ? ' · ' + esc(u.mgmtPct) + '% fee' : ''}</span></div>`;
    return `<div class="acc-term"><span class="u">${esc(u.unit)}</span><select class="ed" data-at="${esc(c.id)}" data-atu="${esc(u.acc)}" data-atk="deal" aria-label="Deal for ${esc(u.unit)}">${H.DEALS.map(x => `<option ${x === deal ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      ${deal === H.COMPANY ? '' : fixed && u.season && !e.deal ? `<span class="saved">Peak ${H.money(u.season.peak)} (${esc(H.seasonText(u.season))}), off-peak ${H.money(u.season.off)}. The office sets these.</span>` : fixed ? `<label>Fixed R <input class="ed money" data-at="${esc(c.id)}" data-atu="${esc(u.acc)}" data-atk="fixed" value="${esc(e.fixed ?? u.fixed ?? '')}" inputmode="decimal" aria-label="Fixed amount for ${esc(u.unit)}"></label>`
        : `<label>Fee <input class="ed small" data-at="${esc(c.id)}" data-atu="${esc(u.acc)}" data-atk="mgmtPct" value="${esc(e.mgmtPct ?? u.mgmtPct ?? '')}" inputmode="decimal" aria-label="Management fee % for ${esc(u.unit)}"> %</label>`}</div>`; }).join('');
  const offState = c => c.offboard ? `<div><span class="chip warn">Leaving · no statements from ${esc(H.monthLabel(c.offboard.from))}</span></div>`
    : c.offboardReq ? `<div><span class="chip warn">Offboarding from ${esc(H.monthLabel(c.offboardReq.from))} · waiting for the office</span> <button class="btn link" data-acc-act="off-undo" data-id="${esc(c.id)}">Cancel</button></div>`
    : accCan('onboard') ? `<button class="btn link danger" data-acc-act="off" data-id="${esc(c.id)}">Offboard</button>` : '';
  const invBtn = c => c.inv && accCan('invoice') ? `<button class="btn link" data-acc-act="inv" data-id="${esc(c.id)}">Invoice details</button>${c.invEdit ? ' <span class="chip">waiting for the office</span>' : ''}` : '';
  const invForm = c => { if (!acc.inv || acc.inv.id !== c.id) return ''; const f = acc.inv;
    const box = (k, label, ph, b) => `<div class="fld"><label>${label}</label><input class="ed" data-inv="${b ? esc(b) + '|' : ''}${k}" value="${esc(b ? f.by[b][k] : f[k])}" placeholder="${esc(ph)}" autocomplete="off"></div>`;
    return `<tr class="acc-offrow"><td colspan="4"><div class="acc-onb"><b>Invoice details for ${esc(c.name)}</b>
      <p class="saved" style="margin:4px 0">Printed under the owner's name on their statements.</p>
      <div class="form">${box('company', 'Company name', 'e.g. Holdings (Pty) Ltd')}${box('regNo', 'Registration no.', '2018/123456/07')}${box('vatNo', 'VAT no.', '4123456789')}</div>
      ${Object.keys(f.by).length ? `<div class="subh">Company per building</div><p class="saved" style="margin:0 0 6px">Only when a building is owned by its own company. Leave empty to use the company above.</p>
        ${Object.keys(f.by).map(b => `<div class="ent-b"><b>${esc(b)}</b><div class="form">${box('company', 'Company name', 'Company', b)}${box('regNo', 'Registration no.', 'Reg no.', b)}${box('vatNo', 'VAT no.', 'VAT no.', b)}</div></div>`).join('')}` : ''}
      <div class="modal-act"><button class="btn" data-acc-act="inv-no">Cancel</button><button class="btn primary" data-acc-act="inv-yes">Save invoice details</button></div></div></td></tr>`; };
  const offForm = c => acc.off && acc.off.id === c.id && !c.offboardReq && !c.offboard ? `<tr class="acc-offrow"><td colspan="4"><div class="acc-onb">
      <b>Offboard ${esc(c.name)}</b>
      <div class="fld"><label for="aof-reason">Reason (required)</label><textarea class="ed" id="aof-reason" data-aof="reason" rows="2" placeholder="e.g. Sold the unit, moved to another agent, contract ended">${esc(acc.off.reason || '')}</textarea></div>
      <div class="fld"><label for="aof-from">No statements from</label>${accMonthSel('id="aof-from" data-aof="from"', acc.off.from)}<span class="help">${esc(H.monthLabel(addMonths(acc.off.from, -1)))} is their last statement.</span></div>
      ${acc.off.err ? `<div class="note bad">${esc(acc.off.err)}</div>` : ''}
      <div class="modal-act"><button class="btn" data-acc-act="off-no">Cancel</button><button class="btn danger" data-acc-act="off-yes">Offboard</button></div></div></td></tr>` : '';
  const ownerRow = (c, b) => `<tr><td><b>${esc(c.name)}</b>${(c.terms || []).length ? '' : `<div class="saved">${esc((c.units || []).slice(0, 4).join(', '))}${(c.units || []).length > 4 ? ` +${c.units.length - 4} more` : ''}</div>`}<div class="acc-offst">${offState(c)} ${invBtn(c)}</div></td>
      <td>${(c.terms || []).length ? termRows(c, b) : '<span class="saved">Shows once the office opens the site</span>'}</td>
      <td>${(c.coOwners || []).length ? (c.coOwners || []).map(n => `<div class="co-mail"><span class="saved">${esc(n)}</span>${field(c.id, 'se:' + n, (c.splitEmails || {})[n], 'Email for ' + n)}</div>`).join('') : field(c.id, 'email', c.email, 'Email for ' + c.name)}</td>
      <td class="r" style="white-space:nowrap"><span class="saved" data-acv="${esc(c.id)}">${badEmails(c.email).length ? 'Check the address' : ''}</span></td></tr>${offForm(c)}${invForm(c)}`;
  // By building: one heading per building, owners A to Z under it (an owner with units in several buildings shows under each)
  const sortBy = acc.osort || 'az', order = [...new Set([...H.byAcc.values()].map(r => r.property))];
  const groups = sortBy !== 'bld' ? [] : (() => { const m = new Map(); for (const c of list) { const bs = [...new Set((c.terms || []).map(bldOf))]; for (const b of bs.length ? bs : ['Not linked to a unit yet']) (m.get(b) || m.set(b, []).get(b)).push(c); }
    return [...m.entries()].sort((x, y) => (order.indexOf(x[0]) + 1 || 999) - (order.indexOf(y[0]) + 1 || 999)); })();
  return `<div class="stage-head"><div><h1>Owners</h1><p class="lead" style="margin:0">Each owner's statement email and, per unit, the deal and management fee (or fixed amount). Changes save as you type and go onto ${esc(H.monthLabel(acc.id || ''))}'s statements.</p></div>
    <div class="sum"><div><span class="k">Owners</span><span class="v num">${live.length}</span></div><div><span class="k">No email yet</span><span class="v num">${missing}</span></div>${accCan('onboard') ? '<button class="btn primary" data-acc-act="onb">+ Add owner</button>' : ''}</div></div>
  ${acc.onb && accCan('onboard') ? accOnbForm(live) : ''}
  ${reqs.length ? `<div class="note info" style="margin:0 0 12px"><b>Waiting for the office to set up</b>${reqs.map(r => `<div>${esc(r.name)} · ${esc((r.units || []).map(a => { const x = H.byAcc.get(a); return x ? x.property + ' ' + unitName(x) : a; }).join(', ') || 'no units yet')} · from ${esc(H.monthLabel(r.from))} <button class="btn link" data-acc-act="onb-undo" data-id="${esc(r.id)}">Cancel</button></div>`).join('')}<div class="saved">This happens the next time the office opens the site.</div></div>` : ''}
  <div class="mail-row" style="margin:0 0 12px"><input type="search" class="ed" id="acc-oq" placeholder="Find an owner or unit" value="${esc(acc.oq || '')}" style="min-width:260px" aria-label="Find an owner or unit">
    <label class="tick"><input type="checkbox" id="acc-om" ${acc.onlyMissing ? 'checked' : ''}> Only owners without an email</label>
    <span class="seg" role="group" aria-label="Sort owners">${[['az', 'A to Z'], ['bld', 'By building']].map(([k, l]) => `<button class="${sortBy === k ? 'on' : ''}" data-acc-act="osort" data-k="${k}" aria-pressed="${sortBy === k}">${l}</button>`).join('')}</span></div>
  ${list.length ? `<div class="table-wrap"><table class="t acc-own"><thead><tr><th>Owner</th><th>Deal and fee per unit</th><th>Statement email</th><th></th></tr></thead><tbody>
    ${sortBy === 'bld' ? groups.map(([b, cs]) => `<tr class="bgrp"><td colspan="4"><b>${esc(b)}</b> <span class="saved">${cs.length} ${cs.length === 1 ? 'owner' : 'owners'}</span></td></tr>${cs.map(c => ownerRow(c, b)).join('')}`).join('') : list.map(c => ownerRow(c, null)).join('')}
  </tbody></table></div>` : `<div class="col"><div class="empty">${acc.contacts.length ? 'No owners match.' : 'No owners yet. They appear once the office opens the site.'}</div></div>`}
  ${gone.length ? `<details class="acc-gone"${acc.goneOpen ? ' open' : ''}><summary>Offboarded owners (${gone.length})</summary><div class="table-wrap"><table class="t"><thead><tr><th>Owner</th><th>No statements from</th><th>Reason</th><th>By</th></tr></thead><tbody>
    ${gone.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(H.monthLabel(c.offboard.from))}</td><td>${esc(c.offboard.reason)}</td><td class="saved">${esc(c.offboard.by)} · ${esc(new Date(c.offboard.at).toLocaleDateString('en-ZA'))}</td></tr>`).join('')}
  </tbody></table></div></details>` : ''}`;
}
/* accounts: Bank details tab (switch 'bank'). Same store as the office's Bank payouts tab (config/payees);
   one row per owner per building for units paid out (Management / Fixed management), one per co-owner. */
function accBankRows() {
  const out = [];
  for (const c of acc.contacts || []) {
    if (c.request || c.offboard) continue;
    const by = new Map();
    for (const u of c.terms || []) { const deal = ((c.termEdits || {})[u.acc] || {}).deal || u.deal; if (!PAID_DEALS.includes(deal)) continue; const b = bldOf(u); (by.get(b) || by.set(b, []).get(b)).push(u); }
    for (const [b, us] of by) for (const share of (c.coOwners || []).length ? c.coOwners : ['']) {
      const accs = us.map(u => u.acc), s = { acc: accs.join('+'), building: b }, found = poPayees(s, share ? { name: share } : null);
      out.push({ key: c.id + '|' + b + '|' + share, c, b, us, accs, share, pid: found[0] && found[0].id, x: found[0] && found[0].x, more: found.length - 1 });
    }
  }
  const order = [...new Set([...H.byAcc.values()].map(r => r.property))];
  return out.sort((a, b) => (order.indexOf(a.b) + 1 || 999) - (order.indexOf(b.b) + 1 || 999) || a.c.name.localeCompare(b.c.name));
}
function accBankView() {
  if (acc.contacts == null || (state.po.cfg && state.po.err)) return `<div class="col"><div class="empty">Bank details are not switched on for this login yet. Ask the office to publish the new database rules.</div></div>`;
  if (!state.po.cfg) return `<div class="loading">Loading bank details…</div>`;
  const q = H.norm(acc.bq || ''), all = accBankRows(), missing = all.filter(r => !r.x).length;
  const rows = all.filter(r => (!q || H.norm(r.c.name + ' ' + r.share + ' ' + r.b + ' ' + r.us.map(u => u.unit).join(' ') + ' ' + (r.x ? r.x.name + ' ' + r.x.acct : '')).includes(q)) && (!acc.bMissing || !r.x));
  const blds = [...new Set(rows.map(r => r.b))];
  return `<div class="stage-head"><div><h1>Bank details</h1><p class="lead" style="margin:0">Where each owner's payout goes. The office uses these to make the bank payment files. Owners on Management and Fixed management only.</p></div>
    <div class="sum"><div><span class="k">Payouts</span><span class="v num">${all.length}</span></div><div><span class="k">No bank details</span><span class="v num">${missing}</span></div></div></div>
  <div class="mail-row" style="margin:0 0 12px"><input type="search" class="ed" id="acc-bq" placeholder="Find an owner, unit or account" value="${esc(acc.bq || '')}" style="min-width:260px" aria-label="Find an owner, unit or account">
    <label class="tick"><input type="checkbox" id="acc-bm" ${acc.bMissing ? 'checked' : ''}> Only owners without bank details</label></div>
  ${rows.length ? `<div class="table-wrap"><table class="t po-t"><thead><tr><th>Owner and units</th><th>Pay to</th><th>Statement descriptions</th><th>Paid from</th><th></th></tr></thead>
    ${blds.map(b => `<tbody><tr class="bgrp"><td colspan="5"><b>${esc(b)}</b></td></tr>${rows.filter(r => r.b === b).map(r => `<tr><td><b>${esc(r.share || r.c.name)}</b>${r.share ? ` <span class="saved">co-owner with ${esc(r.c.name)}</span>` : ''}<div class="hint">${esc(r.us.map(u => u.unit.replace(b + ' ', '')).join(', '))}</div>${r.x && r.x.other ? '<span class="chip">Paid another way</span>' : ''}${r.more > 0 ? ` <span class="chip warn" title="These units have ${r.more + 1} bank accounts on file">${r.more + 1} bank accounts</span>` : ''}</td>
      <td>${r.x ? `${esc(r.x.name)}<div class="hint num">${esc(r.x.acct)} · branch ${esc(r.x.branch)}</div>` : '<span class="chip warn">No bank details</span>'}</td>
      <td>${r.x ? `<div class="po-desc">${esc(r.x.my)}</div><div class="hint po-desc">${esc(r.x.ben)}</div>` : ''}</td>
      <td>${r.x ? esc(poAcct(r.x.from || poDefaultFrom(b)).name) : ''}</td>
      <td class="r"><button class="btn link" data-acc-act="bank-edit" data-k="${esc(r.key)}">${r.x ? 'Edit' : 'Add bank details'}</button></td></tr>`).join('')}</tbody>`).join('')}
  </table></div>` : `<div class="col"><div class="empty">${all.length ? 'No owners match.' : 'No owners yet. They appear once the office opens the site.'}</div></div>`}
  ${state.po.edit ? poEditDialog() : ''}`;
}
function accBankEdit(key) {
  const r = accBankRows().find(x => x.key === key); if (!r) return;
  const who = r.share || r.c.name, label = (poBuildingShort(r.b) + ' ' + r.us.map(u => u.unit.replace(r.b + ' ', '')).join('/')).trim(), from = (r.x && r.x.from) || poDefaultFrom(r.b), a = poAcct(from);
  state.po.edit = { key, pid: r.pid || null, accs: r.accs, share: r.share, title: who + ' · ' + label,
    f: r.x ? Object.assign({ sub: '', other: false }, r.x, { from }) : { name: who + ' - ' + label, acct: '', branch: '', sub: '', my: label + ' Payout', ben: a.ben || label + ' Payout', from, other: false } };
  accRender(); const n = $('#po-acct'); if (n && !r.x) n.focus();
}
function accMonthSel(attr, sel) {
  const base = acc.id || ownMonth(), opts = [0, 1, 2, 3].map(i => addMonths(base, i));
  return `<select class="ed wide" ${attr}>${opts.map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${esc(H.monthLabel(m))}</option>`).join('')}</select>`;
}
/* accounts: onboarding a new owner goes to the office as a request doc */
function accOnbForm(live) {
  const f = acc.onb, order = [...new Set([...H.byAcc.values()].map(r => r.property))], b = f.building || order[0];
  const holder = {}; for (const c of live) for (const t of c.terms || []) holder[t.acc] = c.name;
  const inB = [...H.byAcc.values()].filter(r => r.property === b).sort((x, y) => String(x.unit).localeCompare(String(y.unit), undefined, { numeric: true }));
  const fixed = H.isFixed(f.deal), taken = inB.filter(r => f.units.includes(r.acc) && holder[r.acc]);
  return `<div class="panel acc-onb" style="margin:0 0 14px"><div class="panel-h"><h2>Add a new owner</h2><button class="btn link" data-acc-act="onb-no">Close</button></div><div class="panel-b">
    <div class="form">
      <div class="fld"><label for="aon-name">Name on statement</label><input class="ed" id="aon-name" data-onb="name" value="${esc(f.name)}" autocomplete="off"></div>
      <div class="fld"><label for="aon-email">Statement email</label><input class="ed" id="aon-email" data-onb="email" value="${esc(f.email)}" placeholder="owner@example.com" inputmode="email" autocomplete="off"></div>
      <div class="fld"><label for="aon-b">Building</label><select class="ed wide" id="aon-b" data-onb="building">${order.map(x => `<option ${x === b ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div class="fld"><label for="aon-from">Statements from</label>${accMonthSel('id="aon-from" data-onb="from"', f.from)}</div>
    </div>
    <div class="subh">Units</div>
    <div class="units">${inB.map(r => { const on = f.units.includes(r.acc); return `<label class="unit-opt ${on ? 'on' : ''}"><input type="checkbox" data-onb-unit="${esc(r.acc)}" ${on ? 'checked' : ''}><span>${esc(unitName(r))}<small>${esc(holder[r.acc] || 'No owner')}</small></span></label>`; }).join('')}</div>
    ${taken.length ? `<div class="note">${taken.map(r => `${esc(unitName(r))} belongs to ${esc(holder[r.acc])}`).join('; ')}. ${taken.length === 1 ? 'It moves' : 'They move'} to the new owner from ${esc(H.monthLabel(f.from))}.</div>` : ''}
    <div class="form">
      <div class="fld"><label for="aon-deal">Deal</label><select class="ed wide" id="aon-deal" data-onb="deal">${H.DEALS.map(d => `<option ${d === f.deal ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      ${f.deal === H.COMPANY ? '' : fixed ? `<div class="fld"><label for="aon-fixed">Fixed amount per unit (R)</label><input class="ed" id="aon-fixed" data-onb="fixed" value="${esc(f.fixed)}" inputmode="decimal" placeholder="Leave empty to use the register"></div>`
        : `<div class="fld"><label for="aon-pct">Management fee %</label><input class="ed" id="aon-pct" data-onb="mgmtPct" value="${esc(f.mgmtPct)}" inputmode="decimal"></div>`}
      <div class="fld" style="grid-column:1/-1"><label for="aon-note">Note for the office (optional)</label><input class="ed" id="aon-note" data-onb="note" value="${esc(f.note)}" placeholder="e.g. Bought from …, signed on …" autocomplete="off"></div>
    </div>
    ${f.err ? `<div class="note bad">${esc(f.err)}</div>` : ''}
    <div class="modal-act"><button class="btn" data-acc-act="onb-no">Cancel</button><button class="btn primary" data-acc-act="onb-yes">Add owner</button></div></div></div>`;
}
async function accOwnerAct(a, t) {
  if (a === 'onb') { acc.onb = { name: '', email: '', building: null, units: [], deal: 'Management', mgmtPct: 20, fixed: '', note: '', from: acc.id || ownMonth() }; accRender(); const n = $('#aon-name'); if (n) n.focus(); return; }
  if (a === 'onb-no') { acc.onb = null; return accRender(); }
  if (a === 'onb-yes') {
    const f = acc.onb, name = f.name.trim();
    if (!name) { f.err = 'Type the owner\'s name.'; return accRender(); }
    if (!f.units.length) { f.err = 'Tick at least one unit.'; return accRender(); }
    if (badEmails(f.email).length) { f.err = 'Check the email address.'; return accRender(); }
    const at = new Date().toISOString(), id = 'req-' + H.ownerSlug(name) + '-' + Date.now().toString(36);
    const doc = { id, request: 'onboard', name, email: f.email.trim(), units: f.units.slice(), deal: f.deal, mgmtPct: f.mgmtPct === '' ? null : H.toNum(f.mgmtPct), fixed: f.fixed === '' ? null : H.toNum(f.fixed), note: f.note.trim(), from: f.from, at, by: 'accounts', byEmail: whoAmI() };
    try { await state.store.saveContact(doc); } catch (e) { return toast('Could not save. Check your connection.'); }
    acc.contacts.push(doc); acc.onb = null; accRender(); return toast(name + ' sent to the office to set up');
  }
  if (a === 'onb-undo') {
    try { await state.store.deleteContact(t.dataset.id); } catch (e) { return toast('Could not cancel. Check your connection.'); }
    acc.contacts = acc.contacts.filter(c => c.id !== t.dataset.id); accRender(); return toast('Request cancelled');
  }
  if (a === 'inv') { const c = (acc.contacts || []).find(x => x.id === t.dataset.id); if (!c) return; const src = c.invEdit || c.inv; acc.inv = { id: c.id, company: src.company || '', regNo: src.regNo || '', vatNo: src.vatNo || '', by: JSON.parse(JSON.stringify(Object.assign({}, c.inv.by, src.by || {}))) }; return accRender(); }
  if (a === 'inv-no') { acc.inv = null; return accRender(); }
  if (a === 'inv-yes') {
    const c = (acc.contacts || []).find(x => x.id === (acc.inv || {}).id); if (!c) return;
    const { company, regNo, vatNo, by } = acc.inv;
    c.invEdit = { company: company.trim(), regNo: regNo.trim(), vatNo: vatNo.trim(), by, at: new Date().toISOString() };
    Object.assign(c, { at: c.invEdit.at, by: 'accounts', byEmail: whoAmI() });
    try { await state.store.saveContact(c); } catch (e) { return toast('Could not save. Check your connection.'); }
    acc.inv = null; accRender(); return toast('Saved. It goes onto the statements the next time the office opens the site.');
  }
  if (a === 'off') { acc.off = { id: t.dataset.id, reason: '', from: addMonths(acc.id || ownMonth(), 1) }; accRender(); const r = $('#aof-reason'); if (r) r.focus(); return; }
  if (a === 'off-no') { acc.off = null; return accRender(); }
  const c = (acc.contacts || []).find(x => x.id === (a === 'off-yes' ? (acc.off || {}).id : t.dataset.id)); if (!c) return;
  if (a === 'off-yes') {
    const reason = String(acc.off.reason || '').trim();
    if (reason.length < 3) { acc.off.err = 'Give a reason for offboarding.'; return accRender(); }
    c.offboardReq = { reason, from: acc.off.from, at: new Date().toISOString(), byEmail: whoAmI() };
  } else if (a === 'off-undo') delete c.offboardReq;
  Object.assign(c, { at: new Date().toISOString(), by: 'accounts', byEmail: whoAmI() });
  try { await state.store.saveContact(c); } catch (e) { return toast('Could not save. Check your connection.'); }
  acc.off = null; accRender(); return toast(a === 'off-yes' ? c.name + ' will be offboarded the next time the office opens the site' : 'Offboarding cancelled');
}
function accTermEdit(el) {
  const c = (acc.contacts || []).find(x => x.id === el.dataset.at); if (!c) return;
  const a = el.dataset.atu, k = el.dataset.atk, u = (c.terms || []).find(x => x.acc === a) || {};
  const e = Object.assign({ deal: u.deal }, (c.termEdits || {})[a]);
  e[k] = k === 'deal' ? el.value : (el.value.trim() === '' ? null : H.toNum(el.value));
  e.at = new Date().toISOString();
  c.termEdits = Object.assign({}, c.termEdits, { [a]: e });
  accContactSave(c.id);
  if (k === 'deal') accRender(); // fee or fixed amount box follows the deal
}
const accContactSave = (() => { const tm = {}; return id => { clearTimeout(tm[id]); const el = document.querySelector(`[data-acv="${CSS.escape(id)}"]`); if (el) el.textContent = 'Saving…';
  tm[id] = setTimeout(async () => { const c = acc.contacts.find(x => x.id === id); if (!c) return; c.at = new Date().toISOString(); c.by = 'accounts'; c.byEmail = whoAmI();
    const bad = badEmails(c.email).concat(...Object.values(c.splitEmails || {}).map(badEmails));
    try { await state.store.saveContact(c); const e = document.querySelector(`[data-acv="${CSS.escape(id)}"]`); if (e) e.textContent = bad.length ? `Saved, but check: ${bad.join(', ')}` : 'Saved'; }
    catch (x) { toast('Could not save. Check your connection.'); } }, 700); }; })();

/* ------------------------------------------------------------------ team
   Who can sign in, and what each accounts login may do. Each person is a plain
   doc at team/{email} (plain fields, so the database rules can read them too):
   { email, name, role: 'accounts' | 'office', active, perms: { expenses: true, ... } }.
   No doc yet means everything on, the same as before the Team screen existed.
   The rules check these on every read and write. Changes that ride inside a saved
   doc (a deal change on an expenses doc, say) are also checked when the office takes
   them in, so a switched-off change is thrown away rather than applied. */
const PERMS = [
  ['expenses', 'Expenses', 'Type each unit\'s expenses for the month'],
  ['deal', 'Deal type and fee', 'Change a unit\'s deal type, management fee or fixed amount'],
  ['changeovers', 'Changeover fees', 'Switch changeover fees on or off and type the number of changeovers'],
  ['final', 'Final statements', 'See and download signed-off owner statements (Final tab)'],
  ['email', 'Email owners', 'Send, schedule and resend statements, and fix an owner\'s address there'],
  ['owners', 'Owners list', 'See owners, their units and statement emails, and edit the emails (Owners tab)'],
  ['onboard', 'Add and offboard owners', 'Send the office a new owner to set up, or an owner to offboard'],
  ['invoice', 'Invoice details', 'Edit the company, registration and VAT numbers printed on statements'],
  ['bank', 'Bank details', 'See, add and edit owners\' bank details for payouts (Bank details tab)'],
];
const PERM_NEEDS = { email: 'final', onboard: 'owners', invoice: 'owners', bank: 'owners' };
// bank account numbers are sensitive: off until the office ticks it (every other switch starts on)
const PERM_OFF = ['bank'];
const PERM_LABEL = Object.fromEntries(PERMS.map(p => [p[0], p[1]]));
// in the database rules by name: always full access, never switched off from here
const OFFICE_FIXED = ['josh@thehappyhomeza.com', 'john@thehappyhomeza.com'];
const TEAM_DEFAULT = { 'layla@thehappyhomeza.com': { email: 'layla@thehappyhomeza.com', name: 'Layla', role: 'accounts', active: true } };
const allPerms = () => Object.fromEntries(PERMS.map(p => [p[0], !PERM_OFF.includes(p[0])]));
const permsOf = m => Object.assign(allPerms(), (m && m.perms) || {});
const permOk = (m, p) => { if (!m) return true; if (m.active === false) return false; if (m.role === 'office') return true; const x = permsOf(m); return x[p] !== false && (!PERM_NEEDS[p] || x[PERM_NEEDS[p]] !== false); };
const lc = e => String(e || '').trim().toLowerCase();
// office side: may the person who saved this change make it?
const teamCan = (email, p) => permOk((state.team || {})[lc(email)], p);
// accounts side: what this screen shows (in a preview, the person being previewed)
const accCan = p => permOk(acc.member, p);
const memberName = m => (m && m.name) || (m && m.email ? m.email.split('@')[0].replace(/^./, c => c.toUpperCase()) : 'Accounts');
function teamList() {
  const all = Object.assign({}, TEAM_DEFAULT, state.team || {});
  for (const e of OFFICE_FIXED) if (!all[e]) all[e] = { email: e, role: 'office', active: true, fixed: true };
  return Object.values(all).sort((a, b) => (a.role === 'office') - (b.role === 'office') || memberName(a).localeCompare(memberName(b)));
}
async function loadTeam() {
  if (!FB.db || !FB.db.fs) { state.team = {}; return state.team; }
  try { const q = await FB.db.fs.collection('team').get(); state.team = Object.fromEntries(q.docs.map(d => [d.id, Object.assign({ email: d.id }, d.data())])); }
  catch (e) { state.team = state.team || {}; }
  return state.team;
}
async function saveMember(m) {
  const doc = { email: lc(m.email), name: String(m.name || '').trim(), role: m.role === 'office' ? 'office' : 'accounts', active: m.active !== false, perms: permsOf(m), at: new Date().toISOString(), by: FB.user ? FB.user.email : '' };
  await FB.db.fs.collection('team').doc(doc.email).set(doc);
  state.team = Object.assign({}, state.team || {}, { [doc.email]: doc });
  if (acc.member && lc(acc.member.email) === doc.email) acc.member = doc;
  return doc;
}
// A new person's Firebase login, made on a second connection so the office stays signed in.
async function createLogin(email, pin) {
  let app2; try { app2 = firebase.app('team'); } catch (e) { app2 = firebase.initializeApp(window.FIREBASE_CONFIG, 'team'); if (window.FIREBASE_EMULATOR) app2.auth().useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); }
  const au = app2.auth();
  try { await au.createUserWithEmailAndPassword(email, pinPassword(pin)); return 'made'; }
  catch (e) { if (/email-already-in-use/.test(e.code || '')) return 'exists'; throw e; }
  finally { try { await au.signOut(); } catch (e) { /* fine */ } }
}
const PREVIEW_KEY = 'cch-preview';
function previewAs(email) { try { sessionStorage.setItem(PREVIEW_KEY, lc(email)); } catch (e) { return toast('This browser blocked the preview. Allow site data and try again.'); } location.reload(); }
function previewExit() { try { sessionStorage.removeItem(PREVIEW_KEY); } catch (e) { /* fine */ } location.reload(); }
function previewWanted() { try { return sessionStorage.getItem(PREVIEW_KEY) || ''; } catch (e) { return ''; } }
const PREVIEW_MSG = 'Preview only: nothing is saved. Sign in as them to make this change.';
// Reads go through as normal; anything that would save is stopped.
function PreviewStore(inner) {
  const out = {};
  for (const k of Object.keys(inner)) out[k] = typeof inner[k] === 'function' && /^(save|delete|ask)/.test(k) ? async () => { toast(PREVIEW_MSG); } : inner[k];
  return out;
}
// the switches for one person, used on the Team tab and in the preview bar
function permSwitches(m) {
  const p = permsOf(m), off = m.active === false;
  return `<div class="perm-grid">${PERMS.map(([k, l, help]) => { const need = PERM_NEEDS[k], blocked = need && p[need] === false;
    return `<label class="perm${p[k] && !blocked && !off ? ' on' : ''}${blocked || off ? ' dim' : ''}"><input type="checkbox" data-tp="${esc(m.email)}" data-tk="${k}" ${p[k] ? 'checked' : ''} ${off ? 'disabled' : ''}>
      <span><b>${esc(l)}</b><small>${esc(help)}${blocked ? ` · needs ${esc(PERM_LABEL[need])}` : ''}</small></span></label>`; }).join('')}</div>`;
}
function teamView() {
  if (!FB.on) return `<h1>Team</h1><div class="col"><div class="empty">The Team screen works on the online site (Netlify), where everyone signs in.</div></div>`;
  const list = teamList(), f = state.teamAdd;
  return `<div class="stage-head"><div><h1>Team</h1><p class="lead" style="margin:0">Who can sign in and what they can do. Switches save straight away and apply on their next click. Use View as to see their screen exactly as they do.</p></div>
    <div class="sum"><button class="btn primary" data-act="team-add">+ Add team member</button></div></div>
  ${f ? teamAddForm(f) : ''}
  <div class="team">${list.map(m => { const office = m.role === 'office', off = m.active === false;
    return `<div class="panel team-card${off ? ' off' : ''}"><div class="panel-h"><div><h2>${esc(memberName(m))}${office ? ' <span class="chip">Office · everything</span>' : ' <span class="chip">Accounts</span>'}${off ? ' <span class="chip bad">No access</span>' : ''}</h2><div class="saved">${esc(m.email)}${m.at ? ` · changed ${esc(new Date(m.at).toLocaleDateString('en-ZA'))}${m.by ? ' by ' + esc(m.by.split('@')[0]) : ''}` : ''}</div></div>
      <div class="own-act">${!office && !off ? `<button class="btn" data-act="team-view" data-email="${esc(m.email)}">View as ${esc(memberName(m))}</button>` : ''}
        ${m.fixed ? '<span class="saved">Set in the database rules</span>' : `<button class="btn link${off ? '' : ' danger'}" data-act="team-active" data-email="${esc(m.email)}">${off ? 'Give access again' : 'Turn off access'}</button>`}</div></div>
      ${office ? '' : `<div class="panel-b">${permSwitches(m)}</div>`}</div>`; }).join('')}</div>
  <div class="note info" style="margin-top:14px">The switches are checked by the database itself, not just hidden on screen. They need the updated database rules (Firebase console, Firestore, Rules) to be published once.</div>`;
}
function teamAddForm(f) {
  return `<div class="panel" style="margin:0 0 14px"><div class="panel-h"><h2>Add a team member</h2><button class="btn link" data-act="team-add-no">Close</button></div><div class="panel-b">
    <div class="form">
      <div class="fld"><label for="tm-name">Name</label><input class="ed" id="tm-name" data-tm="name" value="${esc(f.name)}" autocomplete="off"></div>
      <div class="fld"><label for="tm-email">Email</label><input class="ed" id="tm-email" data-tm="email" value="${esc(f.email)}" inputmode="email" autocomplete="off" placeholder="name@thehappyhomeza.com"></div>
      <div class="fld"><label for="tm-role">Access</label><select class="ed wide" id="tm-role" data-tm="role"><option value="accounts" ${f.role !== 'office' ? 'selected' : ''}>Accounts: only what you switch on</option><option value="office" ${f.role === 'office' ? 'selected' : ''}>Office: everything, like you</option></select></div>
      <div class="fld"><label for="tm-pin">Their PIN</label><input class="ed" id="tm-pin" data-tm="pin" value="${esc(f.pin)}" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="4 to 8 digits"><span class="help">Use one nobody else has.</span></div>
    </div>
    ${f.role !== 'office' ? `<div class="subh">What they can do</div>${permSwitches(Object.assign({ email: '__new' }, f))}` : ''}
    <div class="note info" style="margin:0">The first time, they click "Sign in with email instead" and type their email and this PIN. After that the PIN on its own works on that device.</div>
    ${f.err ? `<div class="note bad">${esc(f.err)}</div>` : ''}
    <div class="modal-act"><button class="btn" data-act="team-add-no">Cancel</button><button class="btn primary" data-act="team-add-yes" ${f.busy ? 'disabled' : ''}>${f.busy ? 'Adding…' : 'Add'}</button></div></div></div>`;
}
// the bar on top of a preview: who it is, and their switches to change on the spot
function previewBar() {
  const m = acc.member; if (!state.preview || !m) return '';
  return `<div class="pv-bar"><div class="pv-row"><span><b>Viewing as ${esc(memberName(m))}</b> · this is exactly what their login shows. Nothing you change here is saved.</span>
    <span class="pv-act"><button class="btn" data-act="team-pv-perms" aria-expanded="${!!acc.pvOpen}">${acc.pvOpen ? 'Hide permissions' : 'Change permissions'}</button><button class="btn primary" data-act="team-pv-exit">Back to office</button></span></div>
    ${acc.pvOpen ? `<div class="pv-perms">${permSwitches(m)}</div>` : ''}</div>`;
}
async function teamAction(act, t) {
  const email = t.dataset.email;
  if (act === 'team-view') return previewAs(email);
  if (act === 'team-pv-exit') return previewExit();
  if (act === 'team-pv-perms') { acc.pvOpen = !acc.pvOpen; return accRender(); }
  if (act === 'team-add') { state.teamAdd = { name: '', email: '', role: 'accounts', pin: '', perms: allPerms() }; render(); const n = $('#tm-name'); if (n) n.focus(); return; }
  if (act === 'team-add-no') { state.teamAdd = null; return render(); }
  if (act === 'team-active') {
    const m = teamList().find(x => x.email === email); if (!m || m.fixed) return;
    try { await saveMember(Object.assign({}, m, { active: m.active === false })); } catch (e) { return toast('Could not save. Publish the new database rules first.'); }
    render(); return toast(m.active === false ? `${memberName(m)} can sign in again` : `${memberName(m)} can no longer see anything`);
  }
  if (act === 'team-add-yes') {
    const f = state.teamAdd; if (!f || f.busy) return;
    const e = lc(f.email);
    f.err = !f.name.trim() ? 'Type their name.' : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? 'Check the email address.' : (state.team || {})[e] || TEAM_DEFAULT[e] || OFFICE_FIXED.includes(e) ? 'This person is already on the team.' : !/^\d{4,8}$/.test(f.pin) ? 'The PIN must be 4 to 8 digits.' : '';
    if (f.err) return render();
    f.busy = true; render();
    try {
      const made = await createLogin(e, f.pin);
      await saveMember({ email: e, name: f.name, role: f.role, active: true, perms: f.perms });
      state.teamAdd = null; render();
      toast(made === 'exists' ? `${f.name} added. They already had a login, so their old password or PIN stays.` : `${f.name} added. Their PIN is ${f.pin}.`);
    } catch (x) { f.busy = false; f.err = /weak-password/.test(x.code || '') ? 'Pick a longer PIN.' : /permission/.test(x.code || x.message || '') ? 'Could not save. Publish the new database rules first.' : 'Could not add them: ' + (x.message || x.code || x); render(); }
  }
}
async function setPerm(email, k, on) {
  if (email === '__new') { const f = state.teamAdd; if (f) { f.perms = Object.assign(allPerms(), f.perms, { [k]: on }); render(); } return; }
  const m = teamList().find(x => x.email === email); if (!m) return;
  try { await saveMember(Object.assign({}, m, { perms: Object.assign(permsOf(m), { [k]: on }) })); }
  catch (e) { toast('Could not save. Publish the new database rules first.'); return state.preview ? accRender() : render(); }
  toast(`${PERM_LABEL[k]} ${on ? 'on' : 'off'} for ${memberName(m)}`);
  if (state.preview) await accApplyPerms(); else render();
}
document.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.tp) return setPerm(d.tp, d.tk, e.target.checked);
  if (d.tm && state.teamAdd) { state.teamAdd[d.tm] = e.target.value; if (d.tm === 'role') render(); }
});
document.addEventListener('input', e => { const d = e.target.dataset || {}; if (d.tm && state.teamAdd && e.target.tagName !== 'SELECT') { state.teamAdd[d.tm] = e.target.value; if (state.teamAdd.err) { state.teamAdd.err = ''; } } });

/* ---- accounts: quick add, gaps check, expenses sheet upload, notices to the office */
const itemLabels = d => ((d && d.items) || []).filter(i => H.toNum(i.amount)).map(i => String(i.label).trim()).filter(Boolean);
// What looks missing on a unit that goes to an owner: nothing at all, or a line it had last month.
// Anything left off an owner's unit is paid by the company, so these are flagged.
function accGaps(u) {
  if (!toOwner(u)) return null;
  const now = itemLabels(acc.docs[u.acc]), was = itemLabels((acc.prevDocs || {})[u.acc]);
  const have = new Set(now.map(H.norm)), miss = [...new Set(was.filter(l => !have.has(H.norm(l))))];
  if (!now.length) return { none: true, miss };
  return miss.length ? { none: false, miss } : null;
}
const gapText = g => g.none ? (g.miss.length ? `No expenses yet · last month had ${g.miss.join(', ')}` : 'No expenses yet') : `Missing vs last month: ${g.miss.join(', ')}`;
async function accLoadPrev() {
  const p = addMonths(acc.id, -1); acc.prevDocs = {};
  if (!acc.months.some(m => m.id === p)) return;
  try { acc.prevDocs = Object.fromEntries((await state.store.getExpUnits(p)).map(d => [d.acc, d])); } catch (e) { acc.prevDocs = {}; }
}
const qaUnitText = u => `${u.building} ${u.unit || ''} · ${u.owner || 'no owner'}`.replace(/\s+·/, ' ·');
function qaFind(v, units) {
  const exact = units.find(u => qaUnitText(u) === v); if (exact) return exact;
  const q = H.norm(v); if (!q) return null;
  const hits = units.filter(u => H.norm(u.building + ' ' + u.unit + ' ' + u.owner).includes(q) || H.norm(u.building + u.unit) === q.replace(/\s/g, ''));
  return hits.length === 1 ? hits[0] : null;
}
function quickAddHtml(units) {
  const f = acc.qa || (acc.qa = { unit: '', label: '', amt: '' });
  const labels = [...new Set(H.STD.map(x => x[1]).concat(...Object.values(acc.prevDocs || {}).map(itemLabels), ...Object.values(acc.docs || {}).map(itemLabels)))].sort();
  return `<div class="qa panel"><b>Quick add</b>
    <input class="ed" id="qa-unit" list="qa-units" placeholder="Unit or owner, e.g. WEX 819" value="${esc(f.unit)}" autocomplete="off" aria-label="Unit">
    <datalist id="qa-units">${units.map(u => `<option value="${esc(qaUnitText(u))}">`).join('')}</datalist>
    <input class="ed" id="qa-label" list="qa-labels" placeholder="Expense, e.g. Electricity" value="${esc(f.label)}" autocomplete="off" aria-label="Expense">
    <datalist id="qa-labels">${labels.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
    <span class="qa-amt">R <input class="ed money" id="qa-amt" placeholder="0.00" value="${esc(f.amt)}" inputmode="decimal" aria-label="Amount"></span>
    <button class="btn primary" data-acc-act="qa-add">Add</button>
    ${f.err ? `<span class="warn-t">${esc(f.err)}</span>` : '<span class="saved">Press Enter to add. The unit stays picked for the next one.</span>'}</div>`;
}
function qaAdd(units) {
  const f = acc.qa; if (!f) return;
  const u = qaFind(f.unit, units), amt = H.toNum(f.amt), label = String(f.label || '').trim();
  f.err = !u ? (f.unit ? 'Pick one unit from the list' : 'Type a unit first') : !label ? 'Type what the expense is' : !amt ? 'Type the amount' : '';
  if (f.err) { accRender(); return $(!u ? '#qa-unit' : !label ? '#qa-label' : '#qa-amt').focus(); }
  const d = accDoc(u.acc); d.items.push({ label, amount: amt }); accSave(u.acc);
  f.unit = qaUnitText(u); f.label = ''; f.amt = '';
  acc.b = u.building; acc.u = u.acc; acc.q = '';
  accRender(); const l = $('#qa-label'); if (l) l.focus();
  toast(`${label} ${H.money(amt)} added to ${u.building} ${accUnitName(u)}`);
}
/* the expenses sheet, same file as the office uploads, put onto this or next month */
function accUpMonths() {
  const open = acc.months.filter(m => !m.closed).map(m => m.id), next = acc.months.length ? addMonths(acc.months[0].id, 1) : ownMonth();
  return [...new Set(open.concat(next))].sort();
}
function accUpUnits(id) {
  const m = acc.months.find(x => x.id === id) || acc.months[0];
  return (m && m.units) || [];
}
async function accReadSheet(file) {
  acc.up = { busy: true, file: file.name }; accRender();
  try {
    const rows = await H.readExpenses(file);
    if (!rows.length) throw new Error('No units were found in it.');
    const ms = accUpMonths();
    acc.up = { file: file.name, rows, month: ms.includes(acc.id) ? acc.id : ms[ms.length - 1] };
    await accUpDocs();
  } catch (e) { acc.up = null; toast(file.name + ': ' + (e.message || 'could not be read')); }
  accRender();
}
async function accUpDocs() {
  const up = acc.up; if (!up) return;
  if (up.month === acc.id) { up.docs = acc.docs; return; }
  try { up.docs = Object.fromEntries((await state.store.getExpUnits(up.month)).map(d => [d.acc, d])); } catch (e) { up.docs = {}; }
}
function accUpPlan() {
  const up = acc.up, units = accUpUnits(up.month), byA = new Map(units.map(u => [u.acc, u]));
  const ok = [], notOn = [], unknown = [];
  for (const r of up.rows) {
    if (!r.items.length && !r.total) continue;
    if (!r.acc) { unknown.push(r); continue; }
    const u = byA.get(r.acc); if (!u) { notOn.push(r); continue; }
    const had = itemLabels((up.docs || {})[u.acc]).length ? ((up.docs || {})[u.acc].items || []).reduce((t, i) => t + H.toNum(i.amount), 0) : 0;
    ok.push({ r, u, total: r.items.reduce((t, i) => t + H.toNum(i.amount), 0), had });
  }
  return { ok, notOn, unknown, total: ok.reduce((t, x) => t + x.total, 0) };
}
function accUploadPanel() {
  const up = acc.up; if (!up) return '';
  if (up.busy) return `<div class="panel" style="margin:0 0 14px"><div class="panel-b">Reading ${esc(up.file)}…</div></div>`;
  const p = accUpPlan(), ms = accUpMonths(), started = acc.months.some(m => m.id === up.month), repl = p.ok.filter(x => x.had).length;
  return `<div class="panel" style="margin:0 0 14px"><div class="panel-h"><h2>Expenses sheet · ${esc(up.file)}</h2><button class="btn link" data-acc-act="up-no">Close</button></div><div class="panel-b">
    <div class="fld"><label for="up-month">Put these on</label><select class="ed wide" id="up-month">${ms.map(m => `<option value="${m}" ${m === up.month ? 'selected' : ''}>${esc(H.monthLabel(m))}${acc.months.some(x => x.id === m) ? '' : ' (not started yet)'}</option>`).join('')}</select>
      ${started ? '' : `<span class="help">The office hasn't started ${esc(H.monthLabel(up.month))} yet. Your expenses wait there and go onto the statements when they do.</span>`}</div>
    <p style="margin:0"><b>${p.ok.length} units</b> matched, total <b class="num">${H.money(p.total)}</b>.${repl ? ` ${repl} of them already have expenses typed in. The sheet replaces those.` : ''}</p>
    ${p.unknown.length ? `<div class="note">Not matched to a unit, so left out (${p.unknown.length}): ${esc(p.unknown.map(r => r.label).join(', '))}. Type these in by hand if they belong to an owner.</div>` : ''}
    ${p.notOn.length ? `<div class="note">On the sheet but not on ${esc(H.monthLabel(up.month))}'s statements (${p.notOn.length}): ${esc(p.notOn.map(r => r.label).join(', '))}.</div>` : ''}
    <details><summary>See every unit (${p.ok.length})</summary><div class="table-wrap"><table class="t"><thead><tr><th>Unit</th><th>Owner</th><th>Expenses</th><th class="r">Total</th></tr></thead><tbody>
      ${p.ok.map(x => `<tr><td>${esc(x.u.building)} ${esc(accUnitName(x.u))}</td><td>${esc(x.u.owner || '')}</td><td class="saved">${esc(x.r.items.map(i => i.label + ' ' + H.money(i.amount)).join(', '))}${x.had ? ` <span class="chip warn">replaces ${H.money(x.had)}</span>` : ''}</td><td class="r num">${H.money(x.total)}</td></tr>`).join('')}
    </tbody></table></div></details>
    <div class="modal-act"><button class="btn" data-acc-act="up-no">Cancel</button><button class="btn primary" data-acc-act="up-yes" ${p.ok.length ? '' : 'disabled'}>Put expenses on ${p.ok.length} units</button></div></div></div>`;
}
async function accUpSave() {
  const up = acc.up; if (!up || up.saving) return;
  const p = accUpPlan(), id = up.month, now = new Date().toISOString(), me = whoAmI();
  if (state.preview) { acc.up = null; accRender(); return toast(PREVIEW_MSG); }
  up.saving = true;
  try {
    if (!acc.months.some(m => m.id === id)) { // a month the office hasn't started: same units as the latest month
      const meta = { id, label: H.monthLabel(id), closed: false, units: accUpUnits(id).map(u => Object.assign({}, u)), by: 'accounts' };
      await state.store.saveExpMonth(meta); acc.months = [meta].concat(acc.months).sort((a, b) => b.id.localeCompare(a.id));
    }
    const docs = p.ok.map(x => Object.assign({}, x.u, (up.docs || {})[x.u.acc] || {}, { items: x.r.items.map(i => ({ label: i.label, amount: H.toNum(i.amount) })), sheet: up.file, at: now, by: 'accounts', byEmail: me }));
    for (let i = 0; i < docs.length; i += 6) await Promise.all(docs.slice(i, i + 6).map(d => state.store.saveExpUnit(id, d)));
    try { await accNotify('expenses-upload', { month: id, file: up.file, units: docs.length, total: H.round2(p.total), left: p.unknown.length + p.notOn.length }); } catch (e) { /* saved; the office just isn't told */ }
  } catch (e) { up.saving = false; return toast('Could not save. Check your connection and try again.'); }
  acc.up = null; acc.onlyGaps = false;
  await accOpen(id);
  toast(`Expenses put on ${p.ok.length} units for ${H.monthLabel(id)}. The office has been told. Check them below.`);
}
// a note for the office's screen (Layla uploaded a sheet, or says the month's expenses are done)
async function accNotify(kind, extra) {
  if (state.preview || !FB.db || !FB.db.fs || !FB.user) return;
  const at = new Date().toISOString();
  await FB.db.fs.collection('notices').doc(at.replace(/[:.]/g, '-') + '_' + kind).set(Object.assign({ kind, at, byEmail: lc(FB.user.email), name: memberName(acc.member || { email: FB.user.email }), seen: false }, extra));
}
async function accDone(force) {
  const units = ((acc.meta && acc.meta.units) || []).map(u => Object.assign({}, u, { deal: accDealOf(u) })), gaps = units.filter(accGaps).length;
  if (gaps && !force) { acc.doneAsk = true; return accRender(); }
  acc.doneAsk = false;
  if (state.preview) { accRender(); return toast(PREVIEW_MSG); }
  try { await accNotify('expenses-done', { month: acc.id, gaps, units: units.filter(toOwner).length }); } catch (e) { return toast('Could not send. Check your connection.'); }
  accRender(); toast(`The office now sees that ${H.monthLabel(acc.id)} expenses are done`);
}
/* office: what accounts has told us */
async function loadNotices() {
  if (!FB.db || !FB.db.fs) { state.notices = []; return; }
  try { const q = await FB.db.fs.collection('notices').where('seen', '==', false).get(); state.notices = q.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(b.at).localeCompare(String(a.at))); }
  catch (e) { state.notices = state.notices || []; }
}
function noticesHtml() {
  const list = state.notices || []; if (!list.length) return '';
  const when = iso => new Date(iso).toLocaleString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="notice-wrap">${list.slice(0, 6).map(n => `<div class="notice-bar"><span>${n.kind === 'expenses-upload'
      ? `<b>${esc(n.name)} uploaded the expenses sheet for ${esc(H.monthLabel(n.month))}</b> (${esc(n.file)}): ${n.units} units, <span class="num">${H.money(n.total)}</span>${n.left ? `. ${n.left} ${n.left === 1 ? 'row was' : 'rows were'} not matched, so she types those in by hand` : ''}.`
      : `<b>${esc(n.name)} says ${esc(H.monthLabel(n.month))} expenses are done.</b>${n.gaps ? ` ${n.gaps} of ${n.units} owner units still looked incomplete.` : ' Every owner unit had expenses.'}`} <span class="saved">${esc(when(n.at))}</span></span>
    <span class="pv-act">${state.months.some(m => m.id === n.month) && n.month !== state.monthId ? `<button class="btn" data-act="notice-open" data-id="${esc(n.id)}">Open ${esc(H.monthLabel(n.month))}</button>` : ''}<button class="btn" data-act="notice-seen" data-id="${esc(n.id)}">Got it</button></span></div>`).join('')}${list.length > 6 ? `<div class="saved">${list.length - 6} more</div>` : ''}</div>`;
}
async function noticeAction(act, t) {
  const n = (state.notices || []).find(x => x.id === t.dataset.id); if (!n) return;
  if (act === 'notice-open') { await openMonth(n.month); state.tab = 'review'; return render(); }
  try { await FB.db.fs.collection('notices').doc(n.id).update({ seen: true, seenAt: new Date().toISOString(), seenBy: FB.user ? FB.user.email : '' }); } catch (e) { return toast('Could not save. Publish the new database rules first.'); }
  state.notices = state.notices.filter(x => x !== n); render();
}

/* ---- the accounts screen */
const acc = { osort: pref('osort') || 'az', months: [], id: null, meta: null, docs: {}, b: null, u: null, level: 'building', q: '', view: 'exp', finals: [], contacts: [], oq: '', onlyMissing: false };
async function startAccounts(opts) {
  state.role = 'accounts';
  let store = FB.db ? DbStore(FB.db) : null;
  if (!store && window.claude && typeof window.claude.use === 'function') { try { const db = await window.claude.use('db'); if (db) store = DbStore(db); } catch (e) { store = null; } }
  state.store = store || LocalStore();
  const pv = opts && opts.preview;
  if (pv) { // the office looking at someone's screen: their switches, nothing saved
    state.preview = true; state.store = PreviewStore(state.store);
    acc.member = Object.assign({}, teamList().find(m => m.email === pv) || { email: pv, role: 'accounts', active: true });
  } else acc.member = await myMember();
  accPickView();
  try { acc.months = (await state.store.listExpMonths()).sort((a, b) => b.id.localeCompare(a.id)); } catch (e) { acc.months = []; }
  if (acc.months.length) await accOpen(acc.months[0].id); else accRender();
}
async function myMember() {
  if (!FB.db || !FB.db.fs || !FB.user) return null;
  try { const d = await FB.db.fs.collection('team').doc(lc(FB.user.email)).get(); return d.exists ? Object.assign({ email: d.id }, d.data()) : null; } catch (e) { return null; }
}
const accTabs = () => [['exp', 'Expenses'], ['final', 'Final'], ['owners', 'Owners'], ['bank', 'Bank details']].filter(([k]) => k === 'exp' ? accCan('expenses') || accCan('deal') || accCan('changeovers') : k === 'final' ? accCan('final') : k === 'bank' ? accCan('bank') : accCan('owners'));
function accPickView() { const tabs = accTabs(); if (!tabs.some(t => t[0] === acc.view)) acc.view = tabs.length ? tabs[0][0] : 'none'; }
// switches changed (preview bar, or the office changed them while this login was open)
async function accApplyPerms() {
  accPickView();
  if (acc.id) await Promise.all([accLoadFinals(), accLoadContacts(), loadOutbox()]);
  accRender();
}
async function accOpen(id) {
  acc.id = id; acc.meta = acc.months.find(m => m.id === id); acc.b = null; acc.u = null; acc.level = 'building';
  $('#app').innerHTML = '<div class="loading">Loading…</div>';
  try { acc.docs = Object.fromEntries((await state.store.getExpUnits(id)).map(d => [d.acc, d])); } catch (e) { acc.docs = {}; }
  await accLoadPrev();
  await accLoadFinals();
  state.sel = new Set();
  await Promise.all([accLoadContacts(), loadOutbox(), (async () => { try { state.mail = await state.store.getMail(); } catch (e) { /* defaults */ } })()]);
  accRender();
}
async function accLoadFinals() {
  if (!accCan('final')) { acc.finals = []; return; }
  try { acc.finals = state.store.getOwnerFinals ? await state.store.getOwnerFinals(acc.id) : []; } catch (e) { acc.finals = null; } // null: not allowed yet
}
/* Final tab for accounts: signed-off owner statements to download and send. No reopen. */
function accFinalView() {
  if (acc.finals == null) return `<div class="col"><div class="empty">Final statements are not switched on for this login yet. Ask the office to update the database rules.</div></div>`;
  const order = [...new Set([...H.byAcc.values()].map(r => r.property))];
  const fin = acc.finals.slice().sort((a, b) => order.indexOf(a.building) - order.indexOf(b.building) || (a.owner || '').localeCompare(b.owner || ''));
  const n = fin.reduce((t, s) => t + (H.parseSplit(s.split).length || 1), 0);
  const mo = mailOn() && accCan('email');
  return `<div class="stage-head"><div><h1>Final · ${esc(H.monthLabel(acc.id))}</h1><p class="lead" style="margin:0">Signed-off statements, ready to send to owners.</p></div>
    <div class="sum"><div><span class="k">Final</span><span class="v num">${fin.length}</span></div><button class="btn primary big" data-acc-act="zip" ${fin.length ? '' : 'disabled'}>Download all ${n} as ZIP</button></div></div>
  ${mo && fin.length ? mailCardHtml() : ''}${mailDialog()}
  ${fin.length ? `<div class="table-wrap"><table class="t"><thead><tr>${mo ? '<th><input type="checkbox" data-sel-all="1" aria-label="Select all with an email"></th>' : ''}<th>Building</th><th>Owner</th><th>Unit</th><th>Deal</th><th>Email</th><th class="r">Payout</th><th></th></tr></thead><tbody>
    ${fin.map(s => { const c = H.compute(s), sh = H.shares(s, c.payout); return (sh.length ? sh : [null]).map((p, i) => { const ix = p ? i : null, to = mo ? accRecipients(s, p) : [], k = jobKey(s.acc, ix); return `<tr>${mo ? `<td><input type="checkbox" data-sel="${esc(k)}" ${state.sel.has(k) ? 'checked' : ''} ${to.length ? '' : 'disabled'} aria-label="Select ${esc(p ? p.name : (s.owner || s.acc))}"></td>` : ''}<td>${esc(s.building)}</td><td><b>${esc(p ? p.name : (s.owner || '-'))}</b>${p ? ` <span class="chip">${H.pctText(p.pct)} share</span>` : ''}</td><td>${esc(s.parts ? s.unit : H.unitLine(s))}</td><td>${esc(s.deal)}</td><td>${mo ? emailCell(s, ix, to) : esc(p ? '' : (s.email || ''))}</td>
      <td class="r num">${H.moneySigned(p ? p.amount : c.payout)}</td><td class="r"><button class="btn link" data-acc-act="pdf" data-acc="${esc(s.acc)}"${p ? ` data-i="${i}"` : ''}>PDF</button></td></tr>`; }).join(''); }).join('')}
  </tbody></table></div>` : `<div class="col"><div class="empty">No final statements for ${esc(H.monthLabel(acc.id))} yet. They show here once the office signs them off.</div></div>`}`;
}
async function accDownload(fn, make) {
  const b = document.querySelector('[data-acc-act="zip"]'); if (b) { b.disabled = true; b.textContent = 'Making PDFs…'; }
  try { await saveBlob(fn, await make()); } catch (e) { toast(e.message || 'Could not make the PDF'); }
  accRender();
}
// Management units go out to owners, so their expenses come first. Fixed and company
// units are internal only: expenses there are kept for tracking.
const toOwner = u => !u.deal || u.deal === 'Management';
const hasExp = u => { const x = acc.docs[u.acc]; return !!(x && x.items.some(i => H.toNum(i.amount))); };
function accItem(u, q) {
  const x = acc.docs[u.acc]; const t = x ? x.items.reduce((s, i) => s + H.toNum(i.amount), 0) : 0, own = toOwner(u);
  const g = own ? accGaps(u) : null;
  const mark = own ? (g ? `<span class="chip warn" title="${esc(gapText(g))}">${esc(gapText(g).length > 44 ? gapText(g).slice(0, 42) + '…' : gapText(g))}</span>` : `<span class="chip good">To owner</span>`) : `<span class="chip">Internal · ${esc(u.deal)}</span>`;
  return `<li><button class="item${own ? '' : ' internal'}" data-au="${esc(u.acc)}" aria-current="${u.acc === acc.u}"><span class="name">${esc(accUnitName(u))}${q ? ' · ' + esc(u.building) : ''}</span><span class="cnt num">${t ? H.money(t) : ''}</span><span class="unit">${esc(u.owner || 'Owner not on file')}</span><span class="sub">${mark}</span></button></li>`;
}
function accUnitName(u) { return u.unit ? (/^\d/.test(u.unit) ? 'Unit ' + u.unit : u.unit) : 'All units'; }
const accDealOf = u => { const d = acc.docs[u.acc]; return d && d.by === 'accounts' && d.dealSet && d.deal ? d.deal : u.deal; };
function accRender() { keepScroll(accRenderNow); }
function accRenderNow() {
  const units = ((acc.meta && acc.meta.units) || []).map(u => Object.assign({}, u, { deal: accDealOf(u) }));
  const order = [...new Set([...H.byAcc.values()].map(r => r.property))];
  const blds = [...new Set(units.map(u => u.building))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (!acc.b && blds.length && window.innerWidth > 980) acc.b = blds[0];
  const q = H.norm(acc.q);
  const gapU = units.filter(accGaps), ownN = units.filter(toOwner).length;
  const inB = units.filter(u => (q ? H.norm(u.building + ' ' + u.unit + ' ' + u.owner).includes(q) : u.building === acc.b) && (!acc.onlyGaps || accGaps(u)));
  if (!acc.u && inB.length && window.innerWidth > 980) acc.u = inB[0].acc;
  const cur = acc.u && units.find(u => u.acc === acc.u);
  const d = cur ? (acc.docs[cur.acc] || { items: [] }) : null;
  const total = d ? d.items.reduce((t, i) => t + H.toNum(i.amount), 0) : 0;
  $('#app').innerHTML = `
  <header class="top"><div class="top-row">
    <div class="brand"><img src="${window.HH_LOGO.onDark}" alt="${esc(H.SET['Trading as'])}"><span>Expenses</span></div>
    ${units.length && acc.view === 'exp' ? `<div class="gsearch"><input id="acc-q" type="search" placeholder="Find a unit or owner" value="${esc(acc.q)}" autocomplete="off" aria-label="Find a unit or owner"></div>` : ''}
    <div class="month-pick">${acc.months.length ? `<label for="acc-month">Month</label><select id="acc-month">${acc.months.map(m => `<option value="${m.id}" ${m.id === acc.id ? 'selected' : ''}>${esc(H.monthLabel(m.id))}</option>`).join('')}</select>` : ''}
      ${state.preview ? '' : `<button class="btn link" data-acc-act="signout" style="color:var(--bar-muted)">Sign out</button>`}</div>
  </div>
  <nav class="tabs" role="tablist">${accTabs().map(([k, l]) => [k, l, k === 'final' ? (acc.finals ? acc.finals.length : null) : null]).map(([k, l, n]) => `<button class="tab" role="tab" data-acc-tab="${k}" aria-selected="${acc.view === k}">${l}${n != null && acc.id ? `<span class="count">${n}</span>` : ''}</button>`).join('')}</nav></header>${previewBar()}
  <main><div class="wrap">
    ${acc.view === 'none' ? `<div class="col"><div class="empty">Nothing is switched on for this login yet. Ask the office to give you access on their Team screen.</div></div>` : acc.view === 'owners' ? accOwnersView() : acc.view === 'bank' ? accBankView() : acc.view === 'final' ? accFinalView() : `
    <div class="stage-head"><div><h1>Expenses${acc.id ? ' · ' + esc(H.monthLabel(acc.id)) : ''}</h1><p class="lead" style="margin:0">Pick a building and unit, then type the expenses for the month, or upload the expenses sheet. Changes save as you type.</p></div>
      ${accCan('expenses') ? `<div class="sum"><label class="btn">Upload expenses sheet<input type="file" id="acc-file" accept=".xlsx,.xls,.csv,.pdf" hidden></label>${units.length ? `<button class="btn primary" data-acc-act="exp-done">${esc(H.monthLabel(acc.id))} expenses done</button>` : ''}</div>` : ''}</div>
    ${acc.doneAsk ? `<div class="note" style="margin:0 0 12px"><b>${gapU.length} owner ${gapU.length === 1 ? 'unit still looks' : 'units still look'} incomplete.</b> Tell the office the expenses are done anyway? <button class="btn" data-acc-act="exp-done-no">Not yet</button> <button class="btn primary" data-acc-act="exp-done-yes">Yes, send</button></div>` : ''}
    ${accUploadPanel()}
    ${units.length && accCan('expenses') ? quickAddHtml(units) : ''}
    ${units.length && (gapU.length || acc.onlyGaps) ? `<div class="note" style="margin:0 0 12px"><b>${gapU.length} of ${ownN} owner units look incomplete</b>: no expenses yet, or a line they had last month is missing. Any expense left off an owner's unit is paid by the company. <label class="tick"><input type="checkbox" id="acc-gaps" ${acc.onlyGaps ? 'checked' : ''}> Show only these</label></div>` : ''}
    ${!units.length ? `<div class="col"><div class="empty">No month is open for expenses yet. Ask the office to upload this month's files.</div></div>` : `
    <div class="browser" data-level="${acc.level}">
      <section class="col c-building"><div class="col-title">Building</div><ul class="list">${blds.map(b => { const n = units.filter(u => u.building === b).length; return `<li><button class="item" data-ab="${esc(b)}" aria-current="${!q && b === acc.b}"><span class="name">${esc(b)}</span><span class="cnt">${n}</span>${(m => m ? `<span class="sub"><span class="dot"></span><span>${m} look incomplete</span></span>` : '')(units.filter(u => u.building === b && accGaps(u)).length)}</button></li>`; }).join('')}</ul></section>
      <section class="col c-owner"><div class="col-title"><button class="btn link back" data-aback="building">‹ Buildings</button><span>${q ? 'Matches' : 'Unit'}</span><span>${inB.length}</span></div>
        <ul class="list">${(() => { const own = inB.filter(toOwner), int = inB.filter(u => !toOwner(u));
          return (own.length ? `<li class="acc-grp">Goes to owners · ${own.filter(accGaps).length} of ${own.length} look incomplete</li>${own.map(u => accItem(u, q)).join('')}` : '')
            + (int.length ? `<li class="acc-grp muted">Internal tracking only · fixed and company units</li>${int.map(u => accItem(u, q)).join('')}` : ''); })()}</ul></section>
      <section class="col c-st">${cur ? `
        <div class="st-actions"><button class="btn link back" data-aback="owner">‹ Units</button><div class="who"><b>${esc(cur.building)} · ${esc(accUnitName(cur))}</b><span>${esc(cur.owner || 'Owner not on file')}</span></div><span id="acc-saved" class="saved"></span></div>
        <div class="panel-b">
          ${acc.meta && acc.meta.closed ? `<div class="note" style="margin:0 0 12px"><b>${esc(H.monthLabel(acc.id))} is closed off.</b> Changes here no longer reach the statements.</div>` : ''}
          <div class="acc-co"><label for="acc-deal">Deal</label> ${accCan('deal') ? `<select id="acc-deal" class="ed" data-ae-deal="1">${H.DEALS.concat(cur.deal && !H.DEALS.includes(cur.deal) ? [cur.deal] : []).map(x => `<option ${x === (cur.deal || 'Management') ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : `<b id="acc-deal">${esc(cur.deal || 'Management')}</b>`}</div>
          ${toOwner(cur) && accCan('changeovers') ? `<div class="acc-co"><label class="tick"><input type="checkbox" id="acc-cofee" data-ae-co="1" ${d.co ? 'checked' : ''}> Charge changeover fees on this unit</label></div>` : ''}
          ${d.co && toOwner(cur) && accCan('changeovers') ? `<div class="subh">Changeovers for ${esc(H.monthLabel(acc.id))}</div>
          <div class="acc-co"><label for="acc-arr">Number of changeovers (arrivals)${d.coUnits > 1 ? ` for all ${d.coUnits} units` : ''}</label> <input id="acc-arr" class="ed small" data-ae-arr="1" value="${esc(H.toNum(d.arrivals) || '')}" inputmode="numeric" aria-label="Number of changeovers"></div>` : ''}
          <div class="note ${toOwner(cur) ? '' : 'info'}" style="margin:0 0 12px">${toOwner(cur) ? '<b>Goes to the owner.</b> These expenses come off the owner\'s payout, so they are needed before the statement goes out.' : (cur.deal === 'Fixed management' ? `<b>Internal only (Fixed management).</b> The owner gets a fixed amount, so these expenses never come off their payout. They are kept for the company's own tracking.` : `<b>Internal only (${esc(cur.deal)}).</b> No owner statement goes out for this unit. Expenses here are kept for the company's own tracking.`)}</div>
          ${(g => g && g.miss.length ? `<div class="note" style="margin:0 0 12px">Last month this unit also had <b>${esc(g.miss.join(', '))}</b>.${accCan('expenses') ? ` <button class="btn link" data-acc-act="add-miss">Add ${g.miss.length === 1 ? 'that line' : 'those lines'}</button>` : ''}</div>` : '')(accGaps(cur))}
          <div class="subh">Expenses for ${esc(H.monthLabel(acc.id))}</div>
          ${accCan('expenses') ? `<table class="t acc-exp"><tbody>${d.items.map((i, k) => `<tr><td><input class="ed" data-ae="${k}.label" value="${esc(i.label)}" placeholder="e.g. Electricity" aria-label="Expense name"></td><td class="r" style="white-space:nowrap">R <input class="ed money" data-ae="${k}.amount" value="${esc(H.toNum(i.amount) || '')}" inputmode="decimal" aria-label="Amount"> <button class="x" data-acc-act="del" data-i="${k}" aria-label="Remove">×</button></td></tr>`).join('')}
            <tr><td><button class="btn link" data-acc-act="add">+ Add expense</button></td><td class="r"><b>Total <span class="num" id="acc-total">${H.money(total)}</span></b></td></tr></tbody></table>`
          : `<table class="t acc-exp"><tbody>${d.items.map(i => `<tr><td>${esc(i.label)}</td><td class="r num">${H.money(H.toNum(i.amount))}</td></tr>`).join('') || '<tr><td colspan="2" class="saved">None yet</td></tr>'}
            <tr><td class="saved">The office types the expenses for this login.</td><td class="r"><b>Total <span class="num" id="acc-total">${H.money(total)}</span></b></td></tr></tbody></table>`}
        </div>` : `<div class="empty">Pick a unit to fill in its expenses.</div>`}</section>
    </div>`}`}
  </div></main>`;
  const top = $('.top'); if (top) document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
}
const accSave = (() => { const tm = {}; return (u) => { clearTimeout(tm[u]); const el = $('#acc-saved'); if (el) el.textContent = 'Saving…';
  tm[u] = setTimeout(async () => { const d = acc.docs[u]; d.at = new Date().toISOString(); d.by = 'accounts'; d.byEmail = whoAmI();
    try { await state.store.saveExpUnit(acc.id, d); const e = $('#acc-saved'); if (e) e.textContent = 'Saved'; } catch (x) { toast('Could not save. Check your connection.'); } }, 600); }; })();
function accDoc(u) {
  if (!acc.docs[u]) { const m = acc.meta.units.find(x => x.acc === u); acc.docs[u] = Object.assign({}, m, { items: [] }); }
  return acc.docs[u];
}
function accEvents() {
  document.addEventListener('click', e => {
    if (state.role !== 'accounts') return;
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.ab) { acc.b = t.dataset.ab; acc.u = null; acc.q = ''; acc.level = 'owner'; return accRender(); }
    if (t.dataset.au) { acc.u = t.dataset.au; acc.level = 'statement'; accRender(); if (window.innerWidth <= 980) window.scrollTo(0, 0); return; }
    if (t.dataset.aback) { acc.level = t.dataset.aback; return accRender(); }
    const a = t.dataset.accAct;
    if (a === 'bank-edit') return accBankEdit(t.dataset.k);
    if (a === 'osort') { acc.osort = t.dataset.k; pref('osort', t.dataset.k); return accRender(); }
    if (['onb', 'onb-no', 'onb-yes', 'onb-undo', 'off', 'off-no', 'off-yes', 'off-undo', 'inv', 'inv-no', 'inv-yes'].includes(a)) return accOwnerAct(a, t);
    if (a === 'qa-add') return qaAdd(((acc.meta && acc.meta.units) || []));
    if (a === 'up-no') { acc.up = null; return accRender(); }
    if (a === 'up-yes') return accUpSave();
    if (a === 'exp-done') return accDone(false);
    if (a === 'exp-done-yes') return accDone(true);
    if (a === 'exp-done-no') { acc.doneAsk = false; return accRender(); }
    if (a === 'add-miss') { const u = ((acc.meta && acc.meta.units) || []).find(x => x.acc === acc.u); const g = u && accGaps(u); if (!g) return; const d = accDoc(acc.u); for (const l of g.miss) d.items.push({ label: l, amount: 0 }); accRender(); const ins = document.querySelectorAll('[data-ae$=".amount"]'); if (ins.length) ins[ins.length - g.miss.length].focus(); return; }
    if (a === 'add') { accDoc(acc.u).items.push({ label: '', amount: 0 }); accRender(); const ins = document.querySelectorAll('[data-ae$=".label"]'); if (ins.length) ins[ins.length - 1].focus(); return; }
    if (a === 'del') { accDoc(acc.u).items.splice(+t.dataset.i, 1); accSave(acc.u); return accRender(); }
    if (a === 'signout') return signOut();
    if (a === 'zip') return accDownload(`${H.SET['Trading as']} Owner Statements - ${H.monthLabel(acc.id)}.zip`, () => H.zipStatements(acc.finals, acc.id));
    if (a === 'pdf') {
      const x = (acc.finals || []).find(f => f.acc === t.dataset.acc); if (!x) return;
      const sh = H.shares(x, H.compute(x).payout), i = t.dataset.i == null ? null : +t.dataset.i;
      if (sh.length && i == null) return accDownload(H.fileName(x, acc.id).replace(/\.pdf$/, ' - all owners.zip'), () => H.zipStatements([x], acc.id));
      return accDownload(H.fileName(x, acc.id, i == null ? null : sh[i]), () => H.statementPdf(x, acc.id, i == null ? null : sh[i]));
    }
    if (t.dataset.accTab) { acc.view = t.dataset.accTab; accRender(); if (acc.view === 'owners') accLoadContacts().then(() => { if (acc.view === 'owners') accRender(); }); if (acc.view === 'bank') { state.po = { cfg: null }; Promise.all([accLoadContacts(), poLoad(true)]).then(() => { if (acc.view === 'bank') accRender(); }); } if (acc.view === 'final') Promise.all([accLoadFinals(), accLoadContacts(), loadOutbox()]).then(() => { if (acc.view === 'final') accRender(); }); return; }
  });
  document.addEventListener('input', e => {
    if (state.role !== 'accounts') return;
    if (['qa-unit', 'qa-label', 'qa-amt'].includes(e.target.id)) { acc.qa = acc.qa || {}; acc.qa[e.target.id.slice(3)] = e.target.value; if (acc.qa.err) { acc.qa.err = ''; } return; }
    if (e.target.id === 'acc-bq') { acc.bq = e.target.value; const pos = e.target.selectionStart; accRender(); const q = $('#acc-bq'); q.focus(); q.setSelectionRange(pos, pos); return; }
    if (e.target.id === 'acc-oq') { acc.oq = e.target.value; const pos = e.target.selectionStart; accRender(); const q = $('#acc-oq'); q.focus(); q.setSelectionRange(pos, pos); return; }
    if (e.target.dataset.at && e.target.dataset.atk !== 'deal') { accTermEdit(e.target); return; }
    if (e.target.dataset.inv && acc.inv) { const [b, k] = e.target.dataset.inv.includes('|') ? e.target.dataset.inv.split('|') : [null, e.target.dataset.inv]; if (b) acc.inv.by[b][k] = e.target.value; else acc.inv[k] = e.target.value; return; }
    if (e.target.dataset.onb && acc.onb && e.target.tagName !== 'SELECT') { acc.onb[e.target.dataset.onb] = e.target.value; if (acc.onb.err) { acc.onb.err = ''; const nb = $('.acc-onb .note.bad'); if (nb) nb.remove(); } return; }
    if (e.target.dataset.aof && acc.off && e.target.tagName !== 'SELECT') { acc.off[e.target.dataset.aof] = e.target.value; if (acc.off.err) { acc.off.err = ''; const nb = $('.acc-offrow .note.bad'); if (nb) nb.remove(); } return; }
    if (e.target.dataset.ac) {
      const c = (acc.contacts || []).find(x => x.id === e.target.dataset.ac); if (!c) return;
      const k = e.target.dataset.ack, v = e.target.value.trim();
      if (k.startsWith('se:')) c.splitEmails = Object.assign({}, c.splitEmails || {}, { [k.slice(3)]: v }); else c.email = v;
      accContactSave(c.id); return;
    }
    if (e.target.id === 'acc-q') { acc.q = e.target.value; acc.u = null; acc.level = 'owner'; const pos = e.target.selectionStart; accRender(); const q = $('#acc-q'); q.focus(); q.setSelectionRange(pos, pos); return; }
    if (e.target.dataset.aeArr && acc.u) { accDoc(acc.u).arrivals = H.toNum(e.target.value); accSave(acc.u); return; }
    const f = e.target.dataset.ae; if (!f || !acc.u) return;
    const [k, key] = f.split('.'); const d = accDoc(acc.u);
    d.items[+k][key] = key === 'amount' ? H.toNum(e.target.value) : e.target.value;
    const tot = $('#acc-total'); if (tot) tot.textContent = H.money(d.items.reduce((t, i) => t + H.toNum(i.amount), 0));
    accSave(acc.u);
  });
  document.addEventListener('change', e => {
    if (state.role !== 'accounts') return;
    if (e.target.id === 'acc-month') return accOpen(e.target.value);
    if (e.target.id === 'acc-gaps') { acc.onlyGaps = e.target.checked; acc.u = null; return accRender(); }
    if (e.target.id === 'acc-file' && e.target.files.length) return accReadSheet(e.target.files[0]);
    if (e.target.id === 'up-month' && acc.up) { acc.up.month = e.target.value; return accUpDocs().then(accRender); }
    if (e.target.id === 'qa-unit' && acc.qa) { const u = qaFind(e.target.value, (acc.meta && acc.meta.units) || []); if (u) { acc.b = u.building; acc.u = u.acc; acc.qa.unit = qaUnitText(u); accRender(); const l = $('#qa-label'); if (l) l.focus(); } return; }
    if (e.target.id === 'acc-bm') { acc.bMissing = e.target.checked; return accRender(); }
    if (e.target.id === 'acc-om') { acc.onlyMissing = e.target.checked; return accRender(); }
    if (e.target.dataset.at && e.target.dataset.atk === 'deal') return accTermEdit(e.target);
    if (e.target.dataset.onb && acc.onb && e.target.tagName === 'SELECT') { acc.onb[e.target.dataset.onb] = e.target.value; if (e.target.dataset.onb === 'building') acc.onb.units = []; return accRender(); }
    if (e.target.dataset.onbUnit && acc.onb) { const f = acc.onb; f.units = f.units.filter(x => x !== e.target.dataset.onbUnit); if (e.target.checked) f.units.push(e.target.dataset.onbUnit); return accRender(); }
    if (e.target.dataset.aof && acc.off && e.target.tagName === 'SELECT') { acc.off[e.target.dataset.aof] = e.target.value; return accRender(); }
    if (e.target.dataset.aeCo && acc.u) { const d = accDoc(acc.u); d.chargeCo = d.co = e.target.checked; d.coSet = true; d.by = 'accounts'; accSave(acc.u); accRender(); toast(`Changeover fees ${d.co ? 'on' : 'off'}. The office sees it next time they open the month.`); return; }
    if (e.target.dataset.aeDeal && acc.u) { const d = accDoc(acc.u); d.deal = e.target.value; d.dealSet = true; d.by = 'accounts'; accSave(acc.u); accRender(); toast(`Moved to ${d.deal}. The office sees it next time they open the month.`); }
  });
}

/* ------------------------------------------------------------------ live figures while typing */
function refreshFigures(s) {
  const c = H.compute(s);
  const set = (k, v) => { const el = document.querySelector(`[data-out="${k}"]`); if (el) el.textContent = v; };
  set('ota', H.money(c.ota)); set('gross', H.money(c.gross)); set('otac', H.moneyNeg(c.otac)); set('dirc', H.moneyNeg(c.dirc));
  set('recv', H.money(c.recv)); set('coc', H.moneyNeg(c.coc)); set('net', H.money(c.net)); set('fee', H.moneyNeg(c.fee));
  { const el = document.querySelector('[data-out-html="revcmp"]'); if (el) el.innerHTML = revCompareInner(s, c, s.status === 'draft'); }
  set('gp', H.money(c.grossProfit)); set('rent', H.moneyNeg(c.rentCost)); set('opsc', H.moneyNeg(c.ops));
  set('ded', H.moneyNeg(c.fee + c.texp)); set('payout', H.moneySigned(c.payout));
  set('radj', c.adj ? `Booking revenue ${H.money(c.revBase)} → ${H.money(c.book)}` : '');
  const a = H.arrangement(s, c); set('arr0', a[0]); set('arr1', a[1]);
  H.shares(s, c.payout).forEach((p, i) => set('split' + i, H.money(p.amount)));
  { const el = document.querySelector('aside.earn'); if (el) el.outerHTML = earningsNote(s, c); } // "Previous 3 months" note: this month's turnover, payout and %
  const item = document.querySelector(`.item[data-acc="${CSS.escape(s.acc)}"] .num`);
  if (item) item.textContent = H.moneySigned(c.payout);
  const flags = document.querySelector('.flags');
  const html = c.checks.map(([t, m]) => `<span class="chip ${t}">${esc(m)}</span>`).join('');
  if (flags) { if (c.checks.length) flags.innerHTML = html; else flags.remove(); }
}
function applyField(s, f, raw) {
  const pctFields = ['otaPct', 'directPct', 'mgmtPct'];
  const numFields = ['rev', 'direct', 'arrivals', 'coRate', 'fixed'];
  if (pctFields.includes(f)) s[f] = H.toNum(raw) / 100;
  else if (f === 'rev' && s.directIn) s.rev = H.round2(H.toNum(raw) - H.toNum(s.direct)); // the box holds booking + moved direct
  else if (numFields.includes(f)) s[f] = H.toNum(raw);
  else if (f === 'owner' || f === 'email' || f === 'note' || f === 'deal') s[f] = raw;
  else if (f === 'chargeCo') s.chargeCo = !!raw;
  else if (f === 'directIn') s.directIn = !!raw;
  else if (f === 'revAdjPct') s.revAdj = (s.revAdjDir === 'up' ? 1 : -1) * H.toNum(raw) / 100;
  else if (f.startsWith('part.')) { const [, i] = f.split('.'); const m = H.movedShares(s); s.parts[+i].rev = H.round2(H.toNum(raw) - (m ? m[+i] : 0)); s.rev = H.round2(s.parts.reduce((t, p) => t + H.toNum(p.rev), 0)); }
  else if (f.startsWith('exp.')) { const [, i, k] = f.split('.'); s.expenses[+i][k] = k === 'amount' ? H.toNum(raw) : raw; }
  else if (f.startsWith('oi.')) { s.otherIncome = s.otherIncome || { desc: '', amount: 0 }; s.otherIncome[f.slice(3)] = f === 'oi.amount' ? H.toNum(raw) : raw; }
  else if (f.startsWith('ops.')) { s.ops = s.ops || { desc: '', amount: 0 }; s.ops[f.slice(4)] = f === 'ops.amount' ? H.toNum(raw) : raw; }
  else if (f.startsWith('adj.')) { s.adj = s.adj || { desc: '', amount: 0 }; s.adj[f.slice(4)] = f === 'adj.amount' ? H.toNum(raw) : raw; }
  s.edited = true;
}

/* ------------------------------------------------------------------ events */
document.addEventListener('keydown', e => { if (e.key === 'Enter' && ['qa-label', 'qa-amt', 'qa-unit'].includes(e.target.id) && state.role === 'accounts') { e.preventDefault(); if (e.target.id === 'qa-unit') { const l = $('#qa-label'); if (l) l.focus(); return; } qaAdd((acc.meta && acc.meta.units) || []); } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.em) { e.preventDefault(); const b = $('[data-act="mail-ed-yes"]'); if (b) b.click(); } });
document.addEventListener('input', e => {
  const d = e.target.dataset || {};
  if (d.em && state.emailEd) { state.emailEd.v = e.target.value; state.emailEd.err = ''; return; }
  if (d.mail) { mailField(e.target); return; }
  if (e.target.id === 'gs') { showSearch(e.target.value); return; }
  if (e.target.id === 'own-q') { state.own.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#own-q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } return; }
  if (d.of) { ownFormField(d.of, e.target.value); return; }
  if (d.ou) {
    const f = state.own.form; if (!f) return;
    const ed = f.edits[d.ou] = f.edits[d.ou] || {};
    if (d.k.startsWith('sm:')) { ed.months = [...document.querySelectorAll(`[data-ou="${CSS.escape(d.ou)}"][data-k^="sm:"]`)].filter(x => x.checked).map(x => +x.dataset.k.slice(3)); ed.seasonOn = true; }
    else ed[d.k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    f.dirty = true; const b = $('[data-act="own-save"]'); if (b) b.disabled = false;
    if (d.k === 'deal' || d.k === 'seasonOn' || d.k.startsWith('sm:')) render();
    return;
  }
  if (d.lv && state.lv) { state.lv[d.lv] = e.target.value; if (d.lv === 'building') { state.lv.acc = ''; state.lv.pool = null; } if (d.lv === 'building') { state.lv.err = ''; render(); } else if (state.lv.err) { state.lv.err = ''; const nb = $('.dialog .note.bad'); if (nb) nb.remove(); } return; }
  if (d.al && state.alloc) { state.alloc[d.al] = e.target.value; state.alloc.err = ''; if (e.target.tagName === 'SELECT') render(); return; }
  if (d.om) { const m = state.own.modal; if (!m) return; m[d.om] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; m.err = ''; { const nb = $('.dialog .note.bad'); if (nb) nb.remove(); }
    if (d.om === 'building') m.units = [];
    if (['building', 'deal', 'to', 'from'].includes(d.om)) render(); return; }
  if (d.omUnit) { const m = state.own.modal; if (!m) return; m.units = m.units.filter(a => a !== d.omUnit); if (e.target.checked) m.units.push(d.omUnit); render(); return; }
  const f = e.target.dataset && e.target.dataset.f;
  if (!f || !state.acc) return;
  const s = state.statements.get(state.acc);
  if (!s || s.status !== 'draft') return;
  applyField(s, f, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  { const last = (s.history || []).slice(-1)[0]; if (!last || last.what !== 'Edited figures' || last.by !== whoAmI() || Date.now() - new Date(last.at) > 30 * 60000) logTo(s, 'Edited figures'); }
  if (f === 'deal' || f === 'chargeCo' || f === 'revAdjPct' || f === 'directIn') { touch(s); render(); return; }
  if (f === 'owner') { const n = document.querySelector(`.item[data-acc="${CSS.escape(s.acc)}"] .name`); if (n) n.textContent = s.owner || 'Owner not on file'; const w = $('.who b'); if (w) w.textContent = s.owner || 'Owner not on file'; }
  refreshFigures(s);
  const sv = $('#saved'); if (sv) sv.textContent = 'Saving…';
  touch(s);
});
document.addEventListener('change', e => {
  if (e.target.id === 'month') { if (e.target.value === '__next') { state.confirm = 'new-month'; return render(); } openMonth(e.target.value); return; }
  if (e.target.dataset && e.target.dataset.sel) { const k = e.target.dataset.sel; if (e.target.checked) state.sel.add(k); else state.sel.delete(k); render(); return; }
  if (e.target.dataset && e.target.dataset.selB) { const b = e.target.dataset.selB; for (const r of finalKeys(inStage('final').filter(x => x.building === b))) { if (!recipientsFor(r.s, r.p).length) continue; const k = jobKey(r.s.acc, r.i); if (e.target.checked) state.sel.add(k); else state.sel.delete(k); } render(); return; }
  if (e.target.dataset && e.target.dataset.selAll) { state.sel = new Set(); if (e.target.checked) { if (!ACC_ROLE()) finalKeys(inStage('final')).forEach(r => { if (recipientsFor(r.s, r.p).length) state.sel.add(jobKey(r.s.acc, r.i)); }); else document.querySelectorAll('[data-sel]:not(:disabled)').forEach(x => state.sel.add(x.dataset.sel)); } render(); return; }
  if (e.target.dataset && e.target.dataset.mail) { mailField(e.target); if (['when', 'auto'].includes(e.target.dataset.mail)) render(); return; }
  if (e.target.dataset && e.target.dataset.actf) { state.actF[e.target.dataset.actf] = e.target.value; render(); return; }
  if (e.target.dataset && e.target.dataset.dealAcc) { const s = state.statements.get(e.target.dataset.dealAcc); if (s && e.target.value) setDeal(s, e.target.value); return; }
  const slot = e.target.dataset && e.target.dataset.file;
  if (slot && e.target.files.length) handleFiles([...e.target.files], slot);
});
document.addEventListener('dragover', e => {
  const d = e.target.closest && e.target.closest('[data-drop]');
  e.preventDefault();
  document.querySelectorAll('.drop.over').forEach(x => { if (x !== d) x.classList.remove('over'); });
  if (d) d.classList.add('over');
});
document.addEventListener('dragleave', e => { const d = e.target.closest && e.target.closest('[data-drop]'); if (d && !d.contains(e.relatedTarget)) d.classList.remove('over'); });
document.addEventListener('drop', e => {
  e.preventDefault();
  const d = e.target.closest && e.target.closest('[data-drop]');
  const files = [...(e.dataTransfer ? e.dataTransfer.files : [])];
  if (!files.length) return;
  if (state.tab !== 'upload') { state.tab = 'upload'; }
  handleFiles(files, d ? d.dataset.drop : null);
});
document.addEventListener('click', async e => {
  if (e.target.dataset && e.target.dataset.actOverlay) { state.own.modal = null; state.mailUi = {}; render(); return; }
  const t = e.target.closest('button, [data-tab]');
  if (!e.target.closest('.gsearch')) { const b = $('#gs-res'); if (b) b.hidden = true; }
  if (!t) return;
  if (t.dataset.gs) { openStatement(t.dataset.gs); return; }
  if (t.dataset.tab) {
    state.tab = t.dataset.tab; pref('tab', state.tab); state.confirm = null;
    if (state.tab === 'history') state.hist.rows = null;
    if (state.tab === 'payouts') state.po = { cfg: null };
    state.building = null; state.acc = null; state.level = 'building'; state.own.level = 'list'; state.own.modal = null; render(); window.scrollTo(0, 0); return;
  }
  if (t.dataset.hb) { Object.assign(state.hist, { b: t.dataset.hb, o: null, acc: null, level: 'owner' }); render(); return; }
  if (t.dataset.ho) { Object.assign(state.hist, { o: t.dataset.ho, acc: null, level: 'unit' }); render(); return; }
  if (t.dataset.hu) { Object.assign(state.hist, { acc: t.dataset.hu, level: 'statement', view: null }); render(); return; }
  if (t.dataset.hback) { state.hist.level = t.dataset.hback; render(); return; }
  if (t.dataset.grp) { toggleGroup(t.dataset.grp); render(); return; }
  if (t.dataset.building) { state.building = t.dataset.building; state.acc = null; state.level = 'owner'; state.confirm = null; render(); return; }
  if (t.dataset.acc && !t.dataset.act) { state.acc = t.dataset.acc; state.level = 'statement'; state.confirm = null; render(); if (window.innerWidth <= 980) window.scrollTo(0, 0); return; }
  if (t.dataset.back) { state.level = t.dataset.back; if (t.dataset.back === 'building') state.acc = null; render(); return; }
  if (t.dataset.own) { state.own.sel = t.dataset.own; state.own.form = null; state.own.level = 'detail'; state.confirm = null; render(); if (window.innerWidth <= 980) window.scrollTo(0, 0); return; }
  const act = t.dataset.act;
  if (!act) return;
  if (act.startsWith('own-')) return ownersAction(act, t);
  if (act.startsWith('mail-')) return mailAction(act, t);
  if (act.startsWith('b24-')) return b24Action(act, t);
  if (act.startsWith('team-')) return teamAction(act, t);
  if (act.startsWith('po-')) return payoutAction(act, t);
  if (act.startsWith('notice-')) return noticeAction(act, t);
  if (act.startsWith('lv-')) return lvAction(act, t);
  const s = state.acc ? state.statements.get(state.acc) : null;
  const stage = STAGE_BY_TAB[state.tab];
  switch (act) {
    case 'signout': return signOut();
    case 'pay-break': state.payOpen = !state.payOpen; return render();
    case 'create': return createOrUpdate();
    case 'clear-upload': state.upload = { revenue: null, expenses: null, revFile: '', expFile: '', error: '' }; return render();
    case 'approve': case 'finalise': case 'to-draft': {
      if (!s) return;
      const nxt = nextInStage(s.acc, stage.key);
      setStatus(s, act === 'approve' ? 'approved' : act === 'finalise' ? 'final' : 'draft');
      toast(act === 'approve' ? `${s.owner || s.acc} approved, now in Current statements` : act === 'finalise' ? `${s.owner || s.acc} signed off, now in Final` : `${s.owner || s.acc} sent back to review`);
      state.acc = nxt ? nxt.acc : null; if (!nxt) state.level = 'building';
      return render();
    }
    case 'bulk': state.confirm = t.dataset.key; return render();
    case 'bulk-yes': {
      const items = ownersFor(state.building, stage.key);
      for (const x of items) setStatus(x, stage.key === 'draft' ? 'approved' : 'final');
      toast(`${items.length} statements ${stage.key === 'draft' ? 'approved' : 'signed off'}`);
      state.confirm = null; state.acc = null; state.building = null; state.level = 'building';
      return render();
    }
    case 'confirm-no': state.confirm = null; return render();
    case 'alloc': { const g = allocGuess(t.dataset.b, t.dataset.u), lo = ((monthMeta(state.monthId) || {}).leftOut || []).find(x => !x.acc && x.building === t.dataset.b && String(x.unit) === t.dataset.u);
      state.alloc = Object.assign(g, { raw: { building: t.dataset.b, unit: t.dataset.u }, total: lo ? lo.total : 0, owner: '', deal: 'Management', pct: 20, fixed: '' }); return render(); }
    case 'alloc-no': state.alloc = null; return render();
    case 'alloc-yes': return allocate();
    case 'make-stmt': {
      const acc = t.dataset.acc, r = H.byAcc.get(acc);
      H.setTerms(state.overrides, acc, { active: true, deal: r.deal && H.DEALS.includes(r.deal) ? r.deal : 'Management' }, state.monthId);
      await state.store.saveOverrides(state.overrides);
      state.busy = 'Making the statement…'; render();
      await reconcile(state.monthId); state.busy = '';
      state.building = r.property; state.acc = [...state.statements.values()].find(x => x.acc.split('+').includes(acc))?.acc || null; state.level = state.acc ? 'statement' : 'owner';
      render(); return toast(`Statement made for ${r.property} ${r.unit ? 'Unit ' + r.unit : ''}. Future months will include it too.`);
    }
    case 'pool-units': if (s) return regroup(s, true); return;
    case 'split-units': if (s) return regroup(s, false); return;
    case 'adj-dir': if (s && s.status === 'draft') { s.revAdjDir = t.dataset.dir; s.revAdj = (t.dataset.dir === 'up' ? 1 : -1) * Math.abs(H.toNum(s.revAdj)); s.edited = true; touch(s); render(); } return;
    case 'rev-revert': if (s && s.status === 'draft') {
      if (s.parts) { s.parts.forEach(p => { const o = H.origRev(s, p); if (o != null) p.rev = o; }); s.rev = H.round2(s.parts.reduce((t, p) => t + H.toNum(p.rev), 0)); }
      else s.rev = H.origRev(s);
      if (s.directOrig != null) s.direct = H.toNum(s.directOrig);
      s.revAdj = 0; s.edited = true;
      logTo(s, s.live ? 'Revenue reverted to Beds24' : 'Revenue reverted to the Beds24 upload');
      touch(s); render(); toast(s.live ? 'Revenue is back to the Beds24 figures' : 'Booking revenue is back to the Beds24 upload');
    } return;
    case 'add-cost': if (s) { s.expenses.push({ label: t.dataset.label, amount: 0 }); s.edited = true; touch(s); render(); const ins = document.querySelectorAll('[data-f$=".amount"][data-f^="exp."]'); if (ins.length) ins[ins.length - 1].focus(); } return;
    case 'add-exp': if (s) { s.expenses.push({ label: '', amount: 0 }); s.edited = true; touch(s); render(); const ins = document.querySelectorAll('[data-f$=".label"]'); if (ins.length) ins[ins.length - 1].focus(); } return;
    case 'del-exp': if (s) { s.expenses.splice(+t.dataset.i, 1); s.edited = true; touch(s); render(); } return;
    case 'pdf': if (s) return downloadOne(s); return;
    case 'pdf-acc': return downloadOne(state.statements.get(t.dataset.acc), t.dataset.i == null ? null : +t.dataset.i);
    case 'pdf-share': if (s) return downloadOne(s, +t.dataset.i); return;
    case 'reopen': { // straight back to review so the mistake can be fixed; this edited copy is the one that counts from now on
      const x = state.statements.get(t.dataset.acc); if (!x) return;
      if (isClosed()) return toast(`${H.monthLabel(state.monthId)} is closed off. Reopen the month first.`);
      x.edited = true; x.reopenedAt = new Date().toISOString();
      setStatus(x, 'draft'); logTo(x, 'Reopened from Final to correct');
      toast(`${x.owner || x.acc} reopened. Fix it here, then approve and sign off again.`);
      return openStatement(x.acc);
    }
    case 'close-month': case 'reopen-month': state.confirm = act; return render();
    case 'pay-tog': { const x = state.statements.get(t.dataset.acc); if (!x) return; const i = t.dataset.i == null ? null : +t.dataset.i; setPaid(x, i, !(x.paidOut || {})[payKey(i)]); return render(); }
    case 'pay-f': state.payF = t.dataset.f; return render();
    case 'pay-bld': state.confirm = 'paybld|' + t.dataset.b; return render();
    case 'pay-bld-yes': { const rows = payRows(inStage('final').filter(x => x.building === t.dataset.b)).filter(r => !r.rec); for (const r of rows) setPaid(r.s, r.i, true); state.confirm = null; toast(`${rows.length} payouts in ${t.dataset.b} marked paid`); return render(); }
    case 'close-yes': return closeMonth();
    case 'new-month-yes': return startNextMonth();
    case 'reopen-month-yes': return reopenMonth();
    case 'zip': return downloadZip(inStage('final'), state.monthId);
    case 'zip-month': {
      const id = t.dataset.id;
      const stmts = id === state.monthId ? list() : await state.store.getStatements(id);
      const fin = stmts.filter(x => x.status === 'final');
      if (!fin.length) return toast(`${H.monthLabel(id)} has no final statements yet`);
      return downloadZip(fin, id);
    }
    case 'open-month': await openMonth(t.dataset.id); return;
    case 'hist-view': {
      const h = state.hist, same = h.view && h.view.id === t.dataset.id && h.view.acc === t.dataset.acc;
      h.view = same ? null : { id: t.dataset.id, acc: t.dataset.acc }; render(); return;
    }
    case 'hist-pdf': {
      const r = (state.hist.rows || []).find(r => r.id === t.dataset.id && r.s.acc === t.dataset.acc);
      if (!r) return;
      try { state.busy = 'Making PDF…'; render(); if (H.parseSplit(r.s.split).length) await saveBlob(H.fileName(r.s, r.id).replace(/\.pdf$/, ' - all owners.zip'), await H.zipStatements([r.s], r.id)); else await saveBlob(H.fileName(r.s, r.id), await H.statementPdf(r.s, r.id)); }
      catch (e) { toast(e.message || 'Could not make the PDF'); }
      state.busy = ''; render(); return;
    }
    case 'del': state.confirm = 'del-' + t.dataset.id; return render();
    case 'del-yes': {
      const id = t.dataset.id;
      state.busy = 'Deleting…'; render();
      await state.store.deleteMonth(id);
      state.months = state.months.filter(m => m.id !== id);
      state.confirm = null; state.busy = '';
      if (state.monthId === id) { state.monthId = null; state.statements = new Map(); if (state.months[0]) await openMonth(state.months[0].id, true); }
      state.tab = 'history'; state.hist.rows = null; render(); toast(`${H.monthLabel(id)} deleted`); return;
    }
    case 'remember': state.confirm = 'remember-' + (s && s.acc); return render();
    case 'remember-yes': {
      if (!s) return;
      const o = { mgmtPct: H.toNum(s.mgmtPct), otaPct: H.toNum(s.otaPct), directPct: H.toNum(s.directPct), coRate: H.toNum(s.coRate), deal: s.deal, dealConfirmed: true, chargeCo: H.compute(s).co };
      const accs = s.parts ? s.parts.map(p => p.acc) : [s.acc];
      for (const acc of accs) {
        const oo = Object.assign({}, o);
        if (H.isFixed(s.deal)) oo.fixed = H.round2(H.toNum(s.fixed) / accs.length);
        H.setTerms(state.overrides, acc, oo, state.monthId);
      }
      const book = H.ownerBook(state.ownersSaved), oid = s.ownerId;
      if (oid && book[oid] && (book[oid].name !== s.owner || (book[oid].email || '') !== (s.email || ''))) {
        state.ownersSaved[oid] = Object.assign({}, book[oid], state.ownersSaved[oid] || {}, { name: s.owner || book[oid].name, email: s.email || '' });
        await state.store.saveOwners(state.ownersSaved);
      }
      await state.store.saveOverrides(state.overrides);
      state.confirm = null; render(); toast('Saved. Future months will use these terms for ' + (s.owner || s.acc)); return;
    }
  }
});
// Accounts picks up deal changes made by the office (e.g. a unit moved to Fixed management).
window.addEventListener('focus', async () => {
  if (state.role !== 'accounts' || state.preview || !FB.user) return;
  const m = await myMember(); if (JSON.stringify(m) !== JSON.stringify(acc.member)) { acc.member = m; await accApplyPerms(); }
});
window.addEventListener('focus', async () => {
  if (state.role !== 'accounts' || !acc.id || !state.store) return;
  try { const ms = await state.store.listExpMonths(); const m = ms.find(x => x.id === acc.id); const before = JSON.stringify(acc.finals); if (m && JSON.stringify(m.units) !== JSON.stringify(acc.meta && acc.meta.units)) { acc.months = ms.sort((a, b) => b.id.localeCompare(a.id)); acc.meta = m; } await accLoadFinals(); if (acc.meta === m || JSON.stringify(acc.finals) !== before) accRender(); } catch (e) { /* next focus */ }
});
window.addEventListener('focus', () => { if (state.role !== 'accounts' && FB.on && state.store) { const was = (state.notices || []).length; loadNotices().then(() => { if ((state.notices || []).length !== was) render(); }); } });
window.addEventListener('focus', () => { if (state.role !== 'accounts' && state.monthId && state.store) Promise.all([syncExpIn(state.monthId), syncContacts()]).then(([n, c]) => { if (n || c) render(); }); });
let wasNarrow = window.innerWidth <= 980;
window.addEventListener('resize', () => { const n = window.innerWidth <= 980; if (n !== wasNarrow) { wasNarrow = n; if (state.role === 'accounts') accRender(); else if (state.tab !== 'upload') render(); } });
window.addEventListener('beforeunload', () => { for (const [acc] of pending) { const s = state.statements.get(acc); if (s) state.store.saveStatement(state.monthId, s); } });

/* ------------------------------------------------------------------ PIN screen
   Keeps casual visitors out. The PIN is stored only as a salted SHA-256 hash. */
const PIN_SALT = 'cch-statements-v1:';
const PIN_HASH = '8e4e5d2d042c31a8569187acf78da7601415dd7a894ada76e6cb3145ef0c9e5d';
const ACCOUNTS_HASH = '6d4c1480c7a095caa267b59af28eb12e7f6adb9e239ceaa7f3a458ed5dfc8304'; // expenses-only login
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function unlocked() { try { const v = sessionStorage.getItem('cch-unlocked'); return v === PIN_HASH ? 'owner' : v === ACCOUNTS_HASH ? 'accounts' : null; } catch (e) { return null; } }
function showLock() {
  document.body.classList.add('locked');
  $('#app').innerHTML = `
  <div class="lock">
    <form class="lock-card" id="lock-form" autocomplete="off">
      <img class="lock-logo" src="${window.HH_LOGO.onLight}" alt="">
      <h1>${esc(H.SET['Trading as'])}</h1>
      <p>Owner statements</p>
      <label for="pin" class="lock-lab">Enter your PIN</label>
      <input id="pin" class="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" aria-describedby="pin-err">
      <div id="pin-err" class="pin-err" role="alert"></div>
      <button class="btn primary big" type="submit">Sign in</button>
    </form>
  </div>`;
  const pin = $('#pin'); pin.focus();
  let tries = 0;
  $('#lock-form').addEventListener('submit', async e => {
    e.preventDefault();
    const h = await sha256(PIN_SALT + pin.value.trim());
    if (h === PIN_HASH || h === ACCOUNTS_HASH) {
      try { sessionStorage.setItem('cch-unlocked', h); } catch (x) { /* ask again next time */ }
      document.body.classList.remove('locked');
      if (h === ACCOUNTS_HASH) startAccounts(); else start();
    } else {
      tries++;
      pin.value = ''; pin.classList.remove('shake'); void pin.offsetWidth; pin.classList.add('shake');
      $('#pin-err').textContent = tries > 2 ? 'That PIN is not right. Check with the office if you have forgotten it.' : 'That PIN is not right. Try again.';
      pin.focus();
    }
  });
  pin.addEventListener('input', () => { if (pin.value.length >= 4 && /^\d+$/.test(pin.value)) $('#lock-form').requestSubmit(); });
}

function signOut() {
  try { sessionStorage.removeItem('cch-unlocked'); } catch (x) { /* fine */ }
  if (FB.on) return firebase.auth().signOut().then(() => location.reload(), () => location.reload());
  location.reload();
}

/* ------------------------------------------------------------------ Firebase sign in (Netlify copy)
   Real accounts: Firebase checks the email and password, and the database rules
   decide what each person may read. The accounts login is refused revenue by the
   server itself, not just hidden on screen. */
function fbStart() {
  if (!window.firebase || !firebase.initializeApp) return fbMessage('The sign-in service did not load. Check your internet connection and refresh the page.');
  firebase.initializeApp(window.FIREBASE_CONFIG);
  const fs = firebase.firestore();
  if (window.FIREBASE_EMULATOR) { fs.useEmulator('127.0.0.1', 8080); firebase.auth().useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); }
  FB.db = FirebaseDb(fs);
  let first = true;
  firebase.auth().onAuthStateChanged(async user => {
    if (!first && !user) return location.reload();
    first = false;
    if (!user) return showFbLogin();
    // Google sign-in is only for the owner's own Google account(s). Anyone else is signed straight out.
    let how = '';
    try { how = (await user.getIdTokenResult()).signInProvider || ''; } catch (x) { /* treat as not Google */ }
    if (how === 'google.com' && !FB_GOOGLE_EMAILS.includes(String(user.email || '').toLowerCase())) {
      try { await firebase.auth().signOut(); } catch (x) { /* fine */ }
      first = true; fbGoogleNote = `${user.email || 'That Google account'} can't sign in here with Google. Use your PIN instead.`;
      return; // the signed-out event shows the PIN screen with this note
    }
    FB.user = user;
    const role = await fbRole(fs);
    document.body.classList.remove('locked');
    const pv = previewWanted();
    if (role === 'owner' && pv) { await loadTeam(); startAccounts({ preview: pv }); }
    else if (role === 'owner') start();
    else if (role === 'accounts') startAccounts();
    else fbMessage(`${user.email} is signed in but has not been given access. Ask the office to add this email.`, true);
  });
}
async function fbRole(fs) {
  // The rules answer this: only the office can read config, the accounts login can read exp.
  try { await fs.doc('config/owners').get(); return 'owner'; } catch (e) { /* not the office */ }
  try { await fs.collection('exp').limit(1).get(); return 'accounts'; } catch (e) { return null; }
}
function fbShell(inner) {
  document.body.classList.add('locked');
  $('#app').innerHTML = `<div class="lock"><form class="lock-card" id="lock-form"><img class="lock-logo" src="${window.HH_LOGO.onLight}" alt=""><h1>${esc(H.SET['Trading as'])}</h1>${inner}</form></div>`;
}
function fbMessage(text, canSignOut) {
  fbShell(`<p>${esc(text)}</p>${canSignOut ? '<button class="btn primary big" type="button" id="fb-out">Sign out</button>' : ''}`);
  const b = $('#fb-out'); if (b) b.addEventListener('click', signOut);
}
// The last email used on this device is remembered, so signing in only asks for the password.
const FB_LAST = 'cch-last-email';
function lastEmail() { try { return localStorage.getItem(FB_LAST) || ''; } catch (e) { return ''; } }
// Signing in is a PIN on its own. Underneath it is still a Firebase login: the PIN
// becomes that account's password (pinPassword), so the database rules keep working.
const FB_DEFAULT_EMAIL = 'josh@thehappyhomeza.com';
// A PIN on its own: the site tries it against each login below (the last one used on
// this device first), so nobody types an email. Rules still decide what each one sees.
const FB_PIN_USERS = ['josh@thehappyhomeza.com', 'layla@thehappyhomeza.com', 'john@thehappyhomeza.com'];
const pinPassword = pin => `cch-${pin}-statements`;
// "Sign in with Google" works only for these Google accounts. Everyone else keeps using their PIN.
const FB_GOOGLE_EMAILS = ['josh@thehappyhomeza.com'];
let fbGoogleNote = '';
const GOOGLE_G = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
async function fbGoogle(err) {
  err.textContent = '';
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { await firebase.auth().signInWithPopup(provider); }
  catch (x) {
    const c = x && x.code || '';
    if (/popup-blocked|operation-not-supported/.test(c)) { try { await firebase.auth().signInWithRedirect(provider); return; } catch (y) { /* below */ } }
    err.textContent = /popup-closed|cancelled-popup/.test(c) ? ''
      : /unauthorized-domain/.test(c) ? 'Google sign-in is not allowed on this web address yet (Firebase, Authorized domains).'
      : /network/.test(c) ? 'No connection. Check your internet and try again.'
      : /account-exists/.test(c) ? 'This Google account is not set up for Google sign-in here. Use your PIN.'
      : 'Google sign-in did not work. Use your PIN, or try again.';
  }
}
function showFbLogin(mode) {
  if (mode !== 'email') return showFbPin();
  fbShell(`<p>Sign in with your email</p>
      <label for="fb-email" class="lock-lab">Email</label>
      <input id="fb-email" class="fb-in" type="email" autocomplete="username" required value="${esc(lastEmail())}">
      <label for="fb-pass" class="lock-lab">Password</label>
      <input id="fb-pass" class="fb-in" type="password" autocomplete="current-password" required aria-describedby="pin-err">
      <label for="fb-newpin" class="lock-lab">PIN for next time (optional)</label>
      <input id="fb-newpin" class="fb-in" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" placeholder="4 to 8 digits">
      <div id="pin-err" class="pin-err" role="alert"></div>
      <button class="btn primary big" type="submit">Sign in</button>
      <button class="btn link" type="button" id="fb-back">Back to PIN</button>
      <button class="btn link" type="button" id="fb-reset">Forgot password?</button>`);
  const email = $('#fb-email'), pass = $('#fb-pass'), newpin = $('#fb-newpin'), err = $('#pin-err');
  (email.value ? pass : email).focus();
  $('#fb-back').addEventListener('click', () => showFbPin());
  $('#lock-form').addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const pin = newpin.value.trim();
    if (pin && !/^\d{4,8}$/.test(pin)) { err.textContent = 'The PIN must be 4 to 8 digits.'; newpin.focus(); return; }
    try {
      let cred; // a new team member signs in the first time with their email and PIN
      if (/^\d{4,8}$/.test(pass.value)) { try { cred = await firebase.auth().signInWithEmailAndPassword(email.value.trim(), pinPassword(pass.value)); } catch (x) { if (/too-many|network/.test(x && x.code || '')) throw x; } }
      if (!cred) cred = await firebase.auth().signInWithEmailAndPassword(email.value.trim(), pass.value);
      try { localStorage.setItem(FB_LAST, email.value.trim()); } catch (x) { /* ask next time */ }
      if (pin) cred.user.updatePassword(pinPassword(pin)).then(() => toast(`PIN set. Next time just type ${pin.replace(/./g, '•')} to sign in.`), () => toast('Signed in, but the PIN could not be set. Try again from the sign-in screen.'));
    } catch (x) {
      const c = x && x.code || '';
      err.textContent = /too-many/.test(c) ? 'Too many tries. Wait a few minutes, or reset your password.' : /network/.test(c) ? 'No connection. Check your internet and try again.' : 'That email or password is not right.';
      pass.value = ''; pass.focus();
    }
  });
  $('#fb-reset').addEventListener('click', async () => {
    const v = email.value.trim();
    if (!v) { err.textContent = 'Type your email first, then click Forgot password.'; email.focus(); return; }
    try { await firebase.auth().sendPasswordResetEmail(v); } catch (x) { /* same message either way */ }
    err.textContent = ''; err.insertAdjacentHTML('beforeend', `<span style="color:var(--teal)">If ${esc(v)} has an account, a reset link is on its way.</span>`);
  });
}
function showFbPin() {
  const order = [...new Set([lastEmail(), ...FB_PIN_USERS].filter(Boolean))];
  fbShell(`<p>Owner statements</p>
      <label for="pin" class="lock-lab">Enter your PIN</label>
      <input id="pin" class="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" aria-describedby="pin-err">
      <div id="pin-err" class="pin-err" role="alert"></div>
      <button class="btn primary big" type="submit">Sign in</button>
      <button class="btn link" type="button" id="fb-email-mode" style="font-size:12px;font-weight:500;color:var(--muted)">Sign in with email instead</button>
      <button class="btn big fb-google" type="button" id="fb-google">${GOOGLE_G}<span>Sign in with Google</span></button>`);
  const pin = $('#pin'), err = $('#pin-err');
  if (fbGoogleNote) { err.textContent = fbGoogleNote; fbGoogleNote = ''; }
  pin.focus();
  $('#fb-google').addEventListener('click', () => fbGoogle(err));
  $('#fb-email-mode').addEventListener('click', () => showFbLogin('email'));
  let busy = false, tries = 0;
  $('#lock-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || !/^\d{4,8}$/.test(pin.value)) return;
    busy = true; err.textContent = '';
    let c = '';
    for (const who of order) {
      try { await firebase.auth().signInWithEmailAndPassword(who, pinPassword(pin.value)); try { localStorage.setItem(FB_LAST, who); } catch (x) { /* fine */ } c = 'ok'; break; }
      catch (x) { c = x && x.code || ''; if (/too-many|network/.test(c)) break; }
    }
    if (c !== 'ok') {
      tries++;
      err.textContent = /too-many/.test(c) ? 'Too many tries. Wait a few minutes and try again.' : /network/.test(c) ? 'No connection. Check your internet and try again.' : 'That PIN is not right. Try again.';
      pin.value = ''; pin.classList.remove('shake'); void pin.offsetWidth; pin.classList.add('shake'); pin.focus();
    }
    busy = false;
  });
  pin.addEventListener('input', () => { if (pin.value.length === 4 && /^\d+$/.test(pin.value)) $('#lock-form').requestSubmit(); });
}

accEvents();
if (FB.on) fbStart();
else { const role = unlocked(); if (role === "accounts") startAccounts(); else if (role) start(); else showLock(); }

document.addEventListener('keydown', e => {
  const gs = $('#gs');
  if (e.key === '/' && gs && document.activeElement && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); gs.focus(); gs.select(); return; }
  if (e.target.id !== 'gs') return;
  const hits = state.gsHits || [];
  if (e.key === 'Escape') { gs.value = ''; showSearch(''); gs.blur(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (!hits.length) return;
    state.gsIdx = (state.gsIdx + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
    document.querySelectorAll('.gs-item').forEach((b, i) => { b.setAttribute('aria-selected', i === state.gsIdx); if (i === state.gsIdx) b.scrollIntoView({ block: 'nearest' }); });
    return;
  }
  if (e.key === 'Enter' && hits.length) { e.preventDefault(); openStatement(hits[state.gsIdx || 0].acc); }
});
document.addEventListener('focusin', e => { if (e.target.id === 'gs' && e.target.value) showSearch(e.target.value); });
})();
