/**
 * City Club Hotels: live revenue from Beds24 (Google Apps Script).
 *
 * Add this file to the SAME Apps Script project as the mailer (Mailer.gs), which
 * already signs in to the statements database as accounts@. Every 5 minutes it
 * checks whether the site asked for fresh figures ("Refresh now"), and once a day
 * (from 6 AM) it reads this month's bookings from Beds24 by itself (and last
 * month's until the 15th) and saves them to the statements database. The site works out
 * each unit's revenue from them, split into Booking.com and direct bookings.
 *
 * The Beds24 keys stay in this script's properties. They never reach the website.
 *
 * Setup (once): see "Beds24 setup.md". In short: put a Beds24 invite code in
 * Project Settings > Script properties as BEDS24_INVITE_CODE, then run beds24Setup().
 */
const B24 = {
  api: 'https://beds24.com/api/v2',
  tz: 'Africa/Johannesburg',
  dailyAt: 6,                  // read Beds24 once a day from this hour (South African time); "Refresh now" reads it any time
  lastMonthUntilDay: 15,       // keep refreshing last month until this day of the month
};

/** Run once after adding BEDS24_INVITE_CODE. Swaps it for a lasting key, starts the timer and does a first read. */
function beds24Setup() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('MAILER_PASSWORD')) throw new Error('This goes in the same project as the mailer, which has MAILER_PASSWORD. Add it there.');
  const code = String(p.getProperty('BEDS24_INVITE_CODE') || '').trim();
  if (!code && !p.getProperty('BEDS24_REFRESH_TOKEN')) throw new Error('Add BEDS24_INVITE_CODE under Project Settings > Script properties first.');
  if (code) { // a new invite code (for example with more scopes) replaces the saved key
    const r = UrlFetchApp.fetch(B24.api + '/authentication/setup', { headers: { code: code, deviceName: 'City Club statements' }, muteHttpExceptions: true });
    const j = parse_(r);
    if (!j.refreshToken) throw new Error('Beds24 did not accept the invite code (' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200) + '). Invite codes last 24 hours, so make a new one if it is older.');
    p.setProperty('BEDS24_REFRESH_TOKEN', j.refreshToken);
    p.deleteProperty('BEDS24_INVITE_CODE');
    p.deleteProperty('BEDS24_TOKEN'); p.deleteProperty('BEDS24_TOKEN_UNTIL');
    if (j.token) saveToken_(j.token, j.expiresIn);
  }
  // only this script's timer is replaced; the mailer's stays
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'beds24Tick').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('beds24Tick').timeBased().everyMinutes(5).create();
  const res = beds24Sync_(null);
  Logger.log('Beds24 sync is running. ' + res);
}

/** Runs every 5 minutes. Reads Beds24 when the site asked ("Refresh now"), and once a day by itself. */
function beds24Tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const tok = signIn_();
    const req = getJson_(tok, 'beds24/request');
    const st = getJson_(tok, 'beds24/status');
    // once a day, from dailyAt: the last read was before today's dailyAt
    const now = new Date(), hour = Number(Utilities.formatDate(now, B24.tz, 'H'));
    const today = Utilities.formatDate(now, B24.tz, 'yyyy-MM-dd'), last = st && st.at ? Utilities.formatDate(new Date(st.at), B24.tz, 'yyyy-MM-dd') : '';
    const lastHour = st && st.at ? Number(Utilities.formatDate(new Date(st.at), B24.tz, 'H')) : -1;
    const old = !st || !st.at || (hour >= B24.dailyAt && (last < today || lastHour < B24.dailyAt));
    if (!req && !old) return;
    beds24Sync_(req, tok);
  } finally {
    lock.releaseLock();
  }
}

/** Run by hand to see what Beds24 sends back for this month (nothing is saved). */
function beds24Test() {
  const id = monthNow_(0);
  const rooms = rooms_();
  const list = bookings_(id);
  Logger.log('Rooms: ' + Object.keys(rooms).length + '. ' + id + ' bookings: ' + list.length);
  Logger.log('First booking as Beds24 sends it: ' + JSON.stringify(list[0] || null).slice(0, 1500));
  const ch = {};
  list.forEach(b => { const k = chan_(b); ch[k] = (ch[k] || 0) + 1; });
  Logger.log('Channels: ' + JSON.stringify(ch));
  const named = list.filter(b => guest_(b)).length;
  Logger.log('Bookings with a guest name: ' + named + ' of ' + list.length + (named ? '' : '. Names are missing: the invite code needs read:bookings-personal.'));
}

