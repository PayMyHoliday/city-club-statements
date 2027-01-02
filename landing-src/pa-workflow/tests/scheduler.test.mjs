// Runs the draft reminder script (landing-src/pa-workflow/PAReminders.gs) in Node against a fake Google Apps Script
// and a fake Firestore REST API. Only invented data; nothing leaves this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { root, liveIdentifiers } from './load.mjs';

const SA = (day, hh = '10:00') => Date.parse(`${day}T${hh}:00+02:00`);
const FLOW = readFileSync(path.join(root, 'landing/pa/workflow.js'), 'utf8');
const GS = readFileSync(path.join(root, 'landing-src/pa-workflow/PAReminders.gs'), 'utf8');
const BASE_PROPS = { FIREBASE_API_KEY: 'test-key', FIREBASE_PROJECT: 'test-project', DB_LOGIN: 'scheduler@example.test', DB_PASSWORD: 'x', PA_EMAIL: 'pa@example.test', JOSH_EMAIL: 'josh@example.test' };

// ---------- fake Firestore REST ----------
function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
}
function fromFs(v) {
  if ('nullValue' in v) return null; if ('stringValue' in v) return v.stringValue; if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFs);
  return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromFs(x)]));
}
function fakeWorld(props, data, fail) {
  const db = JSON.parse(JSON.stringify(data)); // { col: { id: obj } }
  const writes = [], reads = [];
  const res = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body || {}) });
  const UrlFetchApp = { fetch(url, o) {
    if (url.includes('identitytoolkit')) return res(200, { idToken: 'tok' });
    const m = url.match(/documents\/([^?]+)(\?.*)?$/); const parts = decodeURIComponent(m[1]).split('/'); const q = new URLSearchParams((m[2] || '').slice(1));
    const method = (o.method || 'get').toLowerCase();
    if (fail && fail(method, parts, o)) return res(500, { error: 'fake failure' });
    if (method === 'get' && parts.length === 2) {
      const d = (db[parts[0]] || {})[parts[1]]; reads.push(parts.join('/'));
      return d ? res(200, { name: 'x/' + parts.join('/'), fields: toFs(d).mapValue.fields }) : res(404, {});
    }
    if (method === 'get') {
      const col = db[parts[0]] || {}; reads.push(parts[0]);
      return res(200, { documents: Object.entries(col).map(([id, d]) => ({ name: `projects/p/databases/(default)/documents/${parts[0]}/${id}`, fields: toFs(d).mapValue.fields })) });
    }
    const body = JSON.parse(o.payload);
    if (method === 'post') {
      const id = q.get('documentId'); db[parts[0]] = db[parts[0]] || {};
      if (db[parts[0]][id]) return res(409);
      db[parts[0]][id] = fromFs({ mapValue: body }); writes.push(['create', parts[0], id]); return res(200, {});
    }
    if (method === 'patch') {
      const [col, id] = parts; if (!db[col] || !db[col][id]) return res(404);
      Object.assign(db[col][id], fromFs({ mapValue: body })); writes.push(['patch', col, id, Object.keys(body.fields)]); return res(200, {});
    }
    return res(400);
  } };
  const logs = [];
  const ctx = {
    UrlFetchApp, Logger: { log: m => logs.push(String(m)) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => { throw new Error('no triggers in tests'); } },
    Utilities: { getUuid: () => 'u' + Math.random().toString(36).slice(2, 8) },
    console
  };
  vm.createContext(ctx);
  vm.runInContext(FLOW + '\n' + GS + '\nthis.prRun_ = prRun_;', ctx);
  return { run: now => ctx.prRun_(now), db, writes, logs, reads };
}
// invented tasks
const task = (id, extra) => ({ title: 'Demo task ' + id, status: 'todo', due: '2027-01-08', createdAt: '2027-01-04T06:00:00.000Z', createdBy: 'josh@example.test', owner: 'pa', updates: [], ...extra });
const DATA = () => ({
  patasks: {
    t1: task('t1', { paAck: { at: '2027-01-04T07:00:00.000Z', by: 'pa' } }),                    // due 8 Jan
    t2: task('t2', { due: '2027-01-30' }),                                                          // not acknowledged
    t3: task('t3', { status: 'done', doneAt: '2027-01-05T08:00:00.000Z', cancelled: { at: '2027-01-05T08:00:00.000Z' } }) // cancelled: ignored
  },
  padelivery: {},
  paconfig: { workflow: { on: true } },
  parepeat: { rates: { title: 'Check the demo rates account', every: 'month', first: '2027-01-10', since: '2027-01-10', lead: 5, last: '', on: true, cat: 'Property rates' },
    ai: { title: 'Review the AI tool plan', every: 'month', first: '2027-01-09', since: '2027-01-09', lead: 3, last: '', on: true } }
});

