/* City Club Hotels owner statements: register, file reading and the statement maths.
   The maths follows make_invoices.py in the owner-invoices workbook exactly.   */
'use strict';

const REG = window.HH_REGISTER;
const SET = REG.settings;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map(m => m.slice(0, 3).toLowerCase());
const FIXED_DEALS = ['Fixed rental', 'Fixed management'];
const DEALS = ['Management', 'Fixed rental', 'Fixed management', 'Company owned'];
const COMPANY = 'Company owned';
function isFixed(deal) { return FIXED_DEALS.includes(deal); }
function coOn(s) { return s.chargeCo != null ? !!s.chargeCo : toNum(s.coRate) > 0; }
const STD = [['elec', 'Electricity'], ['wifi', 'Wifi'], ['water', 'Water'], ['pool', 'Pool cleaning'], ['parking', 'Parking'], ['maint', 'Maintenance']];

const byAcc = new Map(REG.register.map((r, i) => [r.acc, Object.assign({ seq: i + 1 }, r)]));
const unitMap = new Map(REG.unitMap.map(([b, u, a]) => [norm(b) + '|' + norm(u), a]));
/* units added in the site (not in the register file): kept on their terms as unitDef {property, unit, seq, raw: {building, unit}} */
function addUnit(acc, def) {
  if (!def || !def.property) return;
  if (!byAcc.has(acc)) byAcc.set(acc, { acc, property: def.property, unit: def.unit || null, owner: '', deal: 'Management', include: 'Yes', status: 'Confirmed', seq: def.seq || byAcc.size + 1, added: true });
  if (def.raw) unitMap.set(norm(def.raw.building) + '|' + norm(def.raw.unit), acc);
}
function loadAddedUnits(overrides) {
  for (const [acc, ov] of Object.entries(overrides || {})) { const d = (ov && (ov.unitDef || (ov.prev && ov.prev.unitDef))); if (d) addUnit(acc, d); }
}
/* revenue lines that matched no unit at upload but do now */
function remapUnmatched(rev) {
  if (!rev || !rev.unmatched || !rev.unmatched.length) return 0;
  let n = 0; const keep = [];
  for (const l of rev.unmatched) {
    const acc = accountForRevenue(l.building, l.unit);
    if (!acc || !byAcc.has(acc)) { keep.push(l); continue; }
    const x = rev.byAccount[acc] = rev.byAccount[acc] || { total: 0, lines: [] };
    x.total = round2(toNum(x.total) + l.amount);
    const line = { acc, unit: l.unit, amount: l.amount };
    if (l.direct != null) { x.direct = round2(toNum(x.direct) + l.direct); Object.assign(line, { direct: l.direct, n: l.n, bk: l.bk }); }
    x.lines.push(line); n++;
  }
  rev.unmatched = keep;
  return n;
}
const unitNameMap = new Map(REG.unitMap.map(([, u, a]) => [norm(u), a]));

function norm(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' '); }
function round2(x) { return Math.round((x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }
function toNum(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  let s = String(v).replace(/[R\s]/g, '').replace(/ /g, '');
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  if (/,\d{2}$/.test(s) && !/\./.test(s)) s = s.replace(/,(\d{2})$/, '.$1');
  s = s.replace(/,/g, '');
  const n = Number(s);
  return isFinite(n) ? n : 0;
}
function isNumText(s) { return /^\(?-?R?\s?[\d\s,]*\d(\.\d+)?\)?$/.test(String(s).trim()); }
function money(v) {
  const n = round2(Math.abs(v || 0));
  const [i, d] = n.toFixed(2).split('.');
  return 'R ' + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + d;
}
function moneyNeg(v) { return v ? '(' + money(v) + ')' : money(0); }
function moneySigned(v) { return v < 0 ? '(' + money(v) + ')' : money(v); }
function pctText(p) { return (+(p * 100).toFixed(4)) + '%'; }
function monthId(y, m) { return y + '-' + String(m).padStart(2, '0'); }
function monthLabel(id) { const [y, m] = id.split('-').map(Number); return MONTHS[m - 1] + ' ' + y; }

/* ---------------------------------------------------------------- lookups */
function accountForRevenue(building, unit) {
  if (/reserve/i.test(String(building) + ' ' + String(unit)) && /city\s*club|^reserve/i.test(String(building) + ' ' + String(unit))) return 'CCRESERVE'; // City Club Reserve is its own property
  const hit = unitMap.get(norm(building) + '|' + norm(unit));
  if (hit) return hit;
  const b = norm(building), u = String(unit);
  if (b.startsWith('wex')) {
    const n = (u.match(/\d+/g) || []).pop();
    if (!n) return null;
    return ['920', '518', '512'].includes(n) ? 'WEX-920-518-512' : ('WEX-' + n);
  }
  if (b.includes('albert')) { const n = (u.match(/\d+/g) || []).pop(); return n ? 'ALB-' + n : null; }
  if (b.includes('argyle')) return 'ARGYLE';
  if (b.includes('plein')) return 'PLEIN';
  if (b.includes('bruxelles')) return 'BRUXELLES';
  if (b.includes('milner')) return 'MILNER';
  if (b.includes('harbour')) return 'HARBOUR-612';
  if (b.includes('signature')) return 'SIGNATURE';
  if (b.includes('york')) { const n = +(u.match(/\d+/) || [0])[0]; return n && n <= 7 ? 'YORK-1-7' : 'YORK-8-13'; }
  if (b.includes('braemar')) return 'BRAEMAR';
  if (b.includes('portview')) return 'PORTVIEW';
  if (b.includes('riverlands')) {
    const m = u.match(/([NS])-?\s*(\d+)/i); if (!m) return null;
    const c = m[1].toUpperCase() + m[2];
    return (c === 'N428' || c === 'N808') ? 'RIV-N428-N808' : 'RIV-' + c;
  }
  if (b.includes('city club')) return 'CITYCLUB';
  return null;
}

const EXP_LABEL = [
  [/^argyle/i, 'ARGYLE'], [/^york\s*street/i, 'YORK-1-7'], [/^york\s*8/i, 'YORK-8-13'], [/milner/i, 'MILNER'],
  [/plein/i, 'PLEIN'], [/signature/i, 'SIGNATURE'], [/harbour/i, 'HARBOUR-612'], [/bruxelles/i, 'BRUXELLES'],
  [/portview/i, 'PORTVIEW'], [/braemar/i, 'BRAEMAR'], [/n\s*-?\s*428/i, 'RIV-N428-N808'], [/city\s*club\s*reserve|^reserve/i, 'CCRESERVE'], [/^the city club$/i, 'CITYCLUB'],
];
function accountForExpense(label) {
  const t = String(label || '').trim();
  if (!t) return null;
  if (byAcc.has(t.toUpperCase())) return t.toUpperCase();
  if (/^wex\s*920/i.test(t)) return 'WEX-920-518-512';
  let m = t.match(/^wex\s*(\d+)/i); if (m) return 'WEX-' + m[1];
  m = t.match(/^(?:1 on )?albert\s*(\d+)/i); if (m) return 'ALB-' + m[1];
  for (const [re, acc] of EXP_LABEL) if (re.test(t)) return acc;
  m = t.match(/riverlands.*?([NS])-?\s*(\d+)/i); if (m) return 'RIV-' + m[1].toUpperCase() + m[2];
  const u = unitNameMap.get(norm(t)); if (u) return u;
  for (const r of byAcc.values()) if (norm(r.property + ' ' + (r.unit || '')) === norm(t) || norm(r.property) === norm(t)) return r.acc;
  return null;
}

/* ---------------------------------------------------------------- file reading */
const CDN = {
  xlsx: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
};
const loaded = {};
function loadScript(url) {
  if (!loaded[url]) loaded[url] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = url; s.onload = res;
    s.onerror = () => { delete loaded[url]; rej(new Error('Could not load a helper library. Check your internet connection and try again.')); };
    document.head.appendChild(s);
  });
  return loaded[url];
}
async function needPdfJs() {
  await loadScript(CDN.pdf);
  await loadScript(CDN.pdfWorker); // runs the worker in the page; no separate worker needed
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN.pdfWorker;
  return window.pdfjsLib;
}

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Any spreadsheet-like file -> array of rows of strings. PDFs are handled separately. */
async function readTable(file) {
  const name = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  const head = new TextDecoder('utf-8').decode(buf.slice(0, 4096));
  if (/<\s*(table|html)/i.test(head)) {
    const doc = new DOMParser().parseFromString(new TextDecoder('utf-8').decode(buf), 'text/html');
    return [...doc.querySelectorAll('tr')].map(tr => [...tr.querySelectorAll('td,th')].map(td => td.textContent.trim()));
  }
  if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) return parseCsv(new TextDecoder('utf-8').decode(buf));
  await loadScript(CDN.xlsx);
  const wb = window.XLSX.read(buf, { type: 'array' });
  let best = null, bestScore = -1;
  for (const n of wb.SheetNames) {
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' })
      .map(r => r.map(v => (typeof v === 'number' ? String(v) : String(v).trim())));
    const sc = score(rows);
    if (sc > bestScore) { best = rows; bestScore = sc; }
  }
  return best || [];
  function score(rows) { return rows.filter(r => r.some(c => /electric|wifi|\(zar\)|\d{4}\s*\(/i.test(c))).length * 1000 + rows.length; }
}