/** Reads the months and saves them. req: the site's request {months: [...]} or null. Returns a summary line. */
function beds24Sync_(req, tok) {
  tok = tok || signIn_();
  const prev = getJson_(tok, 'beds24/status') || {};
  const months = [monthNow_(0)];
  const day = Number(Utilities.formatDate(new Date(), B24.tz, 'd'));
  if (day <= B24.lastMonthUntilDay) months.push(monthNow_(-1));
  ((req && req.months) || []).forEach(m => { if (/^\d{4}-\d{2}$/.test(m) && months.indexOf(m) < 0 && months.length < 4) months.push(m); });
  const status = { at: new Date().toISOString(), months: prev.months || {}, error: '', counts: {}, partial: [] };
  try {
    const rooms = rooms_();
    for (const id of months) {
      if (Date.now() - RUN_START > 240000) { status.partial.push(id); continue; } // out of time: next run
      const list = bookings_(id);
      const chans = [], b = [];
      for (const x of list) {
        const c = chan_(x);
        let ci = chans.indexOf(c); if (ci < 0) { chans.push(c); ci = chans.length - 1; }
        b.push([x.id, x.propertyId, x.roomId, String(x.arrival || '').slice(0, 10), String(x.departure || '').slice(0, 10), String(x.status || ''), ci, Number(x.price) || 0, guest_(x)]);
      }
      const doc = { month: id, at: new Date().toISOString(), rooms: rooms, chans: chans, b: b };
      putJson_(tok, 'beds24/' + id, doc);
      status.months[id] = doc.at; status.counts[id] = b.length;
    }
  } catch (e) {
    status.error = String((e && e.message) || e).slice(0, 300);
  }
  // keep the list of saved months short: the last 6
  status.creditsLeft = B24.creditsLeft;
  Object.keys(status.months).sort().reverse().slice(6).forEach(k => delete status.months[k]);
  putJson_(tok, 'beds24/status', status);
  if (req) delete_(tok, 'beds24/request');
  return status.error ? 'Failed: ' + status.error : 'Saved ' + months.map(m => m + ' (' + status.counts[m] + ' bookings)').join(', ');
}

/* ---------------------------------------------------------------- Beds24 */
/** A short code for the guest's name, so the site can tell an extension (same guest, next booking)
    from a new guest for changeovers. The name itself is never saved. Needs read:bookings-personal. */
function guest_(b) {
  const n = [b.firstName, b.lastName].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!n) return '';
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, n).slice(0, 6).map(x => ('0' + (x & 255).toString(16)).slice(-2)).join('');
}
function monthNow_(add) {
  const y = Number(Utilities.formatDate(new Date(), B24.tz, 'yyyy')), m = Number(Utilities.formatDate(new Date(), B24.tz, 'M')) + add;
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
}
/** Text that says where a booking came from. The site counts it as Booking.com when it names Booking.com. */
function chan_(b) {
  return [b.channel, b.apiSource, b.referer].filter(x => x != null && String(x).trim() !== '').map(String).join(' | ');
}
function token_() {
  const p = PropertiesService.getScriptProperties();
  const t = p.getProperty('BEDS24_TOKEN'), until = Number(p.getProperty('BEDS24_TOKEN_UNTIL') || 0);
  if (t && Date.now() < until) return t;
  const rt = p.getProperty('BEDS24_REFRESH_TOKEN');
  if (!rt) throw new Error('The Beds24 sync is not set up yet: run beds24Setup().');
  const r = UrlFetchApp.fetch(B24.api + '/authentication/token', { headers: { refreshToken: rt }, muteHttpExceptions: true });
  const j = parse_(r);
  if (!j.token) throw new Error('Beds24 refused the saved key (' + r.getResponseCode() + '). Make a new invite code and run beds24Setup() again: ' + r.getContentText().slice(0, 150));
  saveToken_(j.token, j.expiresIn);
  return j.token;
}
function saveToken_(token, expiresIn) {
  const p = PropertiesService.getScriptProperties();
  p.setProperty('BEDS24_TOKEN', token);
  p.setProperty('BEDS24_TOKEN_UNTIL', String(Date.now() + Math.max(600, (Number(expiresIn) || 3600) - 600) * 1000));
}
const RUN_START = Date.now();
/** GET every page of a Beds24 list. When Beds24's 5-minute allowance runs out, waits for it to
    reset and carries on, as long as the run still has time (Apps Script stops a run at 6 minutes). */
