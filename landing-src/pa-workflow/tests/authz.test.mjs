// Who may change what (workflow.js mayUpdateTask / mayCreateTask / mayWriteIntake), and a check that the draft
// Firestore rules list the same fields. The rules themselves are not run here: the Firebase emulator is not installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadFlow, root, liveIdentifiers } from './load.mjs';

const F = loadFlow();
const SA = (day, hh = '10:00') => Date.parse(`${day}T${hh}:00+02:00`);
const boss = { role: 'boss', email: 'josh@example.test' }, pa = { role: 'team', email: 'pa@example.test' }, other = { role: 'team', email: 'helper@example.test' };
const stranger = { role: 'none', email: 'someone@example.test' };
const OPT = { paEmail: 'pa@example.test' };
const paCtx = (d = '2027-01-05', h) => ({ role: 'pa', by: 'pa@example.test', name: 'PA', now: SA(d, h) });
const helperCtx = { role: 'pa', by: 'helper@example.test', name: 'Helper', now: SA('2027-01-05') };
const jCtx = (d = '2027-01-05', h) => ({ role: 'josh', by: 'josh@example.test', name: 'Josh', now: SA(d, h) });
const base = extra => ({ ...F.newTask({ id: 't1', title: 'Check the demo filing status', due: '2027-01-08', ...extra }, { by: 'josh@example.test', now: SA('2027-01-04') }), createdBy: 'josh@example.test', updatedAt: new Date(SA('2027-01-04')).toISOString(), updatedBy: 'josh@example.test' });
const by = (t, who, ch) => ({ ...t, ...ch, updatedBy: who.email });           // a raw change, as a script in the browser console could send
const evidence = { outcome: 'ok', note: 'Checked, filing shows as received.', ref: 'DEMO-1' };