/** PDF -> items with page positions, top-down. */
async function pdfItems(file) {
  const lib = await needPdfJs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const c = await page.getTextContent();
    pages.push(c.items.filter(i => i.str && i.str.trim()).map(i => ({
      s: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width,
    })));
  }
  return pages;
}
function pdfLines(items, tol = 2.5) {
  const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const l = lines.find(l => Math.abs(l.y - it.y) <= tol);
    if (l) l.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines;
}

/* ----- revenue */
const PERIOD = /^([A-Za-z]{3,9})\s+(\d{4})\s*\(/;
function periodOf(text) {
  const m = PERIOD.exec(String(text).trim());
  if (!m) return null;
  const i = SHORT.indexOf(m[1].slice(0, 3).toLowerCase());
  return i < 0 ? null : { year: +m[2], month: i + 1 };
}
function rowsToRevenue(rows) {
  const lines = []; let building = null, period = null;
  for (const r of rows) {
    const a = String(r[0] ?? '').trim(), b = String(r[1] ?? '').trim();
    if (!a) continue;
    const p = periodOf(b);
    if (p) { building = a; period = period || p; continue; }
    if (/^total/i.test(a)) continue;
    if (!building || !isNumText(b)) continue;
    lines.push({ building, unit: a, amount: toNum(b) });
  }
  return { lines, period };
}
async function readRevenue(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    const pages = await pdfItems(file);
    const rows = [];
    for (const items of pages) for (const l of pdfLines(items)) {
      const text = l.items.map(i => i.s).join(' ');
      const m = /([A-Za-z]{3,9}\s+\d{4})\s*\(/.exec(text);
      if (m) { rows.push([text.slice(0, m.index).trim(), text.slice(m.index)]); continue; }
      const nums = l.items.filter(i => /^-?[\d,\s]+\.\d{2}$/.test(i.s));
      if (!nums.length) { if (/^total/i.test(text)) rows.push(['Total', '']); continue; }
      const label = l.items.filter(i => i.x < nums[0].x).map(i => i.s).join(' ').trim();
      rows.push([label, nums[0].s]);
    }
    return rowsToRevenue(rows);
  }
  return rowsToRevenue(await readTable(file));
}
/** Months uploaded before City Club Reserve had its own statement: move its rooms off The City Club. */
function splitReserve(rev) {
  const cc = rev && rev.byAccount && rev.byAccount.CITYCLUB;
  if (!cc || !byAcc.has('CCRESERVE')) return false;
  const move = (cc.lines || []).filter(l => /^reserve/i.test(String(l.unit || '')));
  if (!move.length) return false;
  const amt = round2(move.reduce((t, l) => t + toNum(l.amount), 0));
  cc.lines = cc.lines.filter(l => !move.includes(l)); cc.total = round2(toNum(cc.total) - amt);
  const rs = rev.byAccount.CCRESERVE = rev.byAccount.CCRESERVE || { total: 0, lines: [] };
  rs.lines = rs.lines.concat(move.map(l => Object.assign({}, l, { acc: 'CCRESERVE' }))); rs.total = round2(toNum(rs.total) + amt);
  return true;
}
function mapRevenue(lines) {
  const byAccount = {}, unmatched = [];
  for (const l of lines) {
    const acc = accountForRevenue(l.building, l.unit);
    if (!acc || !byAcc.has(acc)) { unmatched.push(l); continue; }
    const x = byAccount[acc] = byAccount[acc] || { total: 0, lines: [] };
    x.total = round2(x.total + l.amount);
    const line = { acc, unit: l.unit, amount: l.amount };
    if (l.direct != null) { x.direct = round2(toNum(x.direct) + l.direct); line.direct = l.direct; line.n = l.n; line.bk = l.bk; }
    if (l.co != null) { x.co = toNum(x.co) + l.co; x.coArr = toNum(x.coArr) + toNum(l.coArr); x.coMid = toNum(x.coMid) + toNum(l.coMid); }
    x.lines.push(line);
  }
  return { byAccount, unmatched };
}

/* ---------------------------------------------------------------- Beds24 live revenue
   The Beds24 sync (an Apps Script next to the mailer) saves each month's bookings as
   { month, at, rooms: {roomId: [property, room]}, chans: [channel text], b: [[id, propertyId,
   roomId, arrival, departure, status, chanIndex, price]] }. A stay's price is spread evenly over
   its nights and this month gets its own nights, the way the Beds24 revenue report splits a stay
   across months. Booking.com bookings are booking revenue; everything else (direct, website,
   cash, other channels) is direct bookings. */
const B24_SKIP = /cancel|black|inquiry|enquiry/i;
function isBookingCom(ch) {
  return String(ch || '').split('|').map(x => x.trim().toLowerCase()).some(x => x === 'booking' || x === 'bookingcom' || x.includes('booking.com'));
}
function dayNo(d) { const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, dd) / 864e5; }
function beds24Lines(doc, id) {
  const [y, m] = id.split('-').map(Number);
  const from = Date.UTC(y, m - 1, 1) / 864e5, to = Date.UTC(y, m, 1) / 864e5;
  const rooms = doc.rooms || {}, chans = doc.chans || [], by = new Map();
  for (const b of doc.b || []) {
    const [bid, prop, room, arr, dep, status, ci, price] = b;
    if (B24_SKIP.test(String(status || ''))) continue;
    const a = dayNo(arr), d = Math.max(dayNo(dep), a + 1); // a same-day stay counts as one night
    const nights = d - a, inMonth = Math.min(d, to) - Math.max(a, from);
    if (inMonth <= 0 || !isFinite(inMonth)) continue;
    const amount = round2(toNum(price) * inMonth / nights);
    const bc = isBookingCom(chans[ci]);
    const key = String(room);
    const nm = rooms[key] || ['Beds24 property ' + prop, 'Room ' + room];
    const l = by.get(key) || by.set(key, { building: nm[0], unit: nm[1], amount: 0, direct: 0, n: 0, bk: [] }).get(key);
    if (bc) l.amount = round2(l.amount + amount); else l.direct = round2(l.direct + amount);
    l.n++; l.bk.push([bid, String(arr).slice(0, 10), String(dep).slice(0, 10), inMonth, bc ? 1 : 0, amount, chans[ci] || '']);
  }
  changeovers(doc, from, to, by, rooms);
  return [...by.values()].filter(l => l.amount || l.direct || l.co);
}
/* Changeovers: every new stay in a room is one, and a long stay gets another every 3rd day
   (day 3, 6, 9… after arrival, while the guest is still there). A booking that follows straight
   on from the previous one in the same room under the same guest name is the same stay being
   extended, so it adds no new arrival. Counted on the day it happens, so a stay across two
   months is split between them. Booking rows carry a short hash of the guest name (index 8). */
