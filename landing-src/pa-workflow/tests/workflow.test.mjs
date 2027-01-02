// Tests for landing/pa/workflow.js. Run from the repository root:  node --test landing-src/pa-workflow/tests/
// Uses only Node's built-in test runner (no packages to install).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { loadFlow, root } from './load.mjs';

const F = loadFlow();
const T = s => Date.parse(s);                        // a moment, UTC
const SA = (day, hh = '10:00') => T(`${day}T${hh}:00+02:00`); // a moment in South African time
const josh = now => ({ role: 'josh', by: 'josh', name: 'Josh', now });
const pa = now => ({ role: 'pa', by: 'pa', name: 'PA', now });
const evidence = { outcome: 'ok', note: 'Checked the portal, filing shows as received.', ref: 'DEMO-REF-1' };

// ------------------------------------------------------------------ recurrence
test('recurrence: monthly dates keep the day and clamp to short months', () => {
  const r = { every: 'month', first: '2027-01-31' };
  assert.deepEqual([0, 1, 2, 3].map(k => F.dueDate(r, k)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.equal(F.dueDate({ every: 'month', first: '2028-01-31' }, 1), '2028-02-29'); // leap year
  assert.equal(F.dueDate({ every: 'year', first: '2028-02-29' }, 1), '2029-02-28');
});
test('recurrence: weeks, fortnights, quarters, half years cross year ends', () => {
  assert.equal(F.dueDate({ every: 'week', first: '2026-12-28' }, 1), '2027-01-04');
  assert.equal(F.dueDate({ every: 'fortnight', first: '2026-12-28' }, 2), '2027-01-25');
  assert.equal(F.dueDate({ every: 'quarter', first: '2026-11-15' }, 1), '2027-02-15');
  assert.equal(F.dueDate({ every: 'half', first: '2026-08-31' }, 1), '2027-02-28');
});
test('recurrence: matches the desk\'s own rpDue() exactly (same rules, not a second system)', () => {
  const html = readFileSync(path.join(root, 'landing/pa/index.html'), 'utf8');
  const grab = re => { const m = html.match(re); assert.ok(m, 'desk code not found: ' + re); return m[0]; };
  const src = [
    grab(/const isoDay = d => [^\n]+/), grab(/const RP_MONTHS = [^\n]+/), grab(/const dayOf = [^\n]+/),
    grab(/function rpDue\(r, k\) \{[\s\S]*?\n {2}\}/)
  ].join('\n') + '\nself.rpDue = rpDue;';
  const self = {}; vm.runInThisContext('(function (self) {' + src + '\n})')(self);
  const rules = [['month', '2027-01-31'], ['2month', '2026-12-30'], ['quarter', '2027-05-31'], ['half', '2027-08-29'], ['year', '2028-02-29'], ['week', '2027-01-01'], ['fortnight', '2026-12-31']];
  for (const [every, first] of rules) for (let k = 0; k < 30; k++) assert.equal(F.dueDate({ every, first }, k), self.rpDue({ every, first }, k), `${every} ${first} #${k}`);
});
test('recurrence: tasks appear `lead` days early, with the desk\'s r_<rule>_<due> ids, never twice', () => {
  const rule = { id: 'rates', title: 'Check the rates account', every: 'month', first: '2027-01-25', since: '2027-01-25', lead: 5, last: '' };
  assert.deepEqual(F.dueRepeats(rule, '2027-01-19', []).make, []);
  const a = F.dueRepeats(rule, '2027-01-20', []);
  assert.deepEqual(a.make, [{ id: 'r_rates_2027-01-25', due: '2027-01-25' }]);
  assert.equal(a.last, '2027-01-25');
  // already made (e.g. by another browser): the rule moves on but makes nothing
  assert.deepEqual(F.dueRepeats(rule, '2027-01-20', ['r_rates_2027-01-25']).make, []);
  // after it moved on, nothing until February's one shows
  assert.deepEqual(F.dueRepeats({ ...rule, last: '2027-01-25' }, '2027-02-10', []).make, []);
});
test('recurrence: paused, broken or backdated rules cannot flood the list', () => {
  const rule = { id: 'w', title: 'Weekly check', every: 'week', first: '2020-01-06', since: '2020-01-06', lead: 0, last: '' };
  assert.equal(F.dueRepeats(rule, '2027-01-01', []).make.length, 24);
  assert.equal(F.dueRepeats({ ...rule, on: false }, '2027-01-01', []).make.length, 0);
  assert.equal(F.dueRepeats({ ...rule, first: '2027-02-30' }, '2027-03-05', []).make.length, 0);
  assert.equal(F.dueRepeats({ ...rule, every: 'sometimes' }, '2027-03-05', []).make.length, 0);
});

// ------------------------------------------------------------------ routing
test('routing: AI-related work goes to Josh and is locked there', () => {
  for (const title of ['Renew the Claude subscription', 'OpenAI API key expiring', 'AI agent for bookings: compare quotes', 'ChatGPT team plan invoice', 'Prompt for the guest chatbot']) {
    const r = F.route({ title });
    assert.equal(r.owner, 'josh', title); assert.equal(r.locked, true, title);
  }
  assert.equal(F.route({ title: 'Invoice', source: { from: 'billing@anthropic.com' } }).owner, 'josh');
});
test('routing: words that merely contain the letters "ai" stay with the PA', () => {
  for (const title of ['Check if the rates were paid', 'Reply to the email from the landlord', 'Maintain the gate motor', 'Send the detailed statement', 'Chair repair quote', 'Fix the rain gutter']) {
    assert.equal(F.route({ title }).owner, 'pa', title);
  }
});
test('routing: the reviewer cannot hand AI work to the PA, but can move other work to Josh', () => {
  const now = SA('2027-01-04');
  const { item } = F.suggestion({ title: 'Claude usage alert', source: { ref: 'demo-ai-1' }, nextAction: 'Look at usage', due: '2027-01-08' }, josh(now));
  assert.throws(() => F.editSuggestion(item, { owner: 'pa' }, josh(now)), /stays with Josh/);
  const { item: b } = F.suggestion({ title: 'Check courier release', source: { ref: 'demo-ship-1' }, nextAction: 'Call the agent', due: '2027-01-08' }, josh(now));
  assert.equal(F.editSuggestion(b, { owner: 'josh' }, josh(now)).owner, 'josh');
  // editing the title of a PA item into an AI one moves it to Josh
  assert.equal(F.editSuggestion(b, { title: 'Set up the AI assistant for shipping emails' }, josh(now)).owner, 'josh');
});

// ------------------------------------------------------------------ duplicates and the review queue
const base = { title: 'Check supplier statement against invoices', source: { kind: 'email', ref: 'demo-thread-100' }, counterparty: 'Example Supplier', nextAction: 'Match each line', due: '2027-01-15' };
test('dedupe: the same email twice is refused', () => {
  const now = SA('2027-01-04');
  const a = F.intake([], base, pa(now));
  assert.equal(a.ok, true);
  const b = F.intake(a.queue, { ...base, title: 'Something else', source: { kind: 'email', ref: ' DEMO-thread-100 ' } }, pa(now));
  assert.equal(b.ok, false); assert.equal(b.duplicate.kind, 'same-source'); assert.equal(b.queue.length, 1);
});
test('dedupe: same job in different words/case from another email is refused; a similar one is only flagged', () => {
  const now = SA('2027-01-04');
  const a = F.intake([], base, pa(now));
  const same = F.intake(a.queue, { ...base, title: 'CHECK invoices against the supplier statement!', source: { ref: 'demo-thread-101' } }, pa(now));
  assert.equal(same.ok, false); assert.equal(same.duplicate.kind, 'same-job');
  const near = F.intake(a.queue, { ...base, title: 'Check supplier statement against December invoices', source: { ref: 'demo-thread-102' } }, pa(now));
  assert.equal(near.ok, true); assert.equal(near.item.maybeDuplicateOf, a.item.id);
  const nextMonth = F.intake(a.queue, { ...base, due: '2027-02-15', source: { ref: 'demo-thread-103' } }, pa(now));
  assert.equal(nextMonth.ok, true); assert.equal(nextMonth.item.maybeDuplicateOf, a.item.id, 'flagged, not refused: next month is a new job');
  const otherSupplier = F.intake(a.queue, { ...base, counterparty: 'Other Supplier', source: { ref: 'demo-thread-104' } }, pa(now));
  assert.equal(otherSupplier.ok, true); assert.equal(otherSupplier.item.maybeDuplicateOf, undefined);
});
test('dedupe: a rejected suggestion is not suggested again from the same email, and tasks count too', () => {
  const now = SA('2027-01-04');
  const a = F.intake([], base, pa(now));
  const rej = F.rejectSuggestion(a.item, 'Already handled by the bookkeeper', josh(now));
  assert.equal(F.intake([rej], base, pa(now)).ok, false);
  const task = { id: 't1', title: base.title, counterparty: base.counterparty, due: base.due, source: { ref: 'other' } };
  assert.equal(F.intake([], { ...base, source: { ref: 'new-one' } }, pa(now), [task]).ok, false);
});
test('review: incomplete captures are refused with plain reasons', () => {
  const r = F.intake([], { title: 'Something' }, pa(SA('2027-01-04')));
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 3); // no source, no next action, no due date or recurrence
});
test('review: edit is logged, reject needs a reason, accept makes a task or a repeated rule', () => {
  const now = SA('2027-01-04');
  const { item } = F.intake([], { ...base, uncertainty: 'Not sure if the credit note is included' }, pa(now));
  const ed = F.editSuggestion(item, { due: '2027-01-20', nextAction: 'Match lines, list any differences for Josh' }, josh(now));
  assert.deepEqual(ed.log.at(-1).fields, ['nextAction', 'due']);
  assert.throws(() => F.editSuggestion(item, { due: '2027-02-31' }, josh(now)), /real date/);
  assert.throws(() => F.rejectSuggestion(ed, ' ', josh(now)), /why/);
  assert.throws(() => F.acceptSuggestion(ed, pa(now)), /Only Josh/);
  const { item: acc, task } = F.acceptSuggestion(ed, josh(now));
  assert.equal(acc.state, 'accepted');
  assert.equal(task.due, '2027-01-20'); assert.equal(task.status, 'todo'); assert.equal(task.owner, 'pa');
  assert.equal(task.source.ref, 'demo-thread-100');
  assert.match(task.notes, /Not sure yet: Not sure if the credit note/);
  assert.throws(() => F.acceptSuggestion(acc, josh(now)), /Already reviewed/);
  const rec = F.intake([], { title: 'Check the property rates account', source: { kind: 'recurring', ref: 'demo-rates-rule' }, nextAction: 'Open the statement, compare to last month', recurrence: { every: 'month', first: '2027-01-25', lead: 5 } }, pa(now));
  const { rule } = F.acceptSuggestion(rec.item, josh(now));
  assert.equal(rule.every, 'month'); assert.equal(rule.since, '2027-01-25'); assert.equal(rule.on, true);
});

// ------------------------------------------------------------------ the PA's actions, evidence and Josh's check
const mkTask = (extra, now) => ({ ...F.newTask({ id: 't1', title: 'Check annual filing status', due: '2027-01-08', ...extra }, josh(now || SA('2027-01-04', '09:00'))) });
test('PA: acknowledge, start, snooze, block and unblock', () => {
  const now = SA('2027-01-04');
  let t = mkTask();
  t = F.act(t, 'acknowledge', pa(now)); assert.ok(t.paAck);
  t = F.act(t, 'start', pa(now)); assert.equal(t.status, 'doing');
  assert.throws(() => F.act(t, 'snooze', pa(now), { until: '2027-01-04' }), /after today/);
  assert.throws(() => F.act(t, 'snooze', pa(now), { until: '2027-01-10' }), /past the due date/);
  t = F.act(t, 'snooze', pa(now), { until: '2027-01-06' }); assert.equal(t.snooze.until, '2027-01-06');
  assert.throws(() => F.act(t, 'block', pa(now), {}), /waiting on/);
  t = F.act(t, 'block', pa(now), { reason: 'Need the company login from the accountant', waitingOn: 'Accountant (demo)' });
  assert.equal(t.followUp, '2027-01-06'); assert.equal(t.status, 'doing');
  t = F.act(t, 'unblock', pa(now), { note: 'Got the login' }); assert.equal(t.blocked, null);
  assert.deepEqual(t.updates.map(u => u.kind), ['created', 'acknowledged', 'status', 'snoozed', 'blocked', 'unblocked']);
});
test('evidence: Done needs an outcome, a sentence and proof; the PA cannot verify', () => {
  const now = SA('2027-01-05');
  const t = F.act(mkTask(), 'start', pa(now));
  assert.throws(() => F.act(t, 'done', pa(now), {}), e => e.problems.length === 3);
  assert.throws(() => F.act(t, 'done', pa(now), { outcome: 'ok', note: 'done', ref: 'x' }), /short sentence/);
  assert.throws(() => F.act(t, 'done', pa(now), { outcome: 'ok', note: 'Checked, all in order here.' }), /reference number, a link or a file/);
  const d = F.act(t, 'done', pa(now), evidence);
  assert.equal(d.status, 'done'); assert.equal(d.evidence.ref, 'DEMO-REF-1');
  assert.throws(() => F.act(d, 'verify', pa(now)), /Only Josh/);
  assert.equal(F.verified(F.act(d, 'verify', josh(now))), true);
});
test('payments: the PA pays only after Josh approves; nothing is marked paid by itself', () => {
  const now = SA('2027-01-05');
  const t = mkTask({ title: 'Pay the supplier statement balance', needsApproval: true });
  assert.throws(() => F.act(t, 'done', pa(now), { ...evidence, outcome: 'action' }), /not approved/);
  assert.throws(() => F.act(t, 'approve', pa(now)), /Only Josh/);
  const ok = F.act(t, 'approve', josh(now), { text: 'Discussed, pay the agreed amount' });
  const d = F.act(ok, 'done', pa(now), { outcome: 'action', note: 'Paid after Josh approved, proof attached.', files: 1 });
  assert.equal(d.status, 'done');
  // a check that finds nothing needs paying can close without approval
  assert.equal(F.act(t, 'done', pa(now), { outcome: 'na', note: 'Statement shows a zero balance, nothing due.', ref: 'DEMO-STMT' }).status, 'done');
  assert.equal(F.isPayment({ title: 'Check whether the rates were paid' }), false, 'checking is not paying');
  assert.equal(F.isPayment({ title: 'Pay the rates' }), true);
});
test('PA cannot act on tasks routed to Josh', () => {
  const t = mkTask({ owner: 'josh' });
  assert.throws(() => F.act(t, 'start', pa(SA('2027-01-05'))), /for Josh/);
});
test('send back: returns to In progress with a reason and a follow-up date, then can be verified after a new Done', () => {
  const now = SA('2027-01-05');
  const d = F.act(F.act(mkTask(), 'start', pa(now)), 'done', pa(now), evidence);
  assert.throws(() => F.act(d, 'sendBack', josh(now), { text: '' }), /still needs doing/);
  const back = F.act(d, 'sendBack', josh(now), { text: 'Please add the filing confirmation PDF' });
  assert.equal(back.status, 'doing'); assert.equal(back.followUp, '2027-01-07'); assert.equal(back.ack, null);
  const again = F.act(back, 'done', pa(SA('2027-01-06')), { ...evidence, files: 1 });
  assert.equal(again.status, 'done'); assert.deepEqual(again.more, back.more, 'the PA does not wipe Josh\'s note');
  assert.equal(F.verified(again), false);
  assert.equal(F.verified(F.act(again, 'verify', josh(SA('2027-01-06')))), true);
});

// ------------------------------------------------------------------ lists
test('lists: due, overdue, blocked, snoozed, awaiting check and completed', () => {
  const now = SA('2027-01-10');
  const mk = (id, extra) => ({ ...F.newTask({ id, title: id, ...extra }, josh(SA('2027-01-04'))), ...extra });
  const tasks = [
    mk('late', { due: '2027-01-08' }), mk('soon', { due: '2027-01-12' }), mk('later', { due: '2027-02-01' }),
    mk('blocked', { due: '2027-01-08', blocked: { reason: 'x', at: '2027-01-09T08:00:00Z' } }),
    mk('snoozed', { due: '2027-01-11', snooze: { until: '2027-01-11' } }),
    mk('waitcheck', { status: 'done', doneAt: '2027-01-09T08:00:00Z', evidence: {} }),
    mk('ok', { status: 'done', doneAt: '2027-01-09T08:00:00Z', ack: { at: '2027-01-09T09:00:00Z' } })
  ];
  const b = F.buckets(tasks, now);
  const ids = k => b[k].map(t => t.id);
  assert.deepEqual(ids('overdue'), ['late']); assert.deepEqual(ids('dueSoon'), ['soon']); assert.deepEqual(ids('later'), ['later']);
  assert.deepEqual(ids('blocked'), ['blocked']); assert.deepEqual(ids('snoozed'), ['snoozed']);
  assert.deepEqual(ids('awaiting'), ['waitcheck']); assert.deepEqual(ids('completed'), ['ok']);
  // a snooze ends by itself
  assert.deepEqual(F.buckets(tasks, SA('2027-01-11')).dueSoon.map(t => t.id), ['snoozed', 'soon']); // sorted by due date
});

// ------------------------------------------------------------------ reminders, escalation, follow-up
const people = { pa: 'pa@example.test', josh: 'josh@example.test' };
test('reminders: acknowledge after 4 h, escalate to Josh after 24 h, stop once acknowledged', () => {
  const t = mkTask({}, SA('2027-01-04', '08:00'));
  assert.deepEqual(F.planReminders([t], SA('2027-01-04', '11:00')).map(r => r.kind), []);
  assert.deepEqual(F.planReminders([t], SA('2027-01-04', '12:30')).map(r => r.kind), ['ack']);
  assert.deepEqual(F.planReminders([t], SA('2027-01-05', '09:00')).map(r => [r.kind, r.to]), [['ack-escalate', 'josh']]);
  assert.deepEqual(F.planReminders([F.act(t, 'acknowledge', pa(SA('2027-01-05')))], SA('2027-01-05', '09:00')), []);
});
test('reminders: due tomorrow, due today, overdue, then escalation after 2 days; snooze silences them', () => {
  const t = F.act(mkTask({ due: '2027-01-08' }), 'acknowledge', pa(SA('2027-01-04')));
  const kinds = day => F.planReminders([t], SA(day)).map(r => r.kind);
  assert.deepEqual(kinds('2027-01-06'), []);
  assert.deepEqual(kinds('2027-01-07'), ['due']);
  assert.deepEqual(kinds('2027-01-08'), ['due']);
  assert.deepEqual(kinds('2027-01-09'), ['overdue']);
  assert.deepEqual(kinds('2027-01-10'), ['overdue', 'overdue-escalate']);
  const sn = F.act(t, 'snooze', pa(SA('2027-01-09')), { until: '2027-01-12', reason: 'Office closed until Tuesday' });
  assert.deepEqual(F.planReminders([sn], SA('2027-01-10')), []);
  assert.deepEqual(F.planReminders([sn], SA('2027-01-12')).map(r => r.kind), ['overdue', 'overdue-escalate']);
});
test('follow-up: blocked tasks get a chase reminder on the follow-up date and escalate after 3 days; sent-back tasks too', () => {
  let t = F.act(mkTask({ due: '2027-01-30' }), 'start', pa(SA('2027-01-04')));
  t = F.act(t, 'block', pa(SA('2027-01-04')), { reason: 'Waiting for the clearing agent', waitingOn: 'Clearing agent (demo)', followUp: '2027-01-05' });
  assert.deepEqual(F.planReminders([t], SA('2027-01-05')).map(r => r.kind), ['follow-up']);
  assert.match(F.planReminders([t], SA('2027-01-05'))[0].text, /Follow up with Clearing agent/);
  assert.deepEqual(F.planReminders([t], SA('2027-01-07')).map(r => r.kind), ['follow-up', 'blocked-escalate']);
  const d = F.act(F.act(t, 'unblock', pa(SA('2027-01-05'))), 'done', pa(SA('2027-01-05')), evidence);
  const back = F.act(d, 'sendBack', josh(SA('2027-01-05')), { text: 'Need the release number' });
  assert.deepEqual(F.planReminders([back], SA('2027-01-06')).map(r => r.kind), []);
  assert.deepEqual(F.planReminders([back], SA('2027-01-07')).map(r => r.kind), ['follow-up']);
  // done but not checked for 2 days reminds Josh
  assert.deepEqual(F.planReminders([d], SA('2027-01-07', '11:00')).map(r => [r.kind, r.to]), [['verify', 'josh']]);
});

// ------------------------------------------------------------------ delivery: dry run, disabled channels, failures
test('delivery: push and fallback stay off until enabled, configured AND tested; the dry run logs instead', async () => {
  let pushed = 0;
  const push = { name: 'push', enabled: true, configured: true, tested: false, send: async () => { pushed++; return { id: 'p' }; } };
  const email = { name: 'email', enabled: false, configured: true, tested: true, send: async () => { pushed++; return { id: 'e' }; } };
  assert.equal(F.adapterLive(push), false); assert.equal(F.adapterLive(email), false);
  const now = SA('2027-01-07');
  const plan = F.planReminders([F.act(mkTask(), 'acknowledge', pa(now))], now);
  const r = await F.deliver(plan, { now, channels: [push, email], people });
  assert.equal(pushed, 0, 'nothing was really sent');
  assert.equal(r.dry, 1); assert.equal(r.sent, 0);
  assert.equal(r.log[0].status, 'dry-run');
  assert.match(r.log[0].note, /push off \(not tested\); email off \(not switched on\)/);
});
test('delivery: each reminder goes once a day; quiet hours hold it until morning', async () => {
  const t = F.act(mkTask(), 'acknowledge', pa(SA('2027-01-04')));
  const now = SA('2027-01-07');
  const one = await F.deliver(F.planReminders([t], now), { now, channels: [], people });
  const two = await F.deliver(F.planReminders([t], now + 36e5), { now: now + 36e5, channels: [], people, log: one.log });
  assert.equal(two.skipped, 1); assert.equal(two.log.length, 1);
  const night = SA('2027-01-07', '20:00');
  const n = await F.deliver(F.planReminders([t], night), { now: night, channels: [], people, log: [] });
  assert.equal(n.deferred, 1); assert.equal(n.log[0].status, 'deferred');
  const n2 = await F.deliver(F.planReminders([t], night + 36e5), { now: night + 36e5, channels: [], people, log: n.log });
  assert.equal(n2.log.length, 1, 'deferred is logged once, not every run');
  const sat = SA('2027-01-09', '10:00');
  assert.equal(F.quietNow(sat), true);
});
test('delivery failures: logged, retried with back-off, falls back, and after 4 tries Josh is alerted', async () => {
  let calls = 0;
  const bad = { name: 'push', enabled: true, configured: true, tested: true, send: async () => { calls++; throw new Error('503 from push service'); } };
  const t = F.act(mkTask(), 'acknowledge', pa(SA('2027-01-04')));
  let now = SA('2027-01-07', '09:00'), log = [];
  const run = async () => { const r = await F.deliver(F.planReminders([t], now), { now, channels: [bad], people, log }); log = r.log; return r; };
  let r = await run();
  assert.equal(r.failed, 1); assert.equal(log[0].status, 'failed'); assert.match(log[0].error, /503/); assert.ok(log[0].retryAt);
  now += 2 * 6e4; r = await run(); assert.equal(r.skipped, 1, 'waits 5 minutes before trying again');
  now += 4 * 6e4; r = await run(); assert.equal(r.failed, 1);
  now += 31 * 6e4; r = await run(); assert.equal(r.failed, 1);
  now += 121 * 6e4; r = await run(); assert.equal(r.failed, 1);
  assert.equal(calls, 4);
  const alert = log.find(e => e.status === 'alert');
  assert.ok(alert); assert.equal(alert.to, 'josh'); assert.match(alert.text, /after 4 tries/);
  now += 600 * 6e4; r = await run(); assert.equal(calls, 4, 'gives up after 4');
  // with a working fallback the same reminder is delivered by the fallback
  const good = { name: 'email', enabled: true, configured: true, tested: true, send: async () => ({ id: 'm1' }) };
  const f = await F.deliver(F.planReminders([t], SA('2027-01-07', '09:00')), { now: SA('2027-01-07', '09:00'), channels: [bad, good], people });
  assert.equal(f.sent, 1); assert.equal(f.log[0].channel, 'email');
});
test('acknowledgement is written onto the delivery log', async () => {
  const t = mkTask({}, SA('2027-01-04', '08:00'));
  const now = SA('2027-01-04', '13:00');
  const r = await F.deliver(F.planReminders([t], now), { now, channels: [], people });
  const acked = F.markAcknowledged(r.log, t.id, SA('2027-01-04', '13:20'));
  assert.equal(acked[0].kind, 'ack'); assert.equal(acked[0].ackAt, new Date(SA('2027-01-04', '13:20')).toISOString());
});

// ------------------------------------------------------------------ audit additions (2 Jan 2027)
test('routing: keywords are not the only guard; maybe-AI work starts with Josh for a manual check', () => {
  const now = SA('2027-01-04');
  const cap = x => F.suggestion({ source: { ref: 'demo-r-' + Math.random() }, nextAction: 'x', due: '2027-01-08', ...x }, pa(now)).item;
  const unsure = cap({ title: 'Renew the booking tool subscription', aiAnswer: 'unsure' });
  assert.equal(unsure.owner, 'josh'); assert.equal(unsure.routeCheck, true); assert.equal(unsure.ownerLocked, false);
  const yes = cap({ title: 'Renew the booking tool subscription', aiAnswer: 'yes' });
  assert.equal(yes.owner, 'josh'); assert.equal(yes.ownerLocked, true);
  for (const t of ['Fix the WhatsApp booking bot', 'Zapier automation stopped', 'Transcription service invoice', 'Perplexity Pro renewal'])
    assert.deepEqual([F.route({ title: t }).owner, F.route({ title: t }).check], ['josh', true], t);
  for (const t of ['Ask the clearing agent for the release note', 'Buy prepaid electricity tokens for Unit 00', 'Washing machine repair quote', 'Update the model home photos'])
    assert.equal(F.route({ title: t }).owner, 'pa', t);
  // a task's notes count too (a title can be vague)
  assert.equal(F.route({ title: 'Renew subscription', notes: 'The ChatGPT team plan' }).locked, true);
});
test('dedupe: the same email gets the same document id, whoever captures it and however the reference is typed', () => {
  const a = F.suggestion({ title: 'A', source: { kind: 'email', ref: 'demo-thread-100' } }, pa(SA('2027-01-04'))).item;
  const b = F.suggestion({ title: 'B', source: { kind: 'email', ref: ' DEMO-thread-100 ' } }, josh(SA('2027-01-05'))).item;
  const c = F.suggestion({ title: 'A', source: { kind: 'email', ref: 'demo-thread-101' } }, pa(SA('2027-01-04'))).item;
  assert.equal(a.id, b.id); assert.notEqual(a.id, c.id); assert.match(a.id, /^s_[a-z0-9]+$/);
});
test('time zones: the desk\'s rpDue and workflow.js agree whatever time zone the browser is in; SA day is fixed', async () => {
  const { execFileSync } = await import('node:child_process');
  const script = `
    const fs = require('fs'), vm = require('vm');
    const html = fs.readFileSync(process.argv[1] + '/landing/pa/index.html', 'utf8');
    const g = re => html.match(re)[0];
    const self = {};
    vm.runInThisContext('(function (self) {' + [g(/const isoDay = d => [^\\n]+/), g(/const RP_MONTHS = [^\\n]+/), g(/const dayOf = [^\\n]+/), g(/function rpDue\\(r, k\\) \\{[\\s\\S]*?\\n {2}\\}/)].join('\\n') + '\\nself.rpDue = rpDue;\\n})')(self);
    vm.runInThisContext('(function (self, module) {' + fs.readFileSync(process.argv[1] + '/landing/pa/workflow.js', 'utf8') + '\\n})')(self, undefined);
    let bad = 0;
    for (const every of ['week', 'fortnight', 'month', 'quarter', 'year']) for (const first of ['2027-03-28', '2027-10-31', '2028-02-29', '2027-01-31'])
      for (let k = 0; k < 40; k++) if (self.rpDue({ every, first }, k) !== self.PAFlow.dueDate({ every, first }, k)) bad++;
    const d = self.PAFlow.local(Date.parse('2027-01-01T22:30:00Z')).day;
    process.stdout.write(JSON.stringify({ bad, d }));`;
  for (const TZ of ['Africa/Johannesburg', 'Europe/London', 'America/New_York', 'Pacific/Auckland', 'UTC']) {
    const out = JSON.parse(execFileSync(process.execPath, ['-e', script, root], { env: { ...process.env, TZ } }).toString());
    assert.deepEqual(out, { bad: 0, d: '2027-01-02' }, TZ);
  }
});