test('the PA may acknowledge, start, snooze, block and mark done with evidence on a task someone else added', () => {
  let t = base();
  for (const [a, o] of [['acknowledge'], ['start'], ['snooze', { until: '2027-01-07' }], ['block', { reason: 'Waiting for a call back' }], ['unblock'], ['done', evidence]]) {
    const n = F.act(t, a, paCtx(), o);
    assert.equal(F.mayUpdateTask(pa, t, n, OPT), '', a);
    t = n;
  }
});
test('only the PA acknowledges her tasks (a helper can\'t silence her reminders)', () => {
  const t = base(), n = F.act(t, 'acknowledge', helperCtx);
  assert.match(F.mayUpdateTask(other, t, n, OPT), /Only the PA/);
});
test('the PA may not sign off, send back, approve, route-check or give herself Josh\'s work', () => {
  const t = base();
  for (const ch of [{ ack: { at: 'x' } }, { more: { text: 'x' } }, { approval: { at: 'x' } }, { needsApproval: true }, { routeChecked: true }, { cancelled: { at: 'x' } }]) {
    assert.match(F.mayUpdateTask(pa, t, by(t, pa, ch), OPT), /Only Josh/, JSON.stringify(ch));
  }
  const mine = base({ owner: 'josh' });
  assert.match(F.mayUpdateTask(pa, mine, by(mine, pa, { owner: 'pa' }), OPT), /Only Josh can give work/);
  assert.match(F.mayUpdateTask(pa, mine, by(mine, pa, { status: 'doing' }), OPT), /only add a comment/);
  assert.equal(F.mayUpdateTask(pa, mine, by(mine, pa, { updates: [{ text: 'A question for Josh' }] }), OPT), '', 'comments are fine');
  assert.throws(() => F.act(mine, 'start', paCtx()), /for Josh/);
});
test('handing work to Josh is allowed one way; it lands in his "Routing to check" list', () => {
  const t = base(); delete t.routeChecked; // a task from before the workflow has no routeChecked field
  const h = F.act(t, 'handToJosh', paCtx(), { reason: 'Looks like it is about the AI booking tool' });
  assert.equal(F.mayUpdateTask(pa, t, h, OPT), '');
  assert.equal(h.owner, 'josh'); assert.equal(h.routeChecked, false);
  assert.deepEqual(F.routingToCheck([h, t]).map(x => x.id), ['t1']);
  const back = F.act(h, 'giveToPA', jCtx());
  assert.equal(back.owner, 'pa'); assert.equal(back.routeChecked, true);
  assert.throws(() => F.act(h, 'giveToPA', paCtx()), /Only Josh/);
  const ai = base({ title: 'Renew the Claude plan', owner: 'josh' });
  assert.throws(() => F.act(ai, 'giveToPA', jCtx()), /stays with Josh/);
});
test('Done needs evidence; an unapproved payment is refused; Josh may still mark Done his way', () => {
  const t = base();
  assert.match(F.mayUpdateTask(pa, t, by(t, pa, { status: 'done', doneAt: '2027-01-05T10:00:00.000Z' }), OPT), /evidence/);
  const pay = base({ needsApproval: true }); pay.amount = 100; pay.payee = 'Example Supplier (demo)';
  const ev = { ...evidence, outcome: 'action' };
  assert.match(F.mayUpdateTask(pa, pay, by(pay, pa, { status: 'done', doneAt: '2027-01-05T10:00:00.000Z', evidence: ev }), OPT), /approval/);
  assert.equal(F.mayUpdateTask(pa, pay, by(pay, pa, { status: 'done', doneAt: '2027-01-05T10:00:00.000Z', evidence: { ...evidence, outcome: 'na' } }), OPT), '');
  assert.equal(F.mayUpdateTask(boss, t, { ...t, status: 'done' }, OPT), '');
});
test('approval covers one amount and payee: changing either afterwards needs approving again', () => {
  const pay = { ...base({ needsApproval: true }), amount: 100, payee: 'Example Supplier (demo)' };
  const ok = F.act(pay, 'approve', jCtx());
  assert.equal(F.approvalOk(ok), true);
  const changed = { ...ok, amount: 250 };
  assert.equal(F.approvalOk(changed), false);
  assert.throws(() => F.act(changed, 'done', paCtx('2027-01-06'), { ...evidence, outcome: 'action' }), /changed after Josh approved/);
  assert.match(F.mayUpdateTask(pa, ok, by(ok, pa, { amount: 250, status: 'done', doneAt: '2027-01-06T10:00:00.000Z', evidence: { ...evidence, outcome: 'action' } }), OPT), /approval/);
  const d = F.act(ok, 'done', paCtx('2027-01-06'), { ...evidence, outcome: 'action' });
  assert.equal(d.paidOn, '2027-01-06', 'marked paid the way the desk does it today');
  assert.equal(F.mayUpdateTask(pa, ok, d, OPT), '');
});
test('the PA can\'t mark an unapproved payment "paid" through the payment fields either', () => {
  const pay = { ...base({ needsApproval: true }), amount: 100, payee: 'Example Supplier (demo)' };
  assert.match(F.mayUpdateTask(pa, pay, by(pay, pa, { paidOn: '2027-01-05' }), OPT), /Not approved/);
});
test('a stale sign-off can\'t be reused: Done must be dated after the last change, and evidence is locked once done', () => {
  const d = F.act(F.act(base(), 'start', paCtx('2027-01-05', '09:00')), 'done', paCtx('2027-01-05', '09:30'), evidence);
  const v = F.act(d, 'verify', jCtx('2027-01-05', '11:00'));
  const reopened = by(v, pa, { status: 'doing', updatedAt: new Date(SA('2027-01-06')).toISOString() }); // moved back with the status buttons
  assert.equal(F.mayUpdateTask(pa, v, reopened, OPT), '');
  // backdating the new Done to before Josh's old sign-off is refused
  const sneaky = by(reopened, pa, { status: 'done', doneAt: d.doneAt, evidence: { ...evidence, note: 'Different result, same old date' } });
  assert.match(F.mayUpdateTask(pa, reopened, sneaky, OPT), /after the last change/);
  const honest = F.act(reopened, 'done', paCtx('2027-01-06', '10:05'), { ...evidence, note: 'Checked again, still fine.' });
  assert.equal(F.verified(honest), false, 'needs Josh again');
  assert.match(F.mayUpdateTask(pa, v, by(v, pa, { evidence: { ...evidence, note: 'Edited after the sign-off' } }), OPT), /can't change after Done/);
  // a PA clock running behind still produces a later Done
  const slow = F.act(reopened, 'done', { ...paCtx('2027-01-01'), now: SA('2027-01-01') }, evidence);
  assert.ok(slow.doneAt > reopened.updatedAt);
});
test('someone who did not add the task may only change the listed fields; the creator may edit their own', () => {
  const t = base();
  assert.match(F.mayUpdateTask(other, t, by(t, other, { title: 'Renamed' }), OPT), /Not allowed to change: title/);
  const own = { ...t, createdBy: other.email };
  assert.equal(F.mayUpdateTask(other, own, by(own, other, { title: 'Renamed' }), OPT), '');
  assert.match(F.mayUpdateTask(other, own, by(own, other, { ack: { at: 'x' } }), OPT), /Only Josh/, 'even the creator cannot sign off');
  assert.match(F.mayUpdateTask(other, own, by(own, other, { createdBy: 'x@example.test' }), OPT), /cannot change/);
  assert.match(F.mayUpdateTask(pa, t, { ...t, status: 'doing', updatedBy: 'someone-else@example.test' }, OPT), /updatedBy/);
  assert.match(F.mayUpdateTask(stranger, t, by(t, stranger, { status: 'doing' }), OPT), /Only the desk team/);
});
test('with the database switch off, the workflow limits don\'t apply (the desk works as today)', () => {
  const t = base();
  assert.equal(F.mayUpdateTask(pa, t, by(t, pa, { status: 'done', doneAt: '2027-01-05T10:00:00.000Z' }), { ...OPT, wfOn: false }), '');
  assert.match(F.mayUpdateTask(pa, t, by(t, pa, { ack: { at: 'x' } }), { ...OPT, wfOn: false }), /Only Josh/, 'sign-off stays Josh\'s');
});
test('new tasks from the team start in To do and can\'t arrive signed off, approved or checked', () => {
  const doc = { title: 'x', status: 'todo', createdBy: pa.email, updatedBy: pa.email };
  assert.equal(F.mayCreateTask(pa, doc), '');
  assert.match(F.mayCreateTask(pa, { ...doc, status: 'done' }), /To do/);
  assert.match(F.mayCreateTask(pa, { ...doc, ack: { at: 'x' } }), /signed off/);
  assert.match(F.mayCreateTask(pa, { ...doc, routeChecked: true }), /checked/);
  assert.match(F.mayCreateTask(pa, { ...doc, createdBy: 'x@example.test' }), /own name/);
});
test('Josh\'s verify and send back pass; the same change from the PA fails', () => {
  const d = F.act(base(), 'done', paCtx(), evidence);
  const v = F.act(d, 'verify', jCtx()), b = F.act(d, 'sendBack', jCtx(), { text: 'Add the PDF' });
  assert.equal(F.mayUpdateTask(boss, d, v, OPT), ''); assert.equal(F.mayUpdateTask(boss, d, b, OPT), '');
  assert.notEqual(F.mayUpdateTask(pa, d, by(v, pa, {}), OPT), ''); assert.notEqual(F.mayUpdateTask(pa, d, by(b, pa, {}), OPT), '');
  assert.equal(F.verified(F.act(d, 'verify', { ...jCtx(), now: SA('2027-01-01') })), true, 'a sign-off from a slow clock still counts');
});
test('review queue: the team adds in their own name, only Josh reviews; AI or maybe-AI suggestions can\'t be aimed at the PA', () => {
  const { item } = F.suggestion({ title: 'Check demo shipment release', source: { ref: 'demo-1' }, nextAction: 'Ask the agent', due: '2027-01-08' }, { by: pa.email, now: SA('2027-01-04') });
  assert.equal(item.owner, 'pa', '"agent" alone is not treated as AI');
  assert.equal(F.mayWriteIntake(pa, null, item), '');
  assert.match(F.mayWriteIntake(pa, null, { ...item, capturedBy: 'someone-else@example.test' }), /own name/);
  assert.match(F.mayWriteIntake(pa, null, { ...item, state: 'accepted' }), /waiting/);
  assert.match(F.mayWriteIntake(pa, item, { ...item, state: 'accepted' }), /Only Josh/);
  assert.equal(F.mayWriteIntake(boss, item, { ...item, state: 'accepted' }), '');
  assert.match(F.mayWriteIntake(pa, null, { ...item, title: 'Claude plan renewal', owner: 'pa' }), /AI/);
  assert.match(F.mayWriteIntake(pa, null, { ...item, title: 'Set up the booking bot', owner: 'pa' }), /AI/);
  assert.match(F.mayWriteIntake(stranger, null, item), /desk team/);
});
test('taskPatch saves only what changed, and new feed entries separately', () => {
  const t = base(), n = F.act(t, 'block', paCtx(), { reason: 'Waiting on the agent', waitingOn: 'Agent (demo)' });
  const p = F.taskPatch(t, n);
  assert.deepEqual(Object.keys(p.set).sort(), ['blocked', 'followUp', 'status']);
  assert.equal(p.newUpdates.length, 1); assert.equal(p.newUpdates[0].kind, 'blocked');
});
test('the draft rules list the same fields as workflow.js and name no real account', () => {
  const rules = readFileSync(path.join(root, 'landing-src/pa-workflow/firestore.workflow.rules'), 'utf8');
  const list = re => { const m = rules.match(re); assert.ok(m, String(re)); return m[1].split(',').map(s => s.trim().replace(/'/g, '')).filter(Boolean).sort(); };
  assert.deepEqual(list(/BOSS_ONLY\s*\*\/\s*\[([^\]]+)\]/), [...F.BOSS_ONLY].sort());
  assert.deepEqual(list(/TEAM_FIELDS\s*\*\/\s*\[([^\]]+)\]/), [...F.TEAM_FIELDS].sort());
  assert.deepEqual(list(/COMMENT_FIELDS\s*\*\/\s*\[([^\]]+)\]/), [...F.COMMENT_FIELDS].sort());
  assert.deepEqual(list(/evidence\.outcome in \[([^\]]+)\]/), Object.keys(F.OUTCOMES).sort());
  for (const x of liveIdentifiers()) assert.ok(!rules.includes(x), 'the draft rules contain a live identifier');
});