function changeovers(doc, from, to, by, rooms) {
  const per = new Map();
  for (const b of doc.b || []) {
    if (B24_SKIP.test(String(b[5] || ''))) continue;
    const a = dayNo(b[3]); if (!isFinite(a)) continue;
    const k = String(b[2]); (per.get(k) || per.set(k, []).get(k)).push({ a, d: Math.max(dayNo(b[4]), a + 1), h: b[8] || '' });
  }
  for (const [room, list] of per) {
    list.sort((x, y) => x.a - y.a || x.d - y.d);
    const stays = [];
    for (const x of list) {
      const last = stays[stays.length - 1];
      if (last && x.h && x.h === last.h && x.a <= last.d) { last.d = Math.max(last.d, x.d); continue; } // same guest extending
      stays.push(Object.assign({}, x));
    }
    let arr = 0, mid = 0;
    for (const st of stays) for (let day = st.a, n = 0; day < st.d; day += 3, n++) if (day >= from && day < to) { if (n) mid++; else arr++; }
    if (!arr && !mid) continue;
    const nm = rooms[room] || ['Beds24 property ?', 'Room ' + room];
    const l = by.get(room) || by.set(room, { building: nm[0], unit: nm[1], amount: 0, direct: 0, n: 0, bk: [] }).get(room);
    Object.assign(l, { co: arr + mid, coArr: arr, coMid: mid });
  }
}
/** Beds24 bookings for month `id`, mapped to units like an upload, marked live. */
function beds24Revenue(doc, id) {
  const lines = beds24Lines(doc, id);
  const rev = mapRevenue(lines);
  rev.live = { at: doc.at, bookings: lines.reduce((t, l) => t + l.n, 0) };
  return rev;
}
/** Totals of a month's Beds24 bookings, per building and per channel. */
function beds24Totals(doc, id) {
  const lines = beds24Lines(doc, id), blds = new Map(), chans = new Map();
  const t = { booking: 0, direct: 0, n: 0 };
  for (const l of lines) {
    const b = blds.get(l.building) || blds.set(l.building, { name: l.building, booking: 0, direct: 0, n: 0 }).get(l.building);
    b.booking = round2(b.booking + l.amount); b.direct = round2(b.direct + l.direct); b.n += l.n;
    t.booking = round2(t.booking + l.amount); t.direct = round2(t.direct + l.direct); t.n += l.n;
    for (const k of l.bk) { const c = chans.get(k[6]) || chans.set(k[6], { ch: k[6], bc: !!k[4], n: 0, amount: 0 }).get(k[6]); c.n++; c.amount = round2(c.amount + k[5]); }
  }
  return Object.assign(t, { buildings: [...blds.values()], chans: [...chans.values()].sort((a, b) => b.amount - a.amount), lines });
}

/* ----- expenses */
function stdKey(h) {
  h = norm(h);
  if (/^electric/.test(h)) return 'elec';
  if (/^wi-?fi/.test(h)) return 'wifi';
  if (/^water/.test(h)) return 'water';
  if (/^pool/.test(h)) return 'pool';
  if (/^parking/.test(h)) return 'parking';
  if (/^maint/.test(h)) return 'maint';
  return null;
}
/** Settle what an expense row means. "Other" pairs are expenses unless the sheet's
    own total only adds up with the other-income column left out. */
function finishExpenseRow(r) {
  const stdSum = STD.reduce((t, [k]) => t + (r.std[k] || 0), 0);
  const all = r.others.reduce((t, o) => t + o.amount, 0);
  const incomeCol = r.others.filter(o => o.incomeCol);
  const incomeSum = incomeCol.reduce((t, o) => t + o.amount, 0);
  let income = [];
  if (incomeSum && r.total != null && Math.abs(stdSum + all - r.total) > 0.5 && Math.abs(stdSum + all - incomeSum - r.total) <= 0.5) income = incomeCol;
  const items = STD.filter(([k]) => r.std[k]).map(([k, label]) => ({ label, amount: r.std[k] }))
    .concat(r.others.filter(o => !income.includes(o) && o.amount).map(o => ({ label: o.label || 'Other expense', amount: o.amount })));
  return {
    label: r.label, acc: accountForExpense(r.label), owner: r.owner || '', items,
    otherIncome: income.length ? { desc: income.map(o => o.label).join(' / '), amount: round2(incomeSum) } : null,
    total: r.total, note: (r.note || '').trim(),
  };
}
function rowsToExpenses(rows) {
  const h = rows.findIndex(r => r.some(c => /^electric/i.test(String(c).trim())) || r.filter(c => stdKey(c)).length >= 2);
  if (h < 0) throw new Error('This does not look like the expenses sheet: no Electricity or Wifi column was found.');
  const head = rows[h].map(c => String(c).trim());
  let labelCol = head.findIndex(c => /^(unit|statement|account|apartment|property)/i.test(c));
  if (labelCol < 0) labelCol = 0;
  const ownerCol = head.findIndex(c => /^owner$/i.test(c));
  const noteCol = head.findIndex(c => /note/i.test(c));
  let totalCol = head.findIndex(c => /^total expenses$/i.test(c));
  if (totalCol < 0) totalCol = head.findIndex(c => /^total expense/i.test(c));
  const pairs = [];
  head.forEach((c, i) => {
    if (/description/i.test(c)) {
      let a = i + 1; while (a < head.length && !/amount/i.test(head[a]) && a - i < 3) a++;
      pairs.push({ d: i, a: /amount/i.test(head[a] || '') ? a : -1, income: /income/i.test(c) });
    }
  });
  const out = [];
  for (const r of rows.slice(h + 1)) {
    const label = String(r[labelCol] ?? '').trim();
    if (!label || /^total/i.test(label) || label.length > 60) continue;
    const rec = { label, owner: ownerCol >= 0 ? r[ownerCol] : '', std: {}, others: [], note: noteCol >= 0 ? r[noteCol] : '', total: null };
    head.forEach((c, i) => { const k = stdKey(c); if (k) rec.std[k] = toNum(r[i]); });
    for (const p of pairs) {
      const amount = p.a >= 0 ? toNum(r[p.a]) : 0, d = String(r[p.d] ?? '').trim();
      if (d || amount) rec.others.push({ label: d, amount, incomeCol: p.income });
    }
    if (totalCol >= 0 && String(r[totalCol] ?? '').trim() !== '') rec.total = toNum(r[totalCol]);
    out.push(finishExpenseRow(rec));
  }
  return out;
}
/** The expenses sheet printed to PDF from Google Sheets. Cells are placed by the
    header positions; wrapped cells sit a little above or below their row. */
