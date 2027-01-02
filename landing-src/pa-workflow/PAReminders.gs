/**
 * Josh's Desk: PA reminder scheduler (Google Apps Script). DRAFT, NOT INSTALLED ANYWHERE.
 *
 * What it would do every 15 minutes: read the desk's tasks, work out which reminders and escalations are due
 * (landing/pa/workflow.js: planReminders), and hand them to the delivery adapters. Optionally make repeated
 * tasks that are due, so they no longer depend on someone opening the desk.
 *
 * Safe by default. With no Script properties set beyond the login, it only READS and writes its plan to the
 * Apps Script log. Each extra step needs its own property:
 *   WRITE_LOG=true         also save the plan to Firestore padelivery (as "dry-run" entries) so the desk shows it
 *   DRY_RUN=false          allow real channels at all (default true: every channel is treated as off)
 *   EMAIL_ENABLED / EMAIL_CONFIGURED / EMAIL_TESTED = true   the email channel (queues kind 'pareminder' in the
 *                          mailer outbox). All three must be true, and DRY_RUN=false, or it stays a dry run.
 *   REPEATS_ENABLED=true   make due repeated tasks (only when DRY_RUN=false)
 * Push: not built. WhatsApp: not wired to reminders.
 *
 * Setup (at launch, by Joshua): add this file and a copy of landing/pa/workflow.js (as workflow.gs) to an Apps Script
 * project, add the Script properties below, publish the draft rules, then run setup().
 *   FIREBASE_API_KEY, FIREBASE_PROJECT   the desk's Firebase web key and project id (public values)
 *   DB_LOGIN, DB_PASSWORD                a database login made for this script (paSched() in the rules)
 *   PA_EMAIL, JOSH_EMAIL                 who reminders go to
 * Nothing in this file names a real account, address or key.
 */
const PR_DEFAULTS = { DRY_RUN: 'true', WRITE_LOG: 'false', REPEATS_ENABLED: 'false', EMAIL_ENABLED: 'false', EMAIL_CONFIGURED: 'false', EMAIL_TESTED: 'false' };
const PR_LOCK_MS = 1000;

function prProp_(k) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  return v == null || v === '' ? (PR_DEFAULTS[k] || '') : String(v);
}
const prOn_ = k => prProp_(k) === 'true';

/** Run once at launch: checks the login and starts the 15-minute timer. */
function setup() {
  ['FIREBASE_API_KEY', 'FIREBASE_PROJECT', 'DB_LOGIN', 'DB_PASSWORD'].forEach(k => { if (!prProp_(k)) throw new Error('Add the Script property ' + k + ' first.'); });
  prSignIn_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runReminders').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runReminders').timeBased().everyMinutes(15).create();
  Logger.log(JSON.stringify(runReminders()));
}

/** The timer calls this. */
function runReminders() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(PR_LOCK_MS)) return { skipped: 'previous run still busy' };
  try { return prRun_(Date.now()); } finally { lock.releaseLock(); }
}

