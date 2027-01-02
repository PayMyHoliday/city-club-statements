/* Josh's Desk: PA workflow rules (first reviewable version, January 2027).
 *
 * Pure logic only: no Firebase, no network, no clock of its own (every function that needs the time takes `now`).
 * The desk page (pa/index.html), the demo page (pa/workflow-demo.html) and the tests
 * (landing-src/pa-workflow/tests) all use this same file, so what the tests check is what the pages do.
 *
 * It extends what the desk already has rather than replacing it:
 *  - Task status stays To do / In progress / Done (patasks.status 'todo' | 'doing' | 'done'). There is no
 *    "Waiting" column (removed in Dec 2026). Blocked and snoozed are flags on a task, shown as lists, not columns.
 *  - Josh's sign-off is the existing `ack` field, and "send back" is the existing `more` field.
 *  - Repeated work uses the same schedule rules as the Repeated tasks tab (parepeat), and the same task id
 *    r_<rule>_<due>, so a rule can never make the same task twice.
 *  - Delivery goes through adapters. Only a dry-run adapter is on. Push and the email/WhatsApp fallback stay
 *    off until each one is configured AND has passed a test send (see adapterLive).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PAFlow = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- time (South Africa, UTC+2, no daylight saving)
  const TZ_MIN = 120;
  const DAY = 864e5, HOUR = 36e5;
  const pad = n => String(n).padStart(2, '0');
  function local(now) { // { day: 'YYYY-MM-DD', hour, weekday 0=Sun }
    const d = new Date(Number(now) + TZ_MIN * 6e4);
    return { day: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, hour: d.getUTCHours(), weekday: d.getUTCDay() };
  }
  const dayNum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY;
  const daysBetween = (a, b) => dayNum(b) - dayNum(a); // b - a in whole days
  function addDays(iso, n) { const d = new Date((dayNum(iso) + n) * DAY); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(dayNum(s)) && addDays(s, 0) === s;
  const iso = now => new Date(Number(now)).toISOString();

  // ---------------------------------------------------------------- recurrence (same rules as the Repeated tasks tab)
  const EVERY = { week: 'Every week', fortnight: 'Every 2 weeks', month: 'Every month', '2month': 'Every 2 months', quarter: 'Every 3 months', half: 'Every 6 months', year: 'Every year' };
  const EVERY_MONTHS = { month: 1, '2month': 2, quarter: 3, half: 6, year: 12 };
  // the k-th due date (0 = the first). Monthly dates stick to the first date's day, clamped to short months
  // (31 Jan -> 28/29 Feb -> 31 Mar), exactly like rpDue() on the desk.
  function dueDate(rule, k) {
    if (rule.every === 'week' || rule.every === 'fortnight') return addDays(rule.first, k * (rule.every === 'week' ? 7 : 14));
    const y0 = +rule.first.slice(0, 4), m0 = +rule.first.slice(5, 7) - 1, d0 = +rule.first.slice(8, 10);
    const m = m0 + k * (EVERY_MONTHS[rule.every] || 1), y = y0 + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
    const end = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
    return `${y}-${pad(mm + 1)}-${pad(Math.min(d0, end))}`;
  }
  const showFrom = (rule, due) => addDays(due, -(Number(rule.lead) || 0));
  function nextDue(rule) { // the next due date that has not been made yet
    for (let k = 0; k < 2000; k++) { const due = dueDate(rule, k); if (due >= (rule.since || '') && due > (rule.last || '')) return due; }
    return '';
  }
  const repeatTaskId = (ruleId, due) => `r_${ruleId}_${due}`;
  // Which tasks a rule should put on the list today. Returns { make: [{id, due}], last }.
  // At most `cap` at a time (24, like the desk) so a wrong first date can't flood the list.
  function dueRepeats(rule, today, existingIds, cap) {
    const out = { make: [], last: rule.last || '' };
    if (rule.on === false || !rule.first || !rule.title || !isDay(rule.first) || !EVERY[rule.every || 'month']) return out;
    const have = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
    const r = { ...rule };
    for (let n = 0; n < (cap || 24); n++) {
      const due = nextDue(r); if (!due || showFrom(r, due) > today) break;
      const id = repeatTaskId(r.id, due);
      if (!have.has(id)) out.make.push({ id, due });
      r.last = due; out.last = due;
    }
    return out;
  }

  // ---------------------------------------------------------------- routing
  // Anything about AI tools goes to Josh, never to the PA. Whole words only, so "paid", "email", "maintain"
  // and "detail" (which contain the letters a-i) do not count.
  const AI_WORDS = ['ai', 'a.i.', 'artificial intelligence', 'claude', 'anthropic', 'openai', 'chatgpt', 'gpt', 'gemini', 'copilot',
    'llm', 'machine learning', 'api key', 'prompt', 'chatbot', 'ai agent', 'model usage', 'tokens used'];
  const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const AI_RE = new RegExp('(^|[^a-z0-9])(' + AI_WORDS.map(esc).join('|') + ')(?=$|[^a-z0-9])', 'i');
  function aiRelated(item) {
    const text = norm([item.title, item.summary, item.notes, item.nextAction, item.category, item.source && item.source.from, item.source && item.source.subject].join(' \n '));
    const m = text.match(AI_RE);
    return m ? m[2] : '';
  }
  // Weaker signs of AI work. Keyword matching can never be a guarantee, so these don't decide anything:
  // a task with one of them goes to Josh first ("Routing to check") and he gives it to the PA if it is hers.
  // Words that are common in this business ("agent", "model", "machine", "tokens" for prepaid electricity) are left out.
  const AI_MAYBE = ['bot', 'bots', 'automation', 'automate', 'automated', 'api', 'openrouter', 'perplexity', 'midjourney', 'mistral', 'llama',
    'hugging face', 'huggingface', 'deepseek', 'grok', 'zapier', 'make.com', 'transcription', 'transcribe', 'voice assistant', 'virtual assistant', 'neural', 'gpt-4', 'gpt-5'];
  const AI_MAYBE_RE = new RegExp('(^|[^a-z0-9])(' + AI_MAYBE.map(esc).join('|') + ')(?=$|[^a-z0-9])', 'gi');
  function aiSignals(item) {
    const text = norm([item.title, item.summary, item.notes, item.nextAction, item.category, item.source && item.source.from, item.source && item.source.subject].join(' \n '));
    return [...new Set([...text.matchAll(AI_MAYBE_RE)].map(m => m[2]))];
  }
  const PAYMENT_RE = /(^|[^a-z])(pay|payment|pay out|eft|transfer|settle|debit order)([^a-z]|$)/;
  const isPayment = item => item.category === 'Payment' || item.payment === true || PAYMENT_RE.test(norm([item.title, item.nextAction].join(' ')));
  // Who should own it. { owner: 'josh' | 'pa', reason, locked, check }.
  //  locked = AI work for certain: nobody hands it to the PA.
  //  check  = it might be AI work: it starts with Josh, who gives it to the PA if it is hers (the manual review path).
  // aiAnswer is what the person capturing it said: 'yes' | 'no' | 'unsure' ('' = not asked, e.g. a task added directly).
  function route(item) {
    const w = aiRelated(item);
    if (item.aiAnswer === 'yes') return { owner: 'josh', reason: 'Marked as about AI when it was captured, so it goes to Josh.', locked: true, check: false };
    if (w) return { owner: 'josh', reason: `About AI ("${w}"), so it goes to Josh, not the PA.`, locked: true, check: false };
    if (item.aiAnswer === 'unsure') return { owner: 'josh', reason: 'Not sure whether it is about AI, so Josh checks it first.', locked: false, check: true };
    const weak = aiSignals(item);
    if (weak.length) return { owner: 'josh', reason: `It mentions "${weak.join('", "')}", which may be AI work, so Josh checks it first.`, locked: false, check: true };
    if (item.suggestedOwner === 'josh') return { owner: 'josh', reason: 'Suggested for Josh.', locked: false, check: false };
    return { owner: 'pa', reason: isPayment(item) ? 'PA job. Any payment waits for Josh to approve it.' : 'PA job.', locked: false, check: false };
  }

  // ---------------------------------------------------------------- duplicates
  const STOP = new Set(['the', 'a', 'an', 'to', 'for', 'of', 'on', 'in', 'and', 'or', 're', 'fw', 'fwd', 'please', 'check', 'is', 'it', 'our', 'we', 'with', 'from']);
  const words = s => norm(s).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));
  const srcKey = src => src && src.ref ? norm(src.kind || 'email') + ':' + norm(src.ref).replace(/\s+/g, '') : '';
  // same job = same words in the title (any order, case, punctuation), same counterparty and same due month
  function fingerprint(item) {
    const t = [...new Set(words(item.title))].sort().join(' ');
    return [t, words(item.counterparty || '').join(' '), String(item.due || (item.recurrence && 'repeat') || '').slice(0, 7)].join('|');
  }
  function similarity(a, b) {
    const A = new Set(words(a)), B = new Set(words(b));
    if (!A.size || !B.size) return 0;
    let both = 0; A.forEach(w => { if (B.has(w)) both++; });
    return both / (A.size + B.size - both);
  }
  // Looks for the item among earlier suggestions (accepted, rejected or waiting) and tasks.
  // { kind: 'same-source' | 'same-job' | 'maybe', of: id, score } or null.
  // same-source and same-job are certain; 'maybe' is only flagged for the reviewer, never merged by itself.
  function findDuplicate(item, others) {
    const sk = srcKey(item.source), fp = fingerprint(item);
    let maybe = null;
    for (const o of others || []) {
      if (!o || o.id === item.id) continue;
      if (sk && srcKey(o.source) === sk) return { kind: 'same-source', of: o.id, score: 1 };
      if (fingerprint(o) === fp && words(item.title).length) return { kind: 'same-job', of: o.id, score: 1 };
      const s = similarity(item.title, o.title);
      const sameWho = norm(item.counterparty || '') === norm(o.counterparty || '');
      if (s >= 0.6 && sameWho && (!maybe || s > maybe.score)) maybe = { kind: 'maybe', of: o.id, score: Math.round(s * 100) / 100 };
    }
    return maybe;
  }

  // ---------------------------------------------------------------- intake / review queue
  const CONFIDENCE = ['low', 'medium', 'high'];
  // A suggestion, captured by hand from an email or produced by a repeated task. Nothing here becomes a task
  // until a reviewer accepts it.
  // The id comes from the source, so the same email captured twice (even at the same moment, in two browsers)
  // lands on the same document and the database refuses the second one.
  function hashId(s) { let h1 = 0x811c9dc5, h2 = 0x01000193; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; } return h1.toString(36) + h2.toString(36); }
  function suggestion(input, ctx) {
    const src = input.source || {};
    const sk = srcKey(src);
    const item = {
      id: input.id || (sk ? 's_' + hashId(sk) : 's_' + Math.random().toString(36).slice(2, 10)),
      title: String(input.title || '').trim().slice(0, 160),
      summary: String(input.summary || '').trim().slice(0, 4000),
      source: { kind: src.kind || 'email', ref: String(src.ref || '').trim(), from: src.from || '', subject: src.subject || '', receivedAt: src.receivedAt || '' },
      confidence: CONFIDENCE.includes(input.confidence) ? input.confidence : 'medium',
      uncertainty: String(input.uncertainty || '').trim(),
      suggestedOwner: input.suggestedOwner === 'josh' ? 'josh' : 'pa',
      nextAction: String(input.nextAction || '').trim(),
      due: isDay(input.due) ? input.due : '',
      recurrence: input.recurrence && EVERY[input.recurrence.every] && isDay(input.recurrence.first) ? { every: input.recurrence.every, first: input.recurrence.first, lead: Number(input.recurrence.lead) || 0 } : null,
      category: input.category || 'Other', counterparty: input.counterparty || '', payment: !!input.payment,
      aiAnswer: ['yes', 'no', 'unsure'].includes(input.aiAnswer) ? input.aiAnswer : '',
      state: 'waiting', capturedAt: iso(ctx.now), capturedBy: ctx.by, log: []
    };
    const problems = [];
    if (!item.title) problems.push('Give it a title.');
    if (!item.source.ref) problems.push('Say where it came from (email subject, date or link).');
    if (!item.nextAction) problems.push('Write the next action.');
    if (!item.due && !item.recurrence) problems.push('Give a due date or how often it repeats.');
    const r = route(item);
    item.owner = r.owner; item.routeReason = r.reason; item.ownerLocked = r.locked; item.routeCheck = r.check;
    item.log.push({ at: item.capturedAt, by: ctx.by, what: 'captured' });
    return { item, problems };
  }
  // Add to the queue unless it is a certain duplicate. A 'maybe' duplicate goes in, flagged.
  function intake(queue, input, ctx, tasks) {
    const { item, problems } = suggestion(input, ctx);
    if (problems.length) return { ok: false, problems, queue };
    const clash = [...queue, ...(tasks || [])].find(o => o && o.id === item.id);
    const dup = clash ? { kind: 'same-source', of: clash.id, score: 1 } : findDuplicate(item, [...queue, ...(tasks || [])]);
    if (dup && dup.kind !== 'maybe') return { ok: false, duplicate: dup, problems: [`Already on the list (${dup.kind === 'same-source' ? 'same email' : 'same job'}).`], queue };
    if (dup) item.maybeDuplicateOf = dup.of;
    return { ok: true, item, queue: [...queue, item] };
  }
  const EDITABLE = ['title', 'summary', 'nextAction', 'due', 'recurrence', 'uncertainty', 'confidence', 'category', 'counterparty', 'payment', 'owner'];
  function editSuggestion(item, changes, ctx) {
    if (item.state !== 'waiting') throw new Error('Only waiting suggestions can be edited.');
    const next = { ...item, log: [...item.log] }, changed = [];
    for (const k of EDITABLE) {
      if (!(k in changes) || JSON.stringify(changes[k]) === JSON.stringify(item[k])) continue;
      if (k === 'due' && changes.due && !isDay(changes.due)) throw new Error('Due date must be a real date.');
      if (k === 'owner') {
        if (!['josh', 'pa'].includes(changes.owner)) throw new Error('Owner is Josh or the PA.');
        if (item.ownerLocked && changes.owner === 'pa') throw new Error('AI-related work stays with Josh.');
      }
      next[k] = changes[k]; changed.push(k);
    }
    if (changed.some(k => k !== 'owner')) { const r = route(next); if (r.locked) { next.owner = 'josh'; next.ownerLocked = true; next.routeReason = r.reason; } }
    if (changed.length) next.log.push({ at: iso(ctx.now), by: ctx.by, what: 'edited', fields: changed });
    return next;
  }
  function rejectSuggestion(item, reason, ctx) {
    if (item.state !== 'waiting') throw new Error('Already reviewed.');
    if (!String(reason || '').trim()) throw new Error('Say why it is rejected, so it is not suggested again for the same reason.');
    return { ...item, state: 'rejected', reviewedAt: iso(ctx.now), reviewedBy: ctx.by, rejectReason: String(reason).trim(), log: [...item.log, { at: iso(ctx.now), by: ctx.by, what: 'rejected', reason: String(reason).trim() }] };
  }
  // Accepting makes either a task (patasks shape) or a repeated-task rule (parepeat shape).
  function acceptSuggestion(item, ctx) {
    if (item.state !== 'waiting') throw new Error('Already reviewed.');
    if (ctx.role !== 'josh') throw new Error('Only Josh reviews suggestions.');
    const at = iso(ctx.now);
    const base = {
      title: item.title, notes: [item.summary, item.uncertainty ? 'Not sure yet: ' + item.uncertainty : ''].filter(Boolean).join('\n\n'),
      cat: item.category, owner: item.owner, nextAction: item.nextAction, payee: item.counterparty || '',
      source: item.source, suggestion: item.id, needsApproval: isPayment(item),
      routeChecked: true, ownerWhy: item.routeReason || '' // Josh accepting it is Josh confirming who does it
    };
    const accepted = { ...item, state: 'accepted', reviewedAt: at, reviewedBy: ctx.by, log: [...item.log, { at, by: ctx.by, what: 'accepted' }] };
    if (item.recurrence) {
      return { item: accepted, rule: { id: 'rp_' + item.id, ...base, every: item.recurrence.every, first: item.recurrence.first, since: item.recurrence.first, lead: item.recurrence.lead, last: '', on: true, createdAt: at, createdBy: ctx.by } };
    }
    return { item: accepted, task: newTask({ id: 't_' + item.id, ...base, due: item.due }, ctx) };
  }

  // ---------------------------------------------------------------- tasks: the PA's actions and Josh's check
  function newTask(f, ctx) {
    const at = iso(ctx.now);
    return {
      id: f.id, title: f.title, notes: f.notes || '', cat: f.cat || 'Other', due: f.due || '', urgent: !!f.urgent, status: 'todo',
      owner: f.owner || 'pa', nextAction: f.nextAction || '', payee: f.payee || '', source: f.source || null, repeat: f.repeat || '',
      needsApproval: !!f.needsApproval, approval: null, paAck: null, snooze: null, blocked: null, evidence: null, ack: null, more: null, followUp: '',
      routeChecked: !!f.routeChecked, ownerWhy: f.ownerWhy || '',
      createdAt: at, createdBy: ctx.by, doneAt: '', updates: [{ at, by: ctx.by, kind: 'created' }]
    };
  }
  const ROLE_ACTIONS = {
    pa: ['acknowledge', 'start', 'snooze', 'unsnooze', 'block', 'unblock', 'done', 'note', 'handToJosh'],
    josh: ['acknowledge', 'start', 'snooze', 'unsnooze', 'block', 'unblock', 'done', 'note', 'handToJosh', 'approve', 'verify', 'sendBack', 'giveToPA', 'confirmRoute']
  };
  const money2 = v => Math.round((Number(v) || 0) * 100) / 100;
  // Josh's approval covers one amount to one payee. If either changes afterwards, it needs approving again.
  const approvalOk = t => !!(t.approval && t.approval.at && money2(t.approval.amount) === money2(t.amount) && String(t.approval.payee || '') === String(t.payee || ''));
  const OUTCOMES = { ok: 'Checked: all in order', action: 'Done: action taken', issue: 'Checked: found a problem (see note)', na: 'Not needed any more' };
  // Evidence the PA leaves when marking Done: what the outcome was, plus a reference, a link or a file.
  function checkEvidence(ev) {
    const e = ev || {}, probs = [];
    if (!OUTCOMES[e.outcome]) probs.push('Pick what the outcome was.');
    if (String(e.note || '').trim().length < 10) probs.push('Write what you found or did (at least a short sentence).');
    if (!String(e.ref || '').trim() && !String(e.link || '').trim() && !(Number(e.files) > 0)) probs.push('Add a reference number, a link or a file as proof.');
    return probs;
  }
  // One step on a task. Returns the changed task (the input is not touched) or throws with a plain reason.
  function act(task, action, ctx, opts) {
    const o = opts || {}, role = ctx.role, at = iso(ctx.now), today = local(ctx.now).day;
    if (!(ROLE_ACTIONS[role] || []).includes(action)) throw new Error(role === 'pa' && ['verify', 'sendBack', 'approve', 'giveToPA', 'confirmRoute'].includes(action) ? 'Only Josh can do that.' : 'Not allowed.');
    if (role === 'pa' && task.owner === 'josh' && action !== 'note') throw new Error('This one is for Josh.');
    const t = { ...task, updates: [...(task.updates || [])] };
    const log = (kind, extra) => t.updates.push({ at, by: ctx.by, kind, ...(extra || {}) });
    const open = t.status !== 'done';
    switch (action) {
      case 'acknowledge':
        if (!open) throw new Error('Already done.');
        if (ctx.paEmail && ctx.by !== ctx.paEmail) throw new Error('Only the PA acknowledges her tasks.');
        if (!t.paAck) { t.paAck = { at, by: ctx.by }; log('acknowledged'); }
        break;
      case 'start':
        if (!open) throw new Error('Already done.');
        if (!t.paAck && (!ctx.paEmail || ctx.by === ctx.paEmail)) t.paAck = { at, by: ctx.by }; // starting it counts as the PA seeing it (only the PA's own)
        t.status = 'doing'; log('status', { status: 'doing' });
        break;
      case 'snooze': {
        if (!open) throw new Error('Already done.');
        if (!isDay(o.until) || o.until <= today) throw new Error('Snooze until a date after today.');
        if (t.due && o.until > t.due && !String(o.reason || '').trim()) throw new Error('That is past the due date: say why.');
        t.snooze = { until: o.until, reason: String(o.reason || '').trim(), at, by: ctx.by }; log('snoozed', { until: o.until, text: t.snooze.reason });
        break;
      }
      case 'unsnooze': t.snooze = null; log('unsnoozed'); break;
      case 'block': {
        if (!open) throw new Error('Already done.');
        const reason = String(o.reason || '').trim();
        if (!reason) throw new Error('Say what it is waiting on.');
        t.blocked = { reason, waitingOn: String(o.waitingOn || '').trim(), at, by: ctx.by };
        t.followUp = isDay(o.followUp) && o.followUp > today ? o.followUp : addDays(today, 2);
        if (t.status === 'todo') t.status = 'doing';
        log('blocked', { text: reason, waitingOn: t.blocked.waitingOn, followUp: t.followUp });
        break;
      }
      case 'unblock': t.blocked = null; t.followUp = ''; log('unblocked', { text: String(o.note || '').trim() }); break;
      case 'note': { const x = String(o.text || '').trim(); if (!x) throw new Error('Write something.'); log('note', { text: x }); break; }
      case 'approve':
        if (!t.needsApproval) throw new Error('This task has no payment to approve.');
        if (!open) throw new Error('Already done.');
        t.approval = { at, by: ctx.by, text: String(o.text || '').trim(), amount: money2(t.amount), payee: String(t.payee || '') };
        log('approved', { text: t.approval.text, amount: t.approval.amount, payee: t.approval.payee });
        break;
      case 'handToJosh': { // the PA (or anyone) thinks it is AI work or otherwise Josh's: one way only
        if (!open) throw new Error('Already done.');
        const why = String(o.reason || '').trim(); if (!why) throw new Error('Say why it is for Josh.');
        t.owner = 'josh'; t.ownerWhy = why; if (role !== 'josh') t.routeChecked = false; log('handed', { text: why });
        break;
      }
      case 'giveToPA': {
        if (route(t).locked) throw new Error('AI-related work stays with Josh.');
        t.owner = 'pa'; t.routeChecked = true; t.ownerWhy = String(o.reason || 'Josh checked: not AI work.').trim(); log('routed', { text: t.ownerWhy });
        break;
      }
      case 'confirmRoute': t.routeChecked = true; log('routed', { text: t.owner === 'josh' ? 'Josh keeps it.' : 'Josh checked: PA job.' }); break;
      case 'done': {
        if (!open) throw new Error('Already done.');
        if (t.needsApproval && !approvalOk(t) && o.outcome !== 'na') throw new Error(t.approval ? 'The amount or payee changed after Josh approved it. It needs approving again.' : 'Josh has not approved this payment yet. Discuss it with him first.');
        const probs = checkEvidence(o);
        if (probs.length) { const e = new Error(probs.join(' ')); e.problems = probs; throw e; }
        t.evidence = { outcome: o.outcome, note: String(o.note).trim(), ref: String(o.ref || '').trim(), link: String(o.link || '').trim(), files: Number(o.files) || 0, at, by: ctx.by };
        // Done is always later than the last change, so an earlier sign-off can never count for this new Done
        // (even if this browser's clock is behind): verified() needs ack.at >= doneAt.
        const last = Date.parse(task.updatedAt || '') || 0;
        t.doneAt = Number(ctx.now) > last ? at : new Date(last + 1).toISOString();
        t.status = 'done'; t.blocked = null; t.snooze = null; t.followUp = ''; // `more` stays: Josh's note is history, and only he may change it
        if (money2(t.amount) > 0 && !t.paidOn && o.outcome === 'action') t.paidOn = today; // same as the desk's Done: it counts as paid today
        log('status', { status: 'done', text: t.evidence.note });
        break;
      }
      case 'verify':
        if (t.status !== 'done') throw new Error('Only a Done task can be verified.');
        if (!t.evidence) throw new Error('There is no evidence to check yet.');
        // dated after the Done, even if this browser's clock is behind the PA's
        t.ack = { at: Number(ctx.now) > (Date.parse(t.doneAt || '') || 0) ? at : new Date(Date.parse(t.doneAt) + 1).toISOString(), by: ctx.by, name: ctx.name || 'Josh' }; log('ack');
        break;
      case 'sendBack': {
        if (t.status !== 'done') throw new Error('Only a Done task can be sent back.');
        const text = String(o.text || '').trim();
        if (!text) throw new Error('Say what still needs doing.');
        t.more = { at, by: ctx.by, name: ctx.name || 'Josh', text }; t.ack = null; t.status = 'doing'; t.doneAt = '';
        t.followUp = isDay(o.followUp) ? o.followUp : addDays(today, 2);
        log('more', { text, followUp: t.followUp });
        break;
      }
    }
    t.updatedAt = action === 'done' ? t.doneAt : at; t.updatedBy = ctx.by;
    return t;
  }
  // verified = Josh signed off after the latest Done (same test as ackOf on the desk)
  const verified = t => t.status === 'done' && !!(t.ack && t.ack.at && String(t.ack.at) >= String(t.doneAt || ''));
  const snoozed = (t, today) => !!(t.snooze && t.snooze.until > today && t.status !== 'done');

  // ---------------------------------------------------------------- lists
  // What Josh (and the PA) see: each open task lands in exactly one of overdue / blocked / dueSoon / snoozed / later;
  // done tasks are awaiting (not verified yet) or completed.
  function buckets(tasks, now, soonDays) {
    const today = local(now).day, soon = addDays(today, soonDays == null ? 3 : soonDays);
    const b = { overdue: [], blocked: [], dueSoon: [], snoozed: [], later: [], awaiting: [], completed: [], unacknowledged: [] };
    for (const t of tasks) {
      if (t.status === 'done') { (verified(t) ? b.completed : b.awaiting).push(t); continue; }
      if (!t.paAck && t.owner !== 'josh') b.unacknowledged.push(t);
      if (t.blocked) b.blocked.push(t);
      else if (snoozed(t, today)) b.snoozed.push(t);
      else if (t.due && t.due < today) b.overdue.push(t);
      else if (t.due && t.due <= soon) b.dueSoon.push(t);
      else b.later.push(t);
    }
    const byDue = (x, y) => String(x.due || '9999').localeCompare(String(y.due || '9999'));
    Object.values(b).forEach(l => l.sort(byDue));
    return b;
  }

  // ---------------------------------------------------------------- reminders and escalation
  const POLICY = {
    ackAfterHours: 4,       // new task not acknowledged: remind the PA after 4 hours
    ackEscalateHours: 24,   // ...and tell Josh after 24 hours
    dueSoonDays: 1,         // remind the PA the day before it is due and on the day
    overdueEscalateDays: 2, // overdue by 2 days or more: tell Josh
    blockedEscalateDays: 3, // blocked for 3 days: tell Josh
    verifyRemindDays: 2,    // done but not checked by Josh for 2 days: remind Josh
    quiet: { from: 18, to: 8, weekends: true } // nothing is sent 18:00-08:00 or on weekends (SA time); it waits
  };
  const hoursSince = (at, now) => (Number(now) - Date.parse(at)) / HOUR;
  // Works out which reminders are due now. Each one has a key (task + kind + day) so it is sent at most once a day.
  // Returns [{ key, taskId, kind, to: 'pa' | 'josh', text, escalation }].
  function planReminders(tasks, now, policy) {
    const p = { ...POLICY, ...(policy || {}) }, L = local(now), today = L.day, out = [];
    const add = (t, kind, to, text, escalation) => out.push({ key: `${t.id}:${kind}:${today}`, taskId: t.id, kind, to, text, escalation: !!escalation });
    for (const t of tasks) {
      const doer = t.owner === 'josh' ? 'josh' : 'pa';
      if (t.status === 'done') {
        if (!verified(t) && t.doneAt && hoursSince(t.doneAt, now) >= p.verifyRemindDays * 24) add(t, 'verify', 'josh', `Done, waiting for your check: ${t.title}`);
        continue;
      }
      if (snoozed(t, today)) continue;
      if (doer === 'pa' && !t.paAck) {
        const h = hoursSince(t.createdAt, now);
        if (h >= p.ackEscalateHours) add(t, 'ack-escalate', 'josh', `Not acknowledged after ${Math.floor(h)} hours: ${t.title}`, true);
        else if (h >= p.ackAfterHours) add(t, 'ack', 'pa', `New task, please acknowledge: ${t.title}`);
      }
      if (t.blocked) {
        const d = daysBetween(local(Date.parse(t.blocked.at)).day, today);
        if (t.followUp && t.followUp <= today) add(t, 'follow-up', doer, `Follow up${t.blocked.waitingOn ? ' with ' + t.blocked.waitingOn : ''}: ${t.title}`);
        if (d >= p.blockedEscalateDays) add(t, 'blocked-escalate', 'josh', `Blocked for ${d} days (${t.blocked.reason}): ${t.title}`, true);
        continue;
      }
      if (t.more && t.followUp && t.followUp <= today) add(t, 'follow-up', doer, `Sent back, still open: ${t.title} (${t.more.text})`);
      if (t.due) {
        const d = daysBetween(today, t.due);
        if (d < 0) {
          add(t, 'overdue', doer, `${-d} day${d === -1 ? '' : 's'} overdue: ${t.title}`);
          if (-d >= p.overdueEscalateDays && doer === 'pa') add(t, 'overdue-escalate', 'josh', `${-d} days overdue: ${t.title}`, true);
        } else if (d <= p.dueSoonDays) add(t, 'due', doer, d === 0 ? `Due today: ${t.title}` : `Due tomorrow: ${t.title}`);
      }
    }
    return out;
  }
  function quietNow(now, policy) {
    const q = { ...POLICY.quiet, ...((policy || {}).quiet || {}) }, L = local(now);
    return (q.weekends && (L.weekday === 0 || L.weekday === 6)) || L.hour >= q.from || L.hour < q.to;
  }

  // ---------------------------------------------------------------- delivery adapters and the delivery log
  // An adapter: { name, enabled, configured, tested, send(msg) -> Promise<{ id }> }.
  // It is only used for real when all three switches are true. Until then deliveries go to the dry-run adapter,
  // which writes what would have been sent into the log and sends nothing.
  function adapterLive(a) { return !!(a && a.enabled && a.configured && a.tested && typeof a.send === 'function'); }
  function dryRunAdapter() { return { name: 'dry-run', enabled: true, configured: true, tested: true, dry: true, send: () => ({ id: 'dry-' + Math.random().toString(36).slice(2, 8) }) }; }
  const RETRY_MIN = [5, 30, 120]; // minutes to wait before attempt 2, 3, 4
  const MAX_ATTEMPTS = 4;
  // Delivers planned reminders. `log` is the list of earlier delivery entries (kept in Firestore later; in the demo,
  // in this browser). Returns { log, sent, skipped, failed } with the new entries added.
  // channels: ordered list of adapters to try (e.g. [push, emailFallback]); the dry-run adapter is used when none is live.
  // The delivery steps, written once. `yield` hands back one send to make; deliver() awaits it (browser, Node),
  // deliverSync() calls it directly (Google Apps Script, where sends are plain blocking calls).
  function* deliverSteps(plan, ctx) {
    const now = ctx.now, at = iso(now), log = [...(ctx.log || [])], res = { sent: 0, dry: 0, skipped: 0, failed: 0, deferred: 0 };
    const people = ctx.people || {};
    const live = (ctx.channels || []).filter(adapterLive);
    const chain = live.length ? live : [ctx.dryRun || dryRunAdapter()];
    const off = (ctx.channels || []).filter(a => !adapterLive(a)).map(a => `${a.name} off (${!a.enabled ? 'not switched on' : !a.configured ? 'not configured' : 'not tested'})`);
    const quiet = quietNow(now, ctx.policy);
    for (const r of plan) {
      const prev = log.filter(e => e.key === r.key);
      if (prev.some(e => e.status === 'sent' || e.status === 'dry-run')) { res.skipped++; continue; }
      const fails = prev.filter(e => e.status === 'failed');
      if (fails.length >= MAX_ATTEMPTS) { res.skipped++; continue; }
      const lastFail = fails[fails.length - 1];
      if (lastFail && Number(now) < Date.parse(lastFail.at) + RETRY_MIN[Math.min(fails.length - 1, RETRY_MIN.length - 1)] * 6e4) { res.skipped++; continue; }
      if (quiet) { // nothing goes out at night or on weekends; the dry run behaves the same so the log shows the real timing
        if (!prev.some(e => e.status === 'deferred')) log.push({ key: r.key, taskId: r.taskId, kind: r.kind, to: r.to, at, status: 'deferred', channel: '', text: r.text, note: 'Quiet hours: waits until 08:00 on a weekday.' });
        res.deferred++; continue;
      }
      const msg = { to: people[r.to] || r.to, text: r.text, taskId: r.taskId, kind: r.kind, key: r.key }; // key: one reminder, so a channel can refuse a second copy
      let done = false, errors = [];
      for (const a of chain) {
        try {
          const out = yield () => a.send(msg);
          log.push({ key: r.key, taskId: r.taskId, kind: r.kind, to: r.to, at, status: a.dry ? 'dry-run' : 'sent', channel: a.name, attempt: fails.length + 1, msgId: (out && out.id) || '', note: a.dry && off.length ? off.join('; ') : '', text: r.text, ackAt: '' });
          a.dry ? res.dry++ : res.sent++; done = true; break;
        } catch (e) { errors.push(`${a.name}: ${e && e.message || e}`); }
      }
      if (!done) {
        const attempt = fails.length + 1;
        log.push({ key: r.key, taskId: r.taskId, kind: r.kind, to: r.to, at, status: 'failed', channel: chain.map(a => a.name).join(' > '), attempt, error: errors.join('; '), text: r.text,
          retryAt: attempt < MAX_ATTEMPTS ? new Date(Number(now) + RETRY_MIN[Math.min(attempt - 1, RETRY_MIN.length - 1)] * 6e4).toISOString() : '' });
        res.failed++;
        if (attempt >= MAX_ATTEMPTS) { // give up on this one and tell Josh that delivery is failing (shown on the page even if it can't be sent)
          log.push({ key: `${r.key}:gave-up`, taskId: r.taskId, kind: 'delivery-failing', to: 'josh', at, status: 'alert', channel: '', text: `Could not deliver "${r.text}" after ${attempt} tries. Check the ${chain.map(a => a.name).join(' and ')} setup.`, error: errors.join('; ') });
        }
      }
    }
    return { log, ...res };
  }
  async function deliver(plan, ctx) {
    const it = deliverSteps(plan, ctx);
    let step = it.next();
    while (!step.done) {
      let val, err = null;
      try { val = await step.value(); } catch (e) { err = e || new Error('failed'); }
      step = err ? it.throw(err) : it.next(val);
    }
    return step.value;
  }
  function deliverSync(plan, ctx) {
    const it = deliverSteps(plan, ctx);
    let step = it.next();
    while (!step.done) {
      let val, err = null;
      try { val = step.value(); if (val && typeof val.then === 'function') throw new Error('this channel is asynchronous; use deliver()'); } catch (e) { err = e || new Error('failed'); }
      step = err ? it.throw(err) : it.next(val);
    }
    return step.value;
  }
  // When the PA acknowledges a task, every reminder still open for it is marked acknowledged in the log,
  // so the log shows how long each reminder took to be seen.
  function markAcknowledged(log, taskId, now) {
    const at = iso(now);
    return log.map(e => e.taskId === taskId && (e.status === 'sent' || e.status === 'dry-run') && !e.ackAt && e.to === 'pa' ? { ...e, ackAt: at } : e);
  }

  // ---------------------------------------------------------------- saving a step, and who may save what
  // Fields the workflow adds to patasks. Old tasks without them keep working (missing = not set).
  const WF_FIELDS = ['owner', 'ownerWhy', 'routeChecked', 'nextAction', 'source', 'paAck', 'snooze', 'blocked', 'followUp', 'evidence', 'needsApproval', 'approval'];
  // Only Josh (paBoss, or an office login through the catch-all rule) may change these.
  // The draft rules (landing-src/pa-workflow/firestore.workflow.rules) list the same; a test checks they match.
  const BOSS_ONLY = ['ack', 'more', 'approval', 'needsApproval', 'cancelled'];
  // routeChecked: the team may only set it to false (when handing work to Josh); only Josh confirms a route.
  // What someone who did not add the task may change: the live rules' list plus the PA's workflow fields.
  // `owner` may only ever be changed TO 'josh' by the team (handing work to Josh, never taking it from him).
  const TEAM_FIELDS = ['status', 'updates', 'updatedAt', 'updatedBy', 'updatedName', 'doneAt', 'amount', 'payee', 'place', 'paidOn', 'payRef', 'files',
    'paAck', 'snooze', 'blocked', 'followUp', 'evidence', 'owner', 'ownerWhy', 'routeChecked'];
  // On Josh's own tasks the team may only comment.
  const COMMENT_FIELDS = ['updates', 'updatedAt', 'updatedBy', 'updatedName'];
  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  // The Firestore change for one act(): changed fields, plus the new feed entries (saved with arrayUnion so two
  // people acting at once don't wipe each other's entries).
  function taskPatch(before, after) {
    const set = {}, n = (before.updates || []).length;
    ['status', 'doneAt', 'paidOn', 'ack', 'more', ...WF_FIELDS].forEach(k => { if (!same(before[k], after[k])) set[k] = after[k] === undefined ? null : after[k]; });
    return { set, newUpdates: (after.updates || []).slice(n) };
  }
  // Mirrors the draft rules for patasks updates, so the page refuses what the database would refuse.
  // who: { role: 'boss' | 'team' | 'scheduler', email }. opts: { paEmail: who acknowledges, wfOn: the workflow switch in the database }.
  // Returns '' when allowed, else the reason.
  function mayUpdateTask(who, before, after, opts) {
    const o = { wfOn: true, ...(opts || {}) };
    if (who.role === 'boss') return '';
    if (who.role !== 'team') return 'Only the desk team can change tasks.';
    const changed = Object.keys({ ...before, ...after }).filter(k => !same(before[k], after[k]));
    if (after.updatedBy !== who.email) return 'updatedBy must be you.';
    if (changed.includes('createdBy') || changed.includes('createdAt')) return 'Who added it and when cannot change.';
    const bad = changed.filter(k => BOSS_ONLY.includes(k));
    if (bad.length) return 'Only Josh can change: ' + bad.join(', ') + '.';
    if (changed.includes('routeChecked') && after.routeChecked !== false) return 'Only Josh can change: routeChecked.';
    if (changed.includes('owner') && after.owner !== 'josh') return 'Only Josh can give work to the PA.';
    if ((before.owner || 'pa') === 'josh') { const x = changed.filter(k => !COMMENT_FIELDS.includes(k)); if (x.length) return 'This task is for Josh: you can only add a comment.'; }
    if (before.createdBy !== who.email) { const x = changed.filter(k => !TEAM_FIELDS.includes(k)); if (x.length) return 'Not allowed to change: ' + x.join(', ') + '.'; }
    if (o.paEmail && changed.includes('paAck') && who.email !== o.paEmail) return 'Only the PA acknowledges her tasks.';
    if (!o.wfOn) return '';
    if (after.status === 'done' && before.status !== 'done') {
      const ev = after.evidence || {};
      if (!OUTCOMES[ev.outcome] || !String(ev.note || '').trim()) return 'Done needs evidence (an outcome and a note).';
      if (after.needsApproval && !approvalOk(after) && ev.outcome !== 'na') return 'A payment needs Josh\'s approval (for this amount and payee) before it is done.';
      if (!(String(after.doneAt || '') > String(before.updatedAt || ''))) return 'Done must be dated after the last change.';
    }
    if (before.status === 'done' && after.status === 'done' && (changed.includes('evidence') || changed.includes('doneAt'))) return 'Evidence can\'t change after Done. Move it back to In progress first.';
    if (changed.includes('paidOn') && after.paidOn && after.needsApproval && !approvalOk(after)) return 'Not approved yet, so it can\'t be marked paid.';
    return '';
  }
  // New tasks from the team: always To do, never arriving signed off, approved, sent back or route-checked.
  function mayCreateTask(who, doc) {
    if (who.role === 'boss') return '';
    if (who.role !== 'team') return 'Only the desk team can add tasks.';
    if (doc.createdBy !== who.email || doc.updatedBy !== who.email) return 'A new task must be in your own name.';
    if (doc.status !== 'todo') return 'A new task starts in To do.';
    const bad = ['ack', 'approval', 'more', 'evidence', 'cancelled'].filter(k => doc[k] != null);
    if (bad.length || doc.routeChecked === true) return 'A new task cannot arrive already signed off, approved or checked.';
    return '';
  }
  // Josh's "Routing to check" list: open tasks that start with Josh because they might be AI work, or that someone
  // handed to him, and that he hasn't confirmed yet. He keeps each one or gives it to the PA.
  function routingToCheck(tasks) {
    return tasks.filter(t => t.status !== 'done' && t.owner === 'josh' && t.routeChecked === false);
  }
  // paintake (the review queue): the team adds suggestions; only Josh reviews, edits or deletes them.
  function mayWriteIntake(who, before, after) {
    if (who.role === 'boss') return '';
    if (who.role !== 'team') return 'Only the desk team can add suggestions.';
    if (before) return 'Only Josh reviews suggestions.';
    if (!after || after.state !== 'waiting' || after.capturedBy !== who.email) return 'A new suggestion must be waiting and in your own name.';
    const r = route(after);
    if (after.owner === 'pa' && (r.locked || r.check)) return 'Suggestions that are or may be about AI go to Josh.';
    return '';
  }

  return {
    TZ_MIN, local, addDays, daysBetween, isDay,
    EVERY, dueDate, nextDue, showFrom, repeatTaskId, dueRepeats,
    AI_WORDS, AI_MAYBE, aiRelated, isPayment, route,
    fingerprint, similarity, findDuplicate,
    suggestion, intake, editSuggestion, rejectSuggestion, acceptSuggestion,
    newTask, act, checkEvidence, OUTCOMES, verified, buckets,
    POLICY, planReminders, quietNow,
    adapterLive, dryRunAdapter, deliver, deliverSync, markAcknowledged, RETRY_MIN, MAX_ATTEMPTS,
    WF_FIELDS, BOSS_ONLY, TEAM_FIELDS, COMMENT_FIELDS, taskPatch, mayUpdateTask, mayCreateTask, mayWriteIntake, approvalOk, aiSignals, hashId, routingToCheck
  };
}));