function pdfToExpenses(pages) {
  const out = [];
  for (const items of pages) {
    const hdr = items.find(i => /^electricity$/i.test(i.s));
    if (!hdr) continue;
    const heads = items.filter(i => Math.abs(i.y - hdr.y) < 3).sort((a, b) => a.x - b.x)
      .map(i => ({ name: i.s, left: i.x }));
    const find = re => heads.find(hh => re.test(hh.name));
    const owner = find(/^owner$/i), totalA = find(/^total expense$/i), totalB = find(/^total expenses$/i);
    const firstDesc = heads.find(hh => /description/i.test(hh.name));
    const other1 = heads.find(hh => /description/i.test(hh.name) && !/income/i.test(hh.name));
    const labelMax = owner ? owner.left - 12 : 68;
    const colAt = x => { let c = null; for (const hh of heads) if (x >= hh.left - 1) c = hh; return c; };
    const body = items.filter(i => i.y < hdr.y - 2);
    const anchors = body.filter(i => i.x < labelMax && !/^(total|other income is|for a )/i.test(i.s))
      .map(i => ({ a: i, parts: [] }));
    if (!anchors.length) continue;
    for (const i of body) {
      if (i.x < labelMax) continue;
      let best = null, bd = 99;
      for (const an of anchors) { const d = Math.abs(an.a.y - i.y); if (d < bd) { bd = d; best = an; } }
      if (best && bd <= 4.6) best.parts.push(i);
    }
    const descStart = firstDesc ? firstDesc.left - 6 : 240;
    const noteStart = totalB ? totalB.left - 2 : 480;
    for (const an of anchors) {
      const rec = { label: an.a.s, owner: '', std: {}, others: [], note: '', total: null };
      const toks = [];
      for (const i of an.parts.sort((a, b) => a.x - b.x)) {
        const m = i.s.match(/^(-?[\d,]+(?:\.\d+)?)\s+(.+)$/);
        if (m && !isNumText(i.s)) { toks.push({ s: m[1], x: i.x, r: i.x + 1, lead: true }); toks.push({ s: m[2], x: i.x + 4, r: i.x + i.w }); }
        else toks.push({ s: i.s, x: i.x, r: i.x + i.w });
      }
      let pending = [], pendX = null;
      for (const t of toks) {
        const num = isNumText(t.s);
        if (!num) {
          if (t.x < (totalA ? totalA.left : 100)) { rec.owner = (rec.owner + ' ' + t.s).trim(); continue; }
          if (t.x >= noteStart) { rec.note = (rec.note + ' ' + t.s).trim(); continue; }
          if (t.x >= descStart) { if (pendX === null) pendX = t.x; pending.push(t.s); }
          continue;
        }
        const col = colAt(t.lead ? t.x : t.r - 1);
        if (!col) continue;
        if (col === totalB || col === totalA) { if (rec.total === null || col === totalB) rec.total = toNum(t.s); continue; }
        const k = stdKey(col.name);
        if (k && t.r <= descStart + 4) { rec.std[k] = toNum(t.s); continue; }
        if (t.x >= descStart - 30 && t.r > descStart + 4) {
          rec.others.push({ label: pending.join(' / '), amount: toNum(t.s), incomeCol: other1 ? (pendX ?? t.x) < other1.left - 6 : false });
          pending = []; pendX = null;
        }
      }
      if (!rec.owner || /^\d/.test(rec.owner)) rec.owner = '';
      out.push(finishExpenseRow(rec));
    }
  }
  if (!out.length) throw new Error('No expense rows were found in this PDF. Download the sheet as .xlsx or .csv instead.');
  return out;
}
async function readExpenses(file) {
  if (file.name.toLowerCase().endsWith('.pdf')) return pdfToExpenses(await pdfItems(file));
  return rowsToExpenses(await readTable(file));
}

/** Sniff a dropped file: is it the revenue export or the expenses sheet? */
async function readAny(file) {
  const errors = [];
  try {
    const rev = await readRevenue(file);
    if (rev.period && rev.lines.length) return { kind: 'revenue', data: rev };
  } catch (e) { errors.push(e.message); }
  try {
    const exp = await readExpenses(file);
    if (exp.length) return { kind: 'expenses', data: exp };
  } catch (e) { errors.push(e.message); }
  throw new Error(errors.find(e => /library|internet/.test(e)) ||
    'This file is neither the revenue export (a Beds24 report with a heading like "Sep 2026 (ZAR)") nor the expenses sheet (with Electricity and Wifi columns).');
}

/* ---------------------------------------------------------------- statements */
/* Seasonal fixed amount: ov.season = {peak, off, months: [peak month numbers]}. Default peak is October to April. */
const PEAK = [10, 11, 12, 1, 2, 3, 4];
const isSeasonal = ov => !!(ov && ov.season && ov.season.peak != null && ov.season.off != null);
function seasonAmount(season, month) { return toNum((season.months || PEAK).includes(month) ? season.peak : season.off); }
function seasonText(season) {
  const ms = (season.months || PEAK).slice().sort((a, b) => ((a + 2) % 12) - ((b + 2) % 12)); // runs from October round
  const nm = n => MONTHS[n - 1].slice(0, 3);
  const runs = []; for (const n of ms) { const last = runs[runs.length - 1]; if (last && (last[1] % 12) + 1 === n) last[1] = n; else runs.push([n, n]); }
  return runs.map(([a, b]) => a === b ? nm(a) : nm(a) + ' to ' + nm(b)).join(', ');
}
function fixedFor(r, month, ov) {
  if (isSeasonal(ov)) return seasonAmount(ov.season, month);
  if (ov && ov.fixed != null) return ov.fixed;
  if (REG.schedule[r.acc]) return REG.schedule[r.acc][month - 1] || 0;
  return r.fixed || 0;
}
/* ---------------------------------------------------------------- owners and unit terms
   ctx = { overrides: {acc: terms}, owners: {id: owner} }.
   terms: ownerId, deal, mgmtPct, fixed, chargeCo, coRate, active, dealConfirmed (+ legacy owner/email)
   A change can start from a month: terms.from = 'YYYY-MM', terms.prev = what applied before it. */