test('defaults: reads only, writes nothing, logs the plan', () => {
  const w = fakeWorld(BASE_PROPS, DATA());
  const out = w.run(SA('2027-01-07'));
  assert.equal(out.dryRun, true); assert.equal(out.writeLog, false); assert.equal(out.error, '');
  assert.ok(out.planned >= 2);
  assert.deepEqual(w.writes, []);
  assert.ok(w.logs.some(l => l.startsWith('dry-run | pa | due')));
  assert.ok(!w.logs.some(l => l.includes('Demo task t3')), 'cancelled task gets no reminders');
});
test('WRITE_LOG: dry-run entries saved to padelivery once; no emails; a second run the same day adds nothing', () => {
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true' }, DATA());
  const a = w.run(SA('2027-01-07'));
  assert.ok(a.written >= 2);
  assert.ok(Object.values(w.db.padelivery).every(e => e.status === 'dry-run'));
  assert.equal(w.db.outbox, undefined, 'no email queued');
  assert.equal(w.db.patasks['r_rates_2027-01-10'], undefined);
  const b = w.run(SA('2027-01-07', '10:15'));
  assert.equal(b.written, 0);
});
test('email channel stays a dry run unless DRY_RUN=false and enabled, configured AND tested', () => {
  for (const p of [{ EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true', EMAIL_TESTED: 'true' }, { DRY_RUN: 'false', EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true' }, { DRY_RUN: 'false', EMAIL_ENABLED: 'true', EMAIL_TESTED: 'true', PA_EMAIL: '' }]) {
    const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true', ...p }, DATA());
    w.run(SA('2027-01-07'));
    assert.equal(w.db.outbox, undefined, JSON.stringify(p));
  }
});
test('email channel on: queues one outbox email per reminder to the right person', () => {
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true', DRY_RUN: 'false', EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true', EMAIL_TESTED: 'true' }, DATA());
  const out = w.run(SA('2027-01-07'));
  const mails = Object.values(w.db.outbox);
  assert.equal(mails.length, out.results.sent);
  assert.ok(mails.every(m => m.kind === 'pareminder' && m.status === 'queued' && m.to.length === 1 && m.pdf === '' && m.cc.length === 0));
  assert.ok(mails.some(m => m.to[0] === 'pa@example.test' && /Due tomorrow/.test(m.subject)));
});
test('failures: a failing outbox is logged, retried after 5/30/120 min, then Josh gets an alert entry', () => {
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true', DRY_RUN: 'false', EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true', EMAIL_TESTED: 'true' },
    { patasks: { t1: DATA().patasks.t1 }, padelivery: {}, paconfig: { workflow: { on: true } } }, (m, parts) => m === 'post' && parts[0] === 'outbox');
  let now = SA('2027-01-07', '09:00');
  const counts = [];
  for (const step of [0, 2, 4, 31, 121, 600]) { now += step * 6e4; counts.push(w.run(now).results.failed); }
  assert.deepEqual(counts, [1, 0, 1, 1, 1, 0]); // waits 5 min, then retries, then gives up after 4
  const entries = Object.values(w.db.padelivery);
  assert.equal(entries.filter(e => e.status === 'failed').length, 4);
  const alert = entries.find(e => e.status === 'alert');
  assert.ok(alert && alert.to === 'josh' && /after 4 tries/.test(alert.text));
});
test('a database read failure stops the run before any write', () => {
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true', DRY_RUN: 'false', REPEATS_ENABLED: 'true' }, DATA(), (m, parts) => m === 'get' && parts[0] === 'padelivery');
  const out = w.run(SA('2027-01-07'));
  assert.match(out.error, /could not read padelivery/);
  assert.deepEqual(w.writes, []);
});
test('repeated tasks: made once with the desk ids, AI ones go to Josh, never twice, and not in dry run', () => {
  const dry = fakeWorld({ ...BASE_PROPS, REPEATS_ENABLED: 'true' }, DATA());
  assert.equal(dry.run(SA('2027-01-07')).repeatsMade, 0);
  const w = fakeWorld({ ...BASE_PROPS, REPEATS_ENABLED: 'true', DRY_RUN: 'false' }, DATA());
  const a = w.run(SA('2027-01-07'));
  assert.equal(a.repeatsMade, 2);
  assert.equal(w.db.patasks['r_rates_2027-01-10'].owner, 'pa');
  assert.equal(w.db.patasks['r_ai_2027-01-09'].owner, 'josh');
  assert.equal(w.db.parepeat.rates.last, '2027-01-10');
  assert.equal(w.run(SA('2027-01-07', '10:15')).repeatsMade, 0);
  // the desk already made it (another browser): the script sees 409 and does not overwrite
  const d = DATA(); d.patasks['r_rates_2027-01-10'] = task('r', { title: 'made by the desk' });
  const w2 = fakeWorld({ ...BASE_PROPS, REPEATS_ENABLED: 'true', DRY_RUN: 'false' }, d);
  w2.run(SA('2027-01-07'));
  assert.equal(w2.db.patasks['r_rates_2027-01-10'].title, 'made by the desk');
});
test('acknowledgement is stamped onto earlier reminder entries', () => {
  const d = DATA();
  d.padelivery = { e1: { key: 't2:ack:2027-01-04', taskId: 't2', kind: 'ack', to: 'pa', at: '2027-01-04T08:00:00.000Z', status: 'dry-run', ackAt: '' } };
  d.patasks.t2.paAck = { at: '2027-01-04T09:30:00.000Z', by: 'pa' };
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true' }, d);
  w.run(SA('2027-01-05'));
  assert.equal(w.db.padelivery.e1.ackAt, '2027-01-04T09:30:00.000Z');
});
test('quiet hours: an evening run holds reminders (logged once as deferred)', () => {
  const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true' }, DATA());
  const out = w.run(SA('2027-01-07', '20:00'));
  assert.ok(out.results.deferred >= 1); assert.equal(out.results.dryRun, 0);
  assert.equal(w.run(SA('2027-01-07', '20:15')).written, 0);
});
test('the script holds no real addresses, keys or project ids', () => {
  const ids = liveIdentifiers();
  assert.ok(ids.length > 3, 'found the live identifiers to look for');
  for (const x of ids) assert.ok(!GS.includes(x), 'PAReminders.gs contains a live identifier');
  assert.doesNotMatch(GS, /AIza[0-9A-Za-z_-]{20,}/);
});

