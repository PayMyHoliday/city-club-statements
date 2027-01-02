// A stand-in for the Firebase compat SDK, for testing pa/index.html offline. Keeps an in-memory database in
// localStorage (so switching the signed-in person keeps the data) and applies the draft workflow rules to
// patasks and paintake writes through workflow.js, refusing with 'permission-denied' like Firestore would.
// Invented data only. Nothing here talks to a network.
(function () {
  const KEY = 'mock-db', USER = JSON.parse(localStorage.getItem('mock-user') || 'null');
  const load = () => JSON.parse(localStorage.getItem(KEY) || '{}');
  let DB = load(); // { 'patasks': { id: data }, 'pafiles/x/parts': {...} }
  const save = () => localStorage.setItem(KEY, JSON.stringify(DB));
  const listeners = [];
  const clone = o => JSON.parse(JSON.stringify(o === undefined ? null : o));
  const denied = m => Object.assign(new Error('Missing or insufficient permissions. ' + (m || '')), { code: 'permission-denied' });
  window.__mockWrites = window.__mockWrites || [];
  window.__mockReads = window.__mockReads || []; // collections the page read or listened to
  const read = p => { if (!window.__mockReads.includes(p)) window.__mockReads.push(p); };
  function role() {
    const e = USER && USER.email; if (!e) return { role: 'none', email: '' };
    return { role: (window.PA_OWNER_EMAILS || []).includes(e) ? 'boss' : (window.PA_EMAILS || []).includes(e) ? 'team' : 'none', email: e };
  }
  // the draft rules, as far as the workflow goes (they are only meant to be published with the workflow, so they are
  // applied when config.js has it on; the paconfig/workflow switch decides whether the workflow limits apply)
  const wfOn = () => !!((DB.paconfig || {}).workflow || {}).on;
  function check(path, id, before, after) {
    const F = window.PAFlow; if (!F || !window.PA_WORKFLOW) return;
    const opt = { paEmail: (window.PA_NOTIFY || {}).pa || '', wfOn: wfOn() };
    if (path === 'paconfig' && role().role !== 'boss') throw denied('only Josh changes the switch');
    if (path === 'patasks' && before && after) { const why = F.mayUpdateTask(role(), before, after, opt); if (why) throw denied(why); }
    if (path === 'patasks' && !before && after) { const why = F.mayCreateTask(role(), after); if (why) throw denied(why); }
    if (path === 'paintake' && after) { const why = F.mayWriteIntake(role(), before, after); if (why) throw denied(why); }
    if (path === 'paintake' && !after && role().role !== 'boss') throw denied('delete');
    if (path === 'padelivery' && after) throw denied('only the reminder script writes the log');
  }
  function apply(cur, ch) {
    const out = { ...(cur || {}) };
    for (const [k, v] of Object.entries(ch)) {
      if (v && v.__op === 'union') out[k] = [...(out[k] || []), ...v.items.filter(x => !(out[k] || []).some(y => JSON.stringify(y) === JSON.stringify(x)))];
      else if (v && v.__op === 'inc') out[k] = (Number(out[k]) || 0) + v.n;
      else out[k] = clone(v);
    }
    return out;
  }
  function fire() { setTimeout(() => listeners.forEach(l => l.run()), 0); }
  function write(path, id, next) {
    const col = DB[path] || (DB[path] = {}), before = col[id] ? clone(col[id]) : null;
    check(path, id, before, next);
    if (next === null) delete col[id]; else col[id] = next;
    window.__mockWrites.push({ path, id, op: next === null ? 'delete' : before ? 'update' : 'create', by: role().email });
    save(); fire();
  }
  const snapDoc = (path, id) => ({ id, exists: !!(DB[path] || {})[id], data: () => clone((DB[path] || {})[id]) });
  class DocumentReference {
    constructor(path, id) { this.path = path; this.id = id; }
    collection(sub) { return new CollectionReference(`${this.path}/${this.id}/${sub}`); }
    async get() { read(this.path); return snapDoc(this.path, this.id); }
    async set(data, opts) { const cur = (DB[this.path] || {})[this.id]; write(this.path, this.id, apply(opts && opts.merge ? cur : {}, data)); }
    async update(data) { const cur = (DB[this.path] || {})[this.id]; if (!cur) throw Object.assign(new Error('No document to update'), { code: 'not-found' }); write(this.path, this.id, apply(cur, data)); }
    async delete() { write(this.path, this.id, null); }
    onSnapshot(next) { read(this.path); const l = { run: () => next(snapDoc(this.path, this.id)) }; listeners.push(l); setTimeout(l.run, 0); return () => listeners.splice(listeners.indexOf(l), 1); }
  }
  class Query {
    constructor(path, filters) { this.path = path; this.filters = filters || []; }
    where(f, op, v) { return new Query(this.path, [...this.filters, [f, op, v]]); }
    orderBy() { return this; } limit() { return this; }
    docs() {
      return Object.keys(DB[this.path] || {}).map(id => snapDoc(this.path, id)).filter(d => this.filters.every(([f, op, v]) => {
        const x = d.data()[f]; return op === '==' ? x === v : op === 'in' ? v.includes(x) : op === '>=' ? x >= v : op === '<=' ? x <= v : true;
      }));
    }
    async get() { read(this.path); const docs = this.docs(); return { docs, empty: !docs.length, size: docs.length, forEach: f => docs.forEach(f) }; }
    onSnapshot(next) { read(this.path); const l = { run: () => { const docs = this.docs(); next({ docs, empty: !docs.length, size: docs.length, forEach: f => docs.forEach(f) }); } }; listeners.push(l); setTimeout(l.run, 0); return () => listeners.splice(listeners.indexOf(l), 1); }
  }
  class CollectionReference extends Query {
    doc(id) { return new DocumentReference(this.path, id || 'm' + Math.random().toString(36).slice(2, 12)); }
    async add(data) { const d = this.doc(); await d.set(data); return d; }
  }
  const firestore = () => ({ collection: p => new CollectionReference(p), batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), delete: r => ops.push(() => r.delete()), update: (r, d) => ops.push(() => r.update(d)), commit: async () => { for (const o of ops) await o(); } }; } });
  firestore.FieldValue = { arrayUnion: (...items) => ({ __op: 'union', items: clone(items) }), increment: n => ({ __op: 'inc', n }), serverTimestamp: () => new Date().toISOString(), delete: () => null };
  firestore.CollectionReference = CollectionReference; firestore.DocumentReference = DocumentReference;
  const user = USER && { ...USER, emailVerified: true, getIdToken: async () => 'mock-token' };
  const auth = () => ({ currentUser: user, onAuthStateChanged: cb => setTimeout(() => cb(user), 0), signOut: async () => {} });
  window.firebase = { initializeApp: () => ({}), auth, firestore, apps: [] };
})();