function ownerSlug(name) { return 'o-' + norm(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function termsFor(ov, id) {
  if (!ov) return {};
  if (ov.from && id && id < ov.from) return ov.prev || {};
  return ov;
}
function isCtx(x) { return x && typeof x === 'object' && ('overrides' in x || 'owners' in x); }
function unitTerms(acc, id, ctx) { return termsFor(((ctx && ctx.overrides) || {})[acc], id); }
function ownerIdOf(r, t) {
  if (t.ownerId !== undefined) return t.ownerId || '';
  if (t.owner != null) return t.owner ? ownerSlug(t.owner) : '';
  return r.owner ? ownerSlug(r.owner) : '';
}
/** Owners from the register, merged with the saved owner list. */
function ownerBook(saved) {
  const book = {};
  for (const r of byAcc.values()) {
    if (!r.owner) continue;
    const id = ownerSlug(r.owner);
    if (!book[id]) book[id] = { id, name: r.owner, company: r.company || '', email: r.email || '', phone: '', bank: '', notes: '', split: r.split || '', archived: false, fromRegister: true };
  }
  for (const [id, o] of Object.entries(saved || {})) book[id] = Object.assign({}, book[id] || {}, o, { id });
  return book;
}
/** Who a unit belongs to and on what terms, in a given month. */
function resolveUnit(r, id, ctx) {
  const t = unitTerms(r.acc, id, ctx);
  const ownerId = ownerIdOf(r, t);
  const o = ownerId ? ((ctx && ctx.owners) || {})[ownerId] : null;
  const deal = t.deal || (r.deal === 'Own unit' ? COMPANY : r.deal) || 'Management';
  const coRate = t.coRate != null ? t.coRate : (r.changeover === 'Yes' ? (r.coRate || 0) : 0);
  // the company named on the invoice: the owner's entity for this building, then the register's, then the owner's own
  const be = o && o.entities && o.entities[r.property], ent = be && be.company ? be : r.entity && r.entity.company ? r.entity : o ? { company: o.company || '', regNo: o.regNo || '', vatNo: o.vatNo || '' } : { company: r.company || '' };
  return {
    r, t, ownerId, deal, coRate,
    active: t.active != null ? !!t.active : true, // every unit gets a statement
    name: o ? o.name : (t.owner ?? r.owner ?? ''),
    email: o ? (o.email || '') : (t.email ?? r.email ?? ''),
    company: ent.company || '', regNo: ent.regNo || '', vatNo: ent.vatNo || '',
    split: o ? (o.split || '') : (r.split || ''),
    mgmtPct: t.mgmtPct ?? (r.mgmtPct != null ? r.mgmtPct : SET['Default management fee %']),
    otaPct: t.otaPct ?? (r.otaPct != null ? r.otaPct : SET['Default OTA commission %']),
    directPct: t.directPct ?? (r.directPct != null ? r.directPct : SET['Default direct booking fee %']),
    chargeCo: t.chargeCo != null ? !!t.chargeCo : coRate > 0,
    fixed: t.fixed,
    season: isSeasonal(t) ? t.season : null,
    confirmed: !!t.dealConfirmed || r.status !== 'To confirm',
    pool: t.pool !== false,
  };
}
/** Units that share an owner, building and terms become one pooled statement. */
function statementGroups(ctx, id) {
  if (!isCtx(ctx)) ctx = { overrides: ctx || {}, owners: {} };
  const groups = new Map();
  for (const r of byAcc.values()) {
    const u = resolveUnit(r, id, ctx);
    if (!u.active) continue;
    const pool = u.pool && u.ownerId && r.unit && !u.split;
    const key = pool ? [r.property, u.ownerId, u.deal, u.mgmtPct, u.otaPct, u.directPct, u.chargeCo, u.coRate].join('|') : 'solo|' + r.acc;
    (groups.get(key) || groups.set(key, []).get(key)).push(r);
  }
  return [...groups.values()];
}
function groupKey(rows) { return rows.map(r => r.acc).join('+'); }
function newStatement(rows, id, rev, exp, ctx) {
  if (!Array.isArray(rows)) rows = [rows];
  if (!isCtx(ctx)) ctx = { overrides: ctx ? Object.fromEntries(rows.map(x => [x.acc, ctx])) : {}, owners: {} };
  const r = rows[0];
  const [y, m] = id.split('-').map(Number);
  const units = rows.map(x => resolveUnit(x, id, ctx));
  const u = units[0];
  const pooled = rows.length > 1;
  const fixedDeal = isFixed(u.deal);
  const s = {
    acc: groupKey(rows), building: r.property,
    unit: pooled ? 'Units ' + rows.map(x => x.unit).join(', ') : (r.unit || ''),
    owner: u.name, ownerId: u.ownerId, company: u.company, regNo: u.regNo, vatNo: u.vatNo, email: u.email,
    deal: u.deal, dealStatus: units.every(x => x.confirmed) ? (r.status === 'To confirm' ? 'Confirmed' : (r.status || '')) : 'To confirm', split: u.split,
    invNo: `${SET['Invoice number prefix'] || 'HH'}-${y}${String(m).padStart(2, '0')}-${String(r.seq).padStart(3, '0')}`,
    rev: 0, direct: 0, arrivals: 0, coRate: u.coRate,
    otaPct: u.otaPct, directPct: u.directPct, mgmtPct: u.mgmtPct,
    fixed: fixedDeal ? round2(units.reduce((t, x) => t + (x.season ? seasonAmount(x.season, m) : x.fixed != null ? toNum(x.fixed) : fixedFor(x.r, m, null)), 0)) : 0,
    chargeCo: u.chargeCo,
    expenses: [], otherIncome: { desc: '', amount: 0 }, adj: { desc: '', amount: 0 }, note: '',
    revLines: [], sheet: null, status: 'draft', edited: false, history: [],
  };
  if (pooled) s.parts = rows.map(x => ({ acc: x.acc, unit: x.unit, rev: 0 }));
  applyFiles(s, rev, exp);
  return s;
}
/** Record a change to a unit's terms that starts in month `from`. */
function setTerms(overrides, acc, patch, from) {
  const cur = overrides[acc] || {};
  const now = Object.assign({}, cur); delete now.from; delete now.prev;
  const next = Object.assign({}, now, patch);
  if (!from) { next.from = cur.from; next.prev = cur.prev; }
  else if (cur.from && from <= cur.from) { next.from = from; next.prev = cur.prev || {}; }
  else { next.from = from; next.prev = now; }
  if (!next.from) { delete next.from; delete next.prev; }
  overrides[acc] = JSON.parse(JSON.stringify(next));
  return overrides[acc];
}
/** Booking revenue as uploaded from Beds24 (null when the statement has no upload). */
function origRev(s, p) {
  const lines = (s.revLines || []).filter(l => !p || !s.parts || l.acc === p.acc);
  const fromLines = lines.length ? round2(lines.reduce((t, l) => t + toNum(l.amount), 0)) : null;
  if (p) return p.revOrig != null ? toNum(p.revOrig) : fromLines;
  if (s.revOrig != null) return toNum(s.revOrig);
  if (s.parts) { const v = s.parts.map(x => origRev(s, x)); return v.every(x => x == null) ? null : round2(v.reduce((t, x) => t + (x || 0), 0)); }
  return fromLines;
}
function partName(u) { return /^\d/.test(u) ? 'Unit ' + u : u; }
function applyFiles(s, rev, exp) {
  const parts = s.parts || [{ acc: s.acc, unit: s.unit }];
  if (rev) {
    s.revLines = [];
    for (const p of parts) {
      const x = rev.byAccount[p.acc];
      p.rev = x ? x.total : 0; p.revOrig = p.rev;
      if (rev.live) { p.direct = x ? toNum(x.direct) : 0; p.directOrig = p.direct; p.co = x ? toNum(x.co) : 0; p.coArr = x ? toNum(x.coArr) : 0; p.coMid = x ? toNum(x.coMid) : 0; }
      if (x) s.revLines.push(...x.lines);
    }
    s.rev = round2(parts.reduce((t, p) => t + (p.rev || 0), 0));
    s.revOrig = s.rev; // the Beds24 figure, kept so edits can be compared and reverted
    if (rev.live) { // live from Beds24: direct bookings come in too
      s.direct = round2(parts.reduce((t, p) => t + toNum(p.direct), 0)); s.directOrig = s.direct;
      s.live = rev.live.at;
      // changeovers counted from the bookings (used when changeover fees are on for the statement)
      s.coCount = { arr: parts.reduce((t, p) => t + toNum(p.coArr), 0), mid: parts.reduce((t, p) => t + toNum(p.coMid), 0) };
      s.arrivals = s.coCount.arr + s.coCount.mid; s.arrivalsOrig = s.arrivals;
      for (const p of parts) { delete p.co; delete p.coArr; delete p.coMid; }
      if (!s.parts) { delete parts[0].direct; delete parts[0].directOrig; }
    }
  }
  if (exp) {
    s.expenses = []; let total = null; const owners = [], notes = [];
    for (const p of parts) {
      const e = exp.find(e => e.acc === p.acc);
      if (!e) continue;
      for (const i of e.items) s.expenses.push({ label: (s.parts ? partName(p.unit) + ' · ' : '') + i.label, amount: i.amount });
      if (e.otherIncome) s.otherIncome = Object.assign({}, e.otherIncome);
      if (e.total != null) total = (total || 0) + e.total;
      if (e.owner && !owners.includes(e.owner)) owners.push(e.owner);
      if (e.note) notes.push((s.parts ? partName(p.unit) + ': ' : '') + e.note);
    }
    s.sheet = owners.length || total != null || notes.length ? { owner: owners.join(', '), total, note: notes.join('; ') } : null;
  }
}

/** Co-owners' shares of a payout, to the cent: largest remainder, so they add up exactly. */
function shares(s, payout) {
  const split = parseSplit(s.split);
  if (!split.length) return [];
  const cents = Math.round(payout * 100);
  const base = split.map(p => { const x = cents * p.pct; return { p, f: Math.floor(x), r: x - Math.floor(x) }; });
  let left = cents - base.reduce((t, b) => t + b.f, 0);
  [...base].sort((a, b) => b.r - a.r).forEach(b => { if (left > 0) { b.f++; left--; } });
  return base.map(b => ({ name: b.p.name, pct: b.p.pct, amount: b.f / 100 }));
}

/** Revenue adjustment: s.revAdj is a fraction, e.g. -0.1 takes 10% off every turnover figure. */
function adjOf(s) { return toNum(s.revAdj); }
function partRev(s, p) { return round2(toNum(p.rev) * (1 + adjOf(s))); }
/* "Count direct bookings as booking revenue" (s.directIn): on a pooled statement each unit's
   turnover line takes its own share of the direct bookings, to the cent. */
function movedShares(s) {
  if (!s.directIn || !s.parts) return null;
  const cents = Math.round(toNum(s.direct) * 100);
  let w = s.parts.map(p => Math.max(0, toNum(p.direct)));
  if (!w.some(Boolean)) w = s.parts.map(p => Math.max(0, toNum(p.rev)));
  if (!w.some(Boolean)) w = s.parts.map(() => 1);
  const sum = w.reduce((a, b) => a + b, 0);
  const base = w.map(x => { const v = cents * x / sum; return { f: Math.floor(v), r: v - Math.floor(v) }; });
  let left = cents - base.reduce((t, b) => t + b.f, 0);
  [...base].sort((a, b) => b.r - a.r).forEach(b => { if (left > 0) { b.f++; left--; } });
  return base.map(b => b.f / 100);
}
/** A pooled unit's turnover line: its booking revenue, plus its direct bookings when they are counted in. */
function partTurnover(s, p) { const m = movedShares(s); return m ? round2(partRev(s, p) + m[s.parts.indexOf(p)]) : partRev(s, p); }
function compute(s) {
  const fixedDeal = isFixed(s.deal), prepaid = s.deal === 'Fixed rental', company = s.deal === COMPANY, co = !fixedDeal && !company && coOn(s);
  const adj = adjOf(s);
  const revBase = s.parts ? round2(s.parts.reduce((t, p) => t + toNum(p.rev), 0)) : toNum(s.rev);
  const directAll = round2(toNum(s.direct)), // the adjust % never touches direct bookings
    book = s.parts ? round2(s.parts.reduce((t, p) => t + partRev(s, p), 0)) : round2(revBase * (1 + adj));
  // "Count direct bookings as booking revenue": they move up into booking revenue (and pay OTA %)
  const moved = s.directIn ? directAll : 0, direct = round2(directAll - moved), rev = round2(book + moved);
  // Booking revenue (the export) and direct bookings are separate amounts that add up.
  // OTA commission comes off booking revenue, the direct booking fee off direct bookings.
  const ota = rev;
  const gross = round2(rev + direct);
  const grossBase = round2(revBase + directAll);
  // company-owned units: no commission for now, only expenses come off
  const otac = company ? 0 : round2(ota * toNum(s.otaPct));
  const dirc = company ? 0 : round2(direct * toNum(s.directPct));
  const recv = round2(gross - otac - dirc);
  const coc = co ? toNum(s.arrivals) * toNum(s.coRate) : 0;
  const net = recv - coc;
  const fee = fixedDeal || company ? 0 : round2(net * toNum(s.mgmtPct));
  const texp = s.expenses.reduce((t, e) => t + toNum(e.amount), 0);
  const oia = toNum(s.otherIncome && s.otherIncome.amount), adja = toNum(s.adj && s.adj.amount);
  // Fixed rental is an internal unit P&L: revenue less the rent paid to the owner and
  // the unit's running costs gives gross profit, then OTA fees and ops costs give net.
  const rentCost = prepaid ? toNum(s.fixed) : 0, ops = prepaid ? toNum(s.ops && s.ops.amount) : 0;
  const grossProfit = prepaid ? round2(gross - rentCost - texp) : 0;
  const netProfit = prepaid ? round2(grossProfit - otac - dirc - ops + oia + adja) : 0;
  const payout = prepaid ? netProfit : round2((fixedDeal ? toNum(s.fixed) : net - fee - texp) + oia + adja);
  const checks = [];
  if (s.dealStatus === 'To confirm') checks.push(['warn', 'Deal to confirm']);
  if (co && toNum(s.coRate) > 0 && !toNum(s.arrivals) && gross > 0) checks.push(['warn', 'Changeovers missing']);
  if (co && !toNum(s.coRate)) checks.push(['warn', 'Changeover rate missing']);
  if (fixedDeal && !toNum(s.fixed)) checks.push(['bad', prepaid ? 'Rent amount missing' : 'Fixed amount missing']);
  if ((!fixedDeal || prepaid) && gross === 0) checks.push(['warn', 'No revenue this month']);
  if (s.sheet && s.sheet.total != null && !s.edited && Math.abs(texp - s.sheet.total) > 0.5) checks.push(['warn', 'Expenses differ from sheet total']);
  if (payout < 0) checks.push(prepaid ? ['warn', 'Unit ran at a loss'] : ['bad', 'Negative payout']);
  return { book, moved, directAll, rentCost, ops, grossProfit, netProfit, fixedDeal, prepaid, co, direct, rev, ota, gross, grossBase, otac, dirc, recv, coc, net, fee, texp, oia, adja, payout, checks, revBase, adj, company };
}

function arrangement(s, c) {
  if (s.deal === 'Fixed rental') return ['Fixed rental', 'Rent prepaid to the owner'];
  if (s.deal === 'Fixed management') return ['Fixed management', 'Paid with the month-end payout'];
  if (s.deal === COMPANY) return ['Company owned', 'Retained earnings, no payout'];
  return [`Management fee ${pctText(toNum(s.mgmtPct))}`, c.co ? `Changeover R${toNum(s.coRate).toLocaleString('en-ZA')} per arrival` : 'No changeover fee'];
}
function regVat(s) { return [s.regNo ? 'Reg ' + s.regNo : '', s.vatNo ? 'VAT ' + s.vatNo : ''].filter(Boolean).join(' | '); }
function payoutLabel(c) { return c.prepaid ? 'NET PROFIT TO THE COMPANY' : c.company ? 'RETAINED EARNINGS (COMPANY OWNED)' : 'NET PAYOUT TO OWNER'; }
function parseSplit(text) {
  return String(text || '').split(/[;,]/).map(p => p.match(/^\s*(.+?)\s+(\d+(?:\.\d+)?)\s*%\s*$/))
    .filter(Boolean).map(m => ({ name: m[1], pct: +m[2] / 100 }));
}
function unitLine(s) { return s.unit ? (/^\d/.test(s.unit) ? 'Unit ' + s.unit : s.unit) : 'All units'; }
function shortUnit(s) { return s.parts ? s.parts.length + ' units' : unitLine(s); }
function fileName(s, id, share) {
  const where = s.building + (s.parts ? ' ' + s.parts.length + ' units' : s.unit ? (/^\d/.test(s.unit) ? ' Unit ' + s.unit : ' ' + s.unit) : '');
  const who = share ? `${share.name} (${pctText(share.pct)} share)` : (s.owner || 'Owner');
  return (`${where} - ${monthLabel(id)} - ${who}.pdf`).replace(/[\\/:*?"<>|]+/g, '-');
}

/* ---------------------------------------------------------------- PDF (same layout as make_invoices.py) */
async function statementPdf(s, id, share) {
  await loadScript(CDN.jspdf);
  const { jsPDF } = window.jspdf;
  const c = compute(s);
  const [Y, M] = id.split('-').map(Number);
  const mname = MONTHS[M - 1];
  const last = new Date(Y, M, 0).getDate();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, L = 18, Rt = W - 18;
  const NAVY = '#151316', TEAL = '#8A35B0', ORCHID = '#DF81FF', SAND = '#F8ECFE', GREY = '#6B6470', LINE = '#E3DCE7';
  const pt = n => doc.setFontSize(n);
  const font = (st) => doc.setFont('helvetica', st || 'normal');
  const R = (v, neg) => { const t = money(v).replace(/ /g, ' '); return (neg && v) || v < 0 ? '(' + t + ')' : t; };
  doc.setProperties({ title: `${SET['Trading as']} - ${s.building} ${s.unit} - ${mname} ${Y}`, author: SET['Company legal name'] });

  // white header with the logo, an orchid rule under it
  const logo = window.HH_LOGO;
  if (logo && logo.pdf) doc.addImage(logo.pdf, 'JPEG', L - 2, 9, 62, 62 * logo.h / logo.w);
  else { doc.setTextColor(NAVY); font('bold'); pt(22); doc.text(String(SET['Trading as']).toUpperCase(), L, 20); }
  doc.setFillColor(ORCHID); doc.rect(0, 42, W, 1.5, 'F');
  font(); pt(8); doc.setTextColor(GREY);
  let legal = `${SET['Company legal name']}  |  Reg ${SET['Registration number']}`;
  if (SET['VAT number']) legal += `  |  VAT ${SET['VAT number']}`;
  doc.text(legal, L, 36);
  const contact = ['Address', 'Email', 'Phone', 'Website'].map(k => SET[k]).filter(Boolean).join('   ');
  if (contact) doc.text(contact, L, 40);
  doc.setTextColor(NAVY); font('bold'); pt(11);
  doc.text(c.prepaid ? 'UNIT PERFORMANCE (INTERNAL)' : (SET['Document title'] || 'OWNER STATEMENT'), Rt, 17, { align: 'right' });
  font(); pt(9); doc.setTextColor(GREY);
  doc.text(`No. ${s.invNo}`, Rt, 23, { align: 'right' });
  doc.text(`Period: ${mname} ${Y}`, Rt, 28, { align: 'right' });
  doc.text(`Date: ${last} ${mname} ${Y}`, Rt, 33, { align: 'right' });

  let y = 56;
  const cols = [L, L + 64, L + 122];
  const deal = arrangement(s, c);
  const vals = [share ? [share.name, `${pctText(share.pct)} owner of ${s.building}`] : [s.owner || '-'].concat(s.company ? [s.company] : [], regVat(s) ? [regVat(s)] : [], s.email ? [s.email] : []), [s.building, s.parts ? s.parts.length + ' units' : unitLine(s)], deal];
  [c.prepaid ? 'RENTED FROM' : 'PREPARED FOR', 'PROPERTY', 'ARRANGEMENT'].forEach((lab, k) => {
    font('bold'); pt(7.5); doc.setTextColor(TEAL); doc.text(lab, cols[k], y);
    vals[k].forEach((ln, i) => {
      font(i === 0 ? 'bold' : 'normal'); pt(i === 0 ? 11 : 8.5); doc.setTextColor(i === 0 ? '#000000' : GREY);
      doc.text(String(ln).slice(0, 48), cols[k], y + 6 + i * 4.6);
    });
  });
  y += 26;
  const room = need => { if (y + need > 250) { doc.addPage(); y = 22; } };
  const section = t => {
    room(16);
    doc.setFillColor(NAVY); doc.rect(L, y - 4.7, Rt - L, 6.5, 'F');
    doc.setTextColor('#FFFFFF'); font('bold'); pt(8.5); doc.text(t, L + 3, y);
    y += 8;
  };
  const line = (label, amount, o = {}) => {
    room(6);
    if (o.rule) { doc.setDrawColor(LINE); doc.setLineWidth(0.2); doc.line(L, y - 4.2, Rt, y - 4.2); }
    doc.setTextColor('#000000'); font(o.bold ? 'bold' : 'normal'); pt(9.5);
    doc.text(label, L + 3, y);
    if (o.sub) { const w = doc.getTextWidth(label); font(); pt(7.5); doc.setTextColor(GREY); doc.text(o.sub, L + 3 + w + 3, y); }
    doc.setTextColor('#000000'); font(o.bold ? 'bold' : 'normal'); pt(9.5);
    doc.text(R(amount, o.neg), Rt - 3, y, { align: 'right' });
    y += 6;
  };
  const exp = s.expenses.filter(e => toNum(e.amount));
  const oid = s.otherIncome && s.otherIncome.desc, adjd = s.adj && s.adj.desc;
  if (c.prepaid) {
    section('REVENUE');
    if (s.parts) s.parts.forEach(p => line(`${partName(p.unit)} turnover`, partTurnover(s, p)));
    else line('Booking revenue', c.ota);
    if (c.direct) line('Direct bookings', c.direct);
    line('Gross turnover', c.gross, { bold: true, rule: true });
    y += 3;
    section('UNIT COSTS');
    line(`Rent paid to the owner for ${mname} ${Y}`, c.rentCost, { neg: true });
    exp.forEach(e => line(e.label, toNum(e.amount), { neg: true }));
    line('Gross profit to the company', c.grossProfit, { bold: true, rule: true });
    y += 3;
    section('OPERATING COSTS');
    if (c.otac) line('OTA commission', c.otac, { neg: true, sub: pctText(toNum(s.otaPct)) });
    if (c.dirc) line('Direct booking fee', c.dirc, { neg: true, sub: pctText(toNum(s.directPct)) });
    if (c.ops) line('Ops costs' + (s.ops && s.ops.desc ? ' - ' + s.ops.desc : ''), c.ops, { neg: true });
    if (c.oia) line('Other income' + (oid ? ' - ' + oid : ''), c.oia);
    if (c.adja) line('Adjustment' + (adjd ? ' - ' + adjd : ''), c.adja);
    y += 3;
  } else if (c.fixedDeal) {
    section('FIXED MANAGEMENT');
    line(`${c.prepaid ? 'Fixed rental' : 'Fixed management amount'} for ${mname} ${Y}`, toNum(s.fixed), { bold: true });
    if (c.oia) line('Other income' + (oid ? ' - ' + oid : ''), c.oia);
    if (c.adja) line('Adjustment' + (adjd ? ' - ' + adjd : ''), c.adja);
    y += 3;
    if (exp.length) { section(`COSTS COVERED BY ${String(SET['Trading as']).toUpperCase()} (FOR YOUR INFORMATION)`); exp.forEach(e => line(e.label, toNum(e.amount))); y += 3; }
  } else {
    section('INCOME');
    if (s.parts) {
      s.parts.forEach(p => line(`${partName(p.unit)} turnover`, partTurnover(s, p)));
      if (c.direct) line('Direct bookings', c.direct);
    } else {
      line('Booking revenue', c.ota);
      if (c.direct) line('Direct bookings', c.direct);
    }
    line('Gross turnover', c.gross, { bold: true, rule: true });
    if (c.otac) line('Less: OTA commission', c.otac, { neg: true, sub: pctText(toNum(s.otaPct)) });
    if (c.dirc) line('Less: direct booking collection fee', c.dirc, { neg: true, sub: pctText(toNum(s.directPct)) });
    line(`Received by ${SET['Trading as']}`, c.recv, { bold: true, rule: true });
    if (c.co) line('Less: changeover fees', c.coc, { neg: true, sub: `${toNum(s.arrivals)} changeovers x R${toNum(s.coRate).toLocaleString('en-ZA')}` });
    line('Net income', c.net, { bold: true, rule: true });
    y += 3;
    section('DEDUCTIONS');
    if (!c.company) line('Management fee', c.fee, { neg: true, sub: `${pctText(toNum(s.mgmtPct))} of net income` });
    exp.forEach(e => line(e.label, toNum(e.amount), { neg: true }));
    line('Total deductions', c.fee + c.texp, { bold: true, neg: true, rule: true });
    y += 3;
    if (c.oia || c.adja) {
      section('OTHER');
      if (c.oia) line('Other income' + (oid ? ' - ' + oid : ''), c.oia, { sub: 'no management fee charged' });
      if (c.adja) line('Adjustment' + (adjd ? ' - ' + adjd : ''), c.adja);
      y += 3;
    }
  }
  const sh = shares(s, c.payout);
  const mine = share && sh.find(x => x.name === share.name);
  if (sh.length) { section('OWNER SPLIT'); line('Net payout for the property', c.payout, { bold: true }); sh.forEach(p => line(p.name + (mine && p.name === mine.name ? '  (you)' : ''), p.amount, { sub: pctText(p.pct) })); }
  y += 4; room(20);
  doc.setFillColor(SAND); doc.roundedRect(L, y - 7, Rt - L, 15, 2, 2, 'F');
  doc.setFillColor(ORCHID); doc.rect(L, y - 7, 1.8, 15, 'F');
  doc.setTextColor(NAVY); font('bold'); pt(12); doc.text(mine ? `NET PAYOUT TO ${mine.name.toUpperCase()} (${pctText(mine.pct)})` : payoutLabel(c), L + 6, y + 2.5);
  pt(15); doc.text(R(mine ? mine.amount : c.payout), Rt - 5, y + 3, { align: 'right' });
  y += 17;
  if (s.note) {
    font('italic'); pt(8.5); doc.setTextColor(GREY);
    doc.splitTextToSize('Note: ' + s.note, Rt - L).forEach((t, i) => doc.text(t, L, y + i * 4.2));
  }
  const fy = 297 - 26;
  doc.setDrawColor(LINE); doc.setLineWidth(0.2); doc.line(L, fy - 8, Rt, fy - 8);
  font(); pt(8); doc.setTextColor(GREY);
  const bank = [['Bank', 'Bank'], ['Account name', 'Acc name'], ['Account number', 'Acc no'], ['Branch code', 'Branch']]
    .filter(([k]) => SET[k]).map(([k, sh]) => `${sh}: ${SET[k]}`).join('   ');
  const payNote = c.company ? 'Company-owned unit: no payout. The net amount stays with the company as retained earnings.' : c.prepaid ? 'Internal report: the rent was prepaid to the owner. Not for sending to the owner.' : SET['Payment note'];
  if (payNote) doc.text(payNote, L, fy - 3);
  if (bank && !c.prepaid) doc.text(bank, L, fy + 1.5);
  doc.setTextColor(TEAL); font('italic'); pt(8.5); doc.text(SET['Footer message'] || '', L, fy + 7);
  doc.setTextColor(GREY); font(); pt(7); doc.text(`${s.invNo}  |  ${s.parts ? s.parts[0].acc.split("-")[0] + " " + s.parts.length + " units" : s.acc}`, Rt, fy + 7, { align: 'right' });
  return doc.output('blob');
}

async function zipStatements(list, id) {
  await loadScript(CDN.jszip);
  const zip = new window.JSZip();
  const seen = new Set();
  const csv = [['File', 'Invoice no', 'Account', 'Building', 'Unit', 'Owner', 'Owner email', 'Deal', 'Payment', 'Net payout', 'Status']];
  for (const s of list) {
    const c = compute(s), sh = shares(s, c.payout);
    for (const share of (sh.length ? sh : [null])) {
      let fn = fileName(s, id, share);
      if (seen.has(fn)) fn = fn.slice(0, -4) + ` (${s.acc}).pdf`;
      seen.add(fn);
      zip.file((c.company ? 'Company owned/' : c.prepaid ? 'Fixed rental (internal)/' : '') + fn, await statementPdf(s, id, share));
      csv.push([fn, s.invNo, s.acc, s.building, s.unit, share ? `${share.name} (${pctText(share.pct)})` : s.owner, share ? '' : s.email, s.deal,
        s.deal === 'Fixed rental' ? 'Internal - net profit to company' : c.company ? 'Company owned - retained earnings' : 'Month-end payout', (share ? share.amount : c.payout).toFixed(2), s.status]);
    }
  }
  zip.file(`_Summary - ${monthLabel(id)}.csv`, csv.map(r => r.map(v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\r\n'));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

window.HH = { movedShares, beds24Revenue, beds24Totals, isBookingCom, partTurnover, addUnit, loadAddedUnits, remapUnmatched, accountForRevenue, splitReserve, regVat, PEAK, isSeasonal, seasonAmount, seasonText, origRev, COMPANY, partRev, adjOf, statementGroups, ownerSlug, ownerBook, resolveUnit, termsFor, setTerms, fixedFor, groupKey, shares, partName, shortUnit, DEALS, isFixed, arrangement, payoutLabel, REG, SET, MONTHS, STD, byAcc, norm, round2, toNum, money, moneyNeg, moneySigned, pctText, monthId, monthLabel,
  readRevenue, readExpenses, readAny, mapRevenue, accountForExpense, accountForRevenue, newStatement, applyFiles, compute,
  parseSplit, unitLine, fileName, statementPdf, zipStatements, rowsToExpenses, pdfToExpenses, rowsToRevenue, loadScript, CDN };