// ------------------------------------------------------------------ audit additions (2 Jan 2027)
test('the database switch: with paconfig/workflow off or missing, the script reads nothing else and writes nothing', () => {
  for (const sw of [{ workflow: { on: false } }, {}]) {
    const w = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true', DRY_RUN: 'false', REPEATS_ENABLED: 'true', EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true', EMAIL_TESTED: 'true' }, { ...DATA(), paconfig: sw });
    const out = w.run(SA('2027-01-05', '09:00'));
    assert.match(out.error, /switched off/); assert.deepEqual(w.writes, []); assert.deepEqual(w.reads, ['paconfig/workflow']);
  }
  const broken = fakeWorld({ ...BASE_PROPS, WRITE_LOG: 'true' }, DATA(), (m, parts) => parts[0] === 'paconfig');
  assert.match(broken.run(SA('2027-01-05', '09:00')).error, /Stopped before doing anything/); assert.deepEqual(broken.writes, []);
});
test('retry after a crash: the email was queued but the log was not saved, so the next run does not send a second copy', () => {
  const props = { ...BASE_PROPS, WRITE_LOG: 'true', DRY_RUN: 'false', EMAIL_ENABLED: 'true', EMAIL_CONFIGURED: 'true', EMAIL_TESTED: 'true' };
  let logDown = true;
  const w = fakeWorld(props, DATA(), (m, parts) => logDown && m === 'post' && parts[0] === 'padelivery');
  const now = SA('2027-01-07', '09:00');
  w.run(now);
  const first = Object.keys(w.db.outbox || {}).length;
  assert.ok(first > 0, 'emails were queued'); assert.equal(Object.keys(w.db.padelivery).length, 0, 'but the log write failed');
  logDown = false;
  w.run(now + 15 * 6e4);
  assert.equal(Object.keys(w.db.outbox).length, first, 'no second copy');
  assert.ok(Object.values(w.db.padelivery).some(e => e.status === 'sent'), 'the log catches up');
});
test('repeated work that might be about AI starts with Josh, unchecked', () => {
  const data = DATA(); data.parepeat = { bot: { title: 'Check the booking bot invoices', every: 'month', first: '2027-01-09', since: '2027-01-09', lead: 5, last: '', on: true } };
  const w = fakeWorld({ ...BASE_PROPS, DRY_RUN: 'false', REPEATS_ENABLED: 'true' }, data);
  w.run(SA('2027-01-05', '09:00'));
  const t = w.db.patasks['r_bot_2027-01-09'];
  assert.equal(t.owner, 'josh'); assert.equal(t.routeChecked, false);
});