function getAll_(path, query) {
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const q = Object.keys(query).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).concat('page=' + page).join('&');
    let r;
    for (let tries = 0; ; tries++) {
      r = UrlFetchApp.fetch(B24.api + path + '?' + q, { headers: { token: token_() }, muteHttpExceptions: true });
      const h = r.getHeaders() || {};
      const left = Number(h['x-five-min-limit-remaining'] || h['X-Five-Min-Limit-Remaining']);
      if (isFinite(left)) B24.creditsLeft = left;
      if (r.getResponseCode() !== 429) break;
      const wait = Math.min(300, Number(h['x-five-min-limit-resets-in'] || h['X-Five-Min-Limit-Resets-In']) || 60) + 3;
      if (tries >= 2 || Date.now() - RUN_START + wait * 1000 > 330000) throw new Error('Beds24 usage limit reached for the last 5 minutes. It tries again by itself.');
      Utilities.sleep(wait * 1000);
    }
    const j = parse_(r);
    if (r.getResponseCode() !== 200 || j.success === false) throw new Error('Beds24 ' + path + ' ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
    (j.data || []).forEach(x => out.push(x));
    if (!(j.pages && j.pages.nextPageExists)) break;
  }
  return out;
}
/** {roomId: [property name, room name]}, the same names as the Beds24 revenue report. */
function rooms_() {
  const c = CacheService.getScriptCache(), hit = c.get('b24rooms');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* read again */ } }
  const rooms = rooms0_();
  try { c.put('b24rooms', JSON.stringify(rooms), 6 * 3600); } catch (e) { /* too big to cache: read each time */ }
  return rooms;
}
function rooms0_() {
  const rooms = {};
  getAll_('/properties', { includeAllRooms: 'true' }).forEach(p => {
    (p.roomTypes || p.rooms || []).forEach(r => { rooms[r.id] = [String(p.name || 'Property ' + p.id).trim(), String(r.name || 'Room ' + r.id).trim()]; });
  });
  return rooms;
}
/** Every booking with a night in month id (YYYY-MM). Cancelled ones are left out by the site. */
function bookings_(id) {
  const y = Number(id.slice(0, 4)), m = Number(id.slice(5, 7));
  const first = id + '-01', last = Utilities.formatDate(new Date(Date.UTC(y, m, 0, 12)), 'UTC', 'yyyy-MM-dd');
  return getAll_('/bookings', { arrivalTo: last, departureFrom: first });
}

/* ---------------------------------------------------------------- statements database */
function docUrl_(path) { return docs_() + '/' + path.split('/').map(encodeURIComponent).join('/'); }
function getJson_(tok, path) {
  const r = UrlFetchApp.fetch(docUrl_(path), { headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return null;
  if (r.getResponseCode() !== 200) throw new Error('Database ' + r.getResponseCode() + ' reading ' + path + ': ' + r.getContentText().slice(0, 200));
  const f = (parse_(r).fields || {});
  try { return f.json && f.json.stringValue ? JSON.parse(f.json.stringValue) : null; } catch (e) { return null; }
}
/** Saves a doc the way the site does: the whole thing as one JSON string. */
function putJson_(tok, path, obj) {
  const body = { fields: { json: { stringValue: JSON.stringify(obj) }, at: { stringValue: new Date().toISOString() }, by: { stringValue: 'Beds24 sync' } } };
  const r = UrlFetchApp.fetch(docUrl_(path), {
    method: 'patch', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok }, payload: JSON.stringify(body),
  });
  if (r.getResponseCode() !== 200) throw new Error('Database ' + r.getResponseCode() + ' saving ' + path + ': ' + r.getContentText().slice(0, 200));
}
function delete_(tok, path) {
  UrlFetchApp.fetch(docUrl_(path), { method: 'delete', headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true });
}
function parse_(r) { try { return JSON.parse(r.getContentText() || '{}'); } catch (e) { return {}; } }