/** One run at time `now`. Returns a summary; writes only what the properties allow. */
function prRun_(now) {
  const F = PAFlow, dry = prProp_('DRY_RUN') !== 'false', writeLog = prOn_('WRITE_LOG');
  const out = { dryRun: dry, writeLog: writeLog, planned: 0, written: 0, repeatsMade: 0, error: '' };
  let db, tasks, log, rules = [];
  try {
    db = prDb_(prSignIn_());
    // the same database switch as the desk: with paconfig/workflow off (or missing) the script does nothing at all
    const sw = db.get('paconfig/workflow');
    if (!sw || sw.on !== true) { out.error = 'Workflow switched off in paconfig/workflow: nothing done.'; Logger.log(out.error); return out; }
    tasks = db.list('patasks');
    log = db.list('padelivery');
    if (prOn_('REPEATS_ENABLED') && !dry) rules = db.list('parepeat');
  } catch (e) {
    out.error = 'Stopped before doing anything: ' + e.message; // nothing half-done: no writes happen before all reads work
    Logger.log(out.error);
    return out;
  }
  const today = F.local(now).day, at = new Date(now).toISOString();
  // 1) repeated tasks (same ids as the desk, so the desk and this script never make one twice)
  for (const r of rules) {
    const due = F.dueRepeats(r, today, tasks.map(t => t.id));
    for (const m of due.make) {
      const t = F.newTask({ id: m.id, title: r.title, notes: r.notes || '', cat: r.cat || 'Other', due: m.due, repeat: r.id, nextAction: r.nextAction || '',
        owner: r.owner === 'josh' ? 'josh' : F.route({ title: r.title, notes: r.notes }).owner, source: { kind: 'recurring', ref: r.id }, needsApproval: !!r.needsApproval },
        { by: 'scheduler', now: now });
      const rr = F.route({ title: r.title, notes: r.notes });
      if (r.owner !== 'josh' && rr.owner === 'josh') { t.ownerWhy = rr.reason; t.routeChecked = !rr.check ? t.routeChecked : false; }
      if (t.routeChecked === true) t.routeChecked = false; // only Josh confirms a route (and the draft rules refuse anything else)
      const doc = Object.assign({}, t, { createdName: 'Repeated task', amount: Number(r.amount) || 0, payee: r.payee || '', place: r.place || '', paidOn: '', payRef: '', files: 0,
        cc: Array.isArray(r.cc) ? r.cc : [], updatedAt: at, updatedBy: 'scheduler', updatedName: 'Repeated task' });
      delete doc.id;
      if (db.create('patasks', m.id, doc)) { out.repeatsMade++; tasks.push(t); }
    }
    if (due.last && due.last !== (r.last || '')) db.patch('parepeat/' + r.id, { last: due.last, lastAt: at, lastBy: 'scheduler' });
  }
  // 2) the PA acknowledged a task: stamp the reminders she had for it
  if (writeLog) {
    for (const e of log) {
      if (e.to !== 'pa' || e.ackAt || !(e.status === 'sent' || e.status === 'dry-run')) continue;
      const t = tasks.find(x => x.id === e.taskId);
      if (t && t.paAck && t.paAck.at >= e.at) { db.patch('padelivery/' + e.id, { ackAt: t.paAck.at }); e.ackAt = t.paAck.at; }
    }
  }
  // 3) reminders and escalations
  const live = tasks.filter(t => !(t.status === 'done' && t.cancelled && t.cancelled.at));
  const plan = F.planReminders(live, now);
  out.planned = plan.length;
  const people = { pa: prProp_('PA_EMAIL'), josh: prProp_('JOSH_EMAIL') };
  const res = F.deliverSync(plan, { now: now, channels: [prEmail_(db, dry, people)], people: people, log: log });
  const fresh = res.log.slice(log.length);
  out.results = { dryRun: res.dry, sent: res.sent, failed: res.failed, deferred: res.deferred, skipped: res.skipped };
  fresh.forEach(e => Logger.log([e.status, e.to, e.kind, e.text, e.error || ''].join(' | ')));
  if (writeLog) fresh.forEach(e => { const id = (e.key + ':' + e.status + ':' + (e.attempt || 0)).replace(/\//g, '_'); if (db.create('padelivery', id, e)) out.written++; });
  return out;
}

/** The email channel: queues a short email in the mailer outbox (the mailer sends it). Off unless all switches are on. */
function prEmail_(db, dry, people) {
  return {
    name: 'email', enabled: !dry && prOn_('EMAIL_ENABLED'), configured: prOn_('EMAIL_CONFIGURED') && !!people.pa && !!people.josh, tested: prOn_('EMAIL_TESTED'),
    send: msg => {
      if (!msg.to || msg.to.indexOf('@') < 0) throw new Error('no address for ' + msg.to);
      // one outbox id per reminder: if this run dies after queueing the email but before the log is saved, the next
      // run's create meets the existing email (409) and counts it as queued instead of sending a second copy
      const at = new Date().toISOString(), id = 'rem_' + String(msg.key || Utilities_uuid_()).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);
      db.create('outbox', id, { kind: 'pareminder', taskId: msg.taskId, to: [msg.to], cc: [], sendAs: '', fromName: "Josh's Desk", subject: msg.text.slice(0, 180),
        body: msg.text + '\n\nOpen it: https://cityclubops.co.za/pa/?task=' + encodeURIComponent(msg.taskId), filename: '', pdf: '', sendAt: at, status: 'queued', at: at, by: 'scheduler' }, true);
      return { id: id };
    }
  };
}
function Utilities_uuid_() { return typeof Utilities !== 'undefined' ? Utilities.getUuid() : String(Math.random()).slice(2); }

// ---------------------------------------------------------------- Firestore over REST (same pattern as Mailer.gs / Inbox.gs)
function prSignIn_() {
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + prProp_('FIREBASE_API_KEY'), {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ email: prProp_('DB_LOGIN'), password: prProp_('DB_PASSWORD'), returnSecureToken: true }),
  });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.idToken) throw new Error('could not sign in to the desk database (' + ((j.error && j.error.message) || r.getResponseCode()) + ')');
  return j.idToken;
}
function prDb_(tok) {
  const base = 'https://firestore.googleapis.com/v1/projects/' + prProp_('FIREBASE_PROJECT') + '/databases/(default)/documents/';
  const call = (method, url, body) => UrlFetchApp.fetch(url, { method: method, contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + tok }, payload: body ? JSON.stringify(body) : undefined });
  return {
    list(col) {
      const all = []; let page = '';
      for (let n = 0; n < 50; n++) {
        const r = call('get', base + col + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
        if (r.getResponseCode() !== 200) throw new Error('could not read ' + col + ' (' + r.getResponseCode() + ')');
        const j = JSON.parse(r.getContentText() || '{}');
        (j.documents || []).forEach(d => { const o = prFrom_({ mapValue: { fields: d.fields || {} } }); o.id = d.name.split('/').pop(); all.push(o); });
        page = j.nextPageToken || ''; if (!page) break;
      }
      return all;
    },
    // one document, or null if there is none; any other failure throws (so the run stops before writing)
    get(name) {
      const r = call('get', base + name.split('/').map(encodeURIComponent).join('/'));
      if (r.getResponseCode() === 404) return null;
      if (r.getResponseCode() !== 200) throw new Error('could not read ' + name + ' (' + r.getResponseCode() + ')');
      const d = JSON.parse(r.getContentText() || '{}');
      return prFrom_({ mapValue: { fields: d.fields || {} } });
    },
    // create only: an existing document is left alone (returns false). strict = throw on any other failure.
    create(col, id, obj, strict) {
      const r = call('post', base + col + '?documentId=' + encodeURIComponent(id), { fields: prTo_(obj).mapValue.fields });
      if (r.getResponseCode() === 409) return false;
      if (r.getResponseCode() !== 200) { if (strict) throw new Error('database ' + r.getResponseCode()); Logger.log('Could not save ' + col + '/' + id + ': ' + r.getResponseCode()); return false; }
      return true;
    },
    patch(name, obj) {
      const q = Object.keys(obj).map(k => 'updateMask.fieldPaths=' + k).concat('currentDocument.exists=true').join('&');
      const r = call('patch', base + name.split('/').map(encodeURIComponent).join('/') + '?' + q, { fields: prTo_(obj).mapValue.fields });
      return r.getResponseCode() === 200;
    },
  };
}
function prTo_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(prTo_) } };
  if (typeof v === 'object') { const f = {}; Object.keys(v).forEach(k => { f[k] = prTo_(v[k]); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}
function prFrom_(v) {
  if (!v || 'nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(prFrom_);
  if ('mapValue' in v) { const o = {}; Object.keys(v.mapValue.fields || {}).forEach(k => { o[k] = prFrom_(v.mapValue.fields[k]); }); return o; }
  return null;
}
