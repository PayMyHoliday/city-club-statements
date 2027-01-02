// Drives the real desk page (landing/pa/index.html) in headless Chromium against mock-firebase.js: invented people
// (example.test), invented tasks, no network. Checks the workflow with the switch on, and that the desk behaves as
// before with it off. Needs Playwright already on the machine (not a dependency of this repo).
// Run from the repository root:  node landing-src/pa-workflow/tests/desk.check.cjs [screenshot-folder]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const ROOT = path.resolve(__dirname, '../../../landing'), MOCK = fs.readFileSync(path.join(__dirname, 'mock-firebase.js'), 'utf8');
const shots = process.argv[2] || '';
setTimeout(() => { console.log('FAIL whole check took over 170 s, stopped'); process.exit(2); }, 170000).unref();
let WF_ON = true;
const config = () => `window.FIREBASE_CONFIG = {};
window.OWNER_EMAILS = ['josh@example.test'];
window.PA_EMAILS = ['josh@example.test', 'pa@example.test', 'helper@example.test'];
window.PA_OWNER_EMAILS = ['josh@example.test'];
window.PA_NOTIFY = { name: 'Faaria', pa: 'pa@example.test', email: 'pa@example.test', boss: 'josh@example.test', from: 'josh@example.test', fromName: 'Josh' };
window.PA_CATEGORIES = ['Payment', 'Property rates', 'Other'];
window.PA_CLAUDE = false;
window.PA_WORKFLOW = ${WF_ON};`;
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(config()); }
  const f = path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'text/plain' });
  fs.createReadStream(f).pipe(res);
});
const iso = d => d.toISOString().slice(0, 10);
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const now = new Date().toISOString(), yest = new Date(Date.now() - 864e5).toISOString();
const T = (title, extra) => ({ title, notes: '', cat: 'Other', due: day(3), urgent: false, status: 'todo', createdAt: yest, createdBy: 'josh@example.test', createdName: 'Josh',
  amount: 0, payee: '', place: '', paidOn: '', payRef: '', files: 0, cc: [], updates: [{ at: yest, by: 'josh@example.test', name: 'Josh', text: '', kind: 'created' }], updatedAt: yest, updatedBy: 'josh@example.test', updatedName: 'Josh', ...extra });
const SEED = {
  patasks: {
    tOld: T('Demo: renew the parking permit'),
    tPay: T('Demo: pay the agreed supplier balance', { cat: 'Payment', needsApproval: true, owner: 'pa', amount: 100 }),
    tJosh: T('Demo: review the AI assistant plan', { owner: 'josh' })
  },
  parepeat: {
    rAi: { title: 'Demo: check the chatbot usage report', every: 'month', first: day(1), since: day(1), lead: 5, last: '', on: true, cat: 'Other', cc: [] },
    rRates: { title: 'Demo: check the rates statement', every: 'month', first: day(2), since: day(2), lead: 5, last: '', on: true, cat: 'Property rates', cc: [] }
  }
};
const SEED_ON = { ...SEED, paconfig: { workflow: { on: true } } }; // the database switch

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const outside = [], errors = [];
  await page.route(/cdn\.jsdelivr\.net/, r => r.fulfill({ contentType: 'text/javascript', body: /firebase-app-compat/.test(r.request().url()) ? MOCK : '' }));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  page.on('request', r => { const u = r.url(); if (!u.startsWith(base) && !/cdn\.jsdelivr|fonts\.(googleapis|gstatic)/.test(u)) outside.push(u); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  const as = async (email, seed) => {
    await page.goto(base + '/robots.txt');
    await page.evaluate(([email, seed]) => { localStorage.setItem('mock-user', JSON.stringify({ email, displayName: email.split('@')[0] })); if (seed) localStorage.setItem('mock-db', JSON.stringify(seed)); }, [email, seed]);
    await page.goto(base + '/pa/'); await page.waitForSelector('#board .col');
  };
  const db = () => page.evaluate(() => JSON.parse(localStorage.getItem('mock-db')));
  const task = async title => Object.entries((await db()).patasks).find(([, t]) => t.title === title);
  const openTask = async title => { await page.click(`.task:has-text("${title}")`); await page.waitForSelector('#drawer'); };
  const errText = async () => { await page.waitForFunction(() => (document.querySelector('#wf-err') || {}).textContent, null, { timeout: 3000 }).catch(() => {}); return page.locator('#wf-err').innerText(); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png'), fullPage: true }); };
  const ok = (name, fn) => fn().then(() => console.log('ok  ', name), e => { console.log('FAIL', name, '\n    ', String(e.message).split('\n')[0]); process.exitCode = 1; });

  // ---------------- switch OFF: the desk as it is today
  WF_ON = false;
  await as('pa@example.test', SEED);
  await ok('switch off: no review queue or overview, no workflow box, the PA marks Done as before', async () => {
    assert.equal(await page.locator('[data-view=intake]').isVisible(), false);
    await openTask('Demo: renew the parking permit');
    assert.equal(await page.locator('#wf').count(), 0);
    await page.fill('#d-say', 'Done at the counter'); await page.click('#d-done'); await page.waitForTimeout(150);
    const [, t] = await task('Demo: renew the parking permit');
    assert.equal(t.status, 'done'); assert.equal(t.evidence, undefined);
  });
  await ok('switch off: repeated tasks are made as before, with no owner field', async () => {
    await page.waitForTimeout(300);
    const d = await db(); const r = Object.keys(d.patasks).filter(k => k.startsWith('r_'));
    assert.equal(r.length, 2); assert.ok(r.every(k => d.patasks[k].owner === undefined));
  });
  await ok('switch off: the page never reads the switch, the review queue or the reminder log', async () => {
    const reads = await page.evaluate(() => window.__mockReads);
    assert.ok(reads.includes('patasks'));
    for (const c of ['paconfig', 'paintake', 'padelivery']) assert.ok(!reads.includes(c), c);
  });

  // ---------------- config on, but the database switch off (or missing): still the desk as today
  WF_ON = true;
  await as('pa@example.test', SEED);
  await page.waitForTimeout(300);
  await ok('config on, database switch missing: no workflow, no owner on repeats, Done as before', async () => {
    assert.equal(await page.locator('[data-view=intake]').isVisible(), false);
    const d = await db(); assert.ok(Object.keys(d.patasks).filter(k => k.startsWith('r_')).every(k => d.patasks[k].owner === undefined));
    await openTask('Demo: renew the parking permit');
    assert.equal(await page.locator('#wf').count(), 0);
    await page.fill('#d-say', 'Done at the counter'); await page.click('#d-done'); await page.waitForTimeout(150);
    assert.equal((await task('Demo: renew the parking permit'))[1].status, 'done');
    const reads = await page.evaluate(() => window.__mockReads);
    assert.ok(reads.includes('paconfig') && !reads.includes('paintake') && !reads.includes('padelivery'));
  });
  // ---------------- switch ON (config and database)
  WF_ON = true;
  await as('helper@example.test', SEED_ON); // fresh data; a helper's browser makes the repeated tasks, so the PA gets her usual email
  await page.waitForTimeout(300);
  await as('pa@example.test');
  await page.waitForTimeout(300);
  await ok('switch on: a repeated AI task goes to Josh and the PA is not emailed about it', async () => {
    const d = await db();
    const ai = Object.entries(d.patasks).find(([k]) => k.startsWith('r_rAi_'))[1], rates = Object.entries(d.patasks).find(([k]) => k.startsWith('r_rRates_'))[1];
    assert.equal(ai.owner, 'josh'); assert.equal(rates.owner, 'pa');
    const mails = Object.values(d.outbox || {});
    assert.ok(mails.some(m => /rates statement/.test(m.subject)), 'PA emailed about the rates task');
    assert.ok(!mails.some(m => /chatbot/.test(m.subject)), 'no email about the AI task');
  });
  await ok('PA captures a suggestion; the same email again is refused', async () => {
    await page.click('[data-view=intake]');
    const fill = async (title, ref, ai) => { await page.fill('#i-title', title); await page.fill('#i-ref', ref); await page.fill('#i-next', 'Ask the agent if it is released'); await page.fill('#i-unsure', 'Not clear if documents are still needed'); await page.fill('#i-due', day(4)); await page.selectOption('#i-cat', 'Other'); await page.selectOption('#i-ai', ai); await page.click('#i-go'); };
    await fill('Demo: confirm shipment DEMO-1 release', 'demo-email-1', ''); await page.waitForTimeout(100);
    assert.match(await page.locator('#i-err').innerText(), /about AI/, 'the AI question must be answered');
    await fill('Demo: confirm shipment DEMO-1 release', 'demo-email-1', 'no'); await page.waitForTimeout(150);
    await fill('Something else', 'demo-email-1', 'no');
    assert.match(await page.locator('#i-err').innerText(), /same email/);
    await fill('Demo: renew the Claude team plan', 'demo-email-2', 'no'); await page.waitForTimeout(150);   // the word catches it even if answered "no"
    await fill('Demo: renew the booking tool subscription', 'demo-email-3', 'unsure'); await page.waitForTimeout(150);
    const q = Object.values((await db()).paintake);
    assert.equal(q.length, 3); assert.equal(q.find(x => /Claude/.test(x.title)).owner, 'josh');
    const unsure = q.find(x => /booking tool/.test(x.title)); assert.equal(unsure.owner, 'josh'); assert.equal(unsure.routeCheck, true);
    const direct = await page.evaluate(async () => { try { await firebase.firestore().collection('paintake').doc('s_fake').set({ title: 'Set up the booking bot', state: 'waiting', capturedBy: 'pa@example.test', owner: 'pa', source: { ref: 'x' } }); return 'saved'; } catch (e) { return e.code; } });
    assert.equal(direct, 'permission-denied', 'a maybe-AI suggestion aimed at the PA is refused by the database');
  });
  await ok('PA cannot accept suggestions (no buttons, and the database refuses)', async () => {
    assert.equal(await page.locator('[data-ia=ok]').count(), 0);
    const err = await page.evaluate(async () => { const c = firebase.firestore().collection('paintake'); const s = await c.get(); try { await c.doc(s.docs[0].id).update({ state: 'accepted' }); return ''; } catch (e) { return e.code; } });
    assert.equal(err, 'permission-denied');
  });
  await shot('desk-1-review-queue-pa');

  await as('josh@example.test');
  await ok('Josh edits and accepts: a task for the PA with its source, and she is emailed; the AI one stays with Josh, no email', async () => {
    await page.click('[data-view=intake]');
    await page.click('[data-iq]:has-text("shipment") [data-ia=ed]'); await page.fill('[data-ied] [name=nextAction]', 'Call the agent and note the release number'); await page.click('[data-ied] button[type=submit]'); await page.waitForTimeout(150);
    await page.click('[data-iq]:has-text("shipment") [data-ia=ok]'); await page.waitForTimeout(200);
    await page.click('[data-iq]:has-text("Claude") [data-ia=ok]'); await page.waitForTimeout(200);
    const d = await db();
    const ship = Object.values(d.patasks).find(t => /shipment/.test(t.title)), ai = Object.values(d.patasks).find(t => /Claude team plan/.test(t.title));
    assert.equal(ship.owner, 'pa'); assert.equal(ship.source.ref, 'demo-email-1'); assert.equal(ship.nextAction, 'Call the agent and note the release number');
    assert.equal(ai.owner, 'josh');
    const mails = Object.values(d.outbox);
    assert.ok(mails.some(m => /shipment/.test(m.subject) && m.to[0] === 'pa@example.test'));
    assert.ok(!mails.some(m => /Claude/.test(m.subject)));
  });

  await as('pa@example.test');
  await ok('PA: card shows Not acknowledged; she acknowledges and starts', async () => {
    assert.match(await page.locator('.task:has-text("shipment")').innerText(), /Not acknowledged/);
    await openTask('Demo: confirm shipment DEMO-1 release');
    await page.click('#wf-ack'); await page.waitForTimeout(150); await page.click('#wf-start'); await page.waitForTimeout(150);
    const [, t] = await task('Demo: confirm shipment DEMO-1 release');
    assert.ok(t.paAck); assert.equal(t.status, 'doing');
    assert.ok(t.updates.some(u => u.kind === 'acknowledged' && u.name));
  });
  await ok('PA: the Done button asks for evidence first and saves nothing until it is given', async () => {
    await page.click('#d-st [data-st=done]'); await page.waitForTimeout(100);
    assert.equal(await page.locator('#wf-done').isVisible(), true);
    assert.equal((await task('Demo: confirm shipment DEMO-1 release'))[1].status, 'doing');
    await page.click('#wf-done button[type=submit]'); await page.waitForTimeout(100);
    assert.match(await errText(), /outcome/);
    await page.selectOption('#wf-out', 'ok'); await page.fill('#wf-note', 'Agent confirmed it is released, nothing outstanding.'); await page.fill('#wf-ref', 'DEMO-REL-9');
    await page.click('#wf-done button[type=submit]'); await page.waitForTimeout(200);
    const [, t] = await task('Demo: confirm shipment DEMO-1 release');
    assert.equal(t.status, 'done'); assert.equal(t.evidence.ref, 'DEMO-REL-9');
    assert.ok(Object.values((await db()).outbox).some(m => m.kind === 'padone'), 'Josh gets the usual Done email');
  });
  await shot('desk-2-pa-drawer');
  await page.keyboard.press('Escape');
  await ok('PA: blocked and snoozed flags; payment cannot be done before approval', async () => {
    await openTask('Demo: pay the agreed supplier balance');
    await page.click('#wf-bl'); await page.fill('#wf-br', 'Waiting for the corrected statement'); await page.click('#wf-blf button[type=submit]'); await page.waitForTimeout(150);
    assert.ok((await task('Demo: pay the agreed supplier balance'))[1].blocked);
    await page.click('#wf-unb'); await page.waitForTimeout(150);
    await page.click('#wf-dn'); await page.selectOption('#wf-out', 'action'); await page.fill('#wf-note', 'Paid the agreed balance today.'); await page.fill('#wf-ref', 'DEMO-PAY');
    await page.click('#wf-done button[type=submit]'); await page.waitForTimeout(150);
    assert.match(await errText(), /not approved/);
    assert.equal(await page.locator('#p-today').count(), 1); { await page.click('#p-today'); await page.waitForTimeout(100); assert.match(await page.locator('#p-err').innerText(), /not approved/); assert.equal((await task('Demo: pay the agreed supplier balance'))[1].paidOn, ''); }
    await page.click('#wf-sn'); await page.fill('#wf-until', day(2)); await page.click('#wf-snf button[type=submit]'); await page.waitForTimeout(150);
    assert.equal((await task('Demo: pay the agreed supplier balance'))[1].snooze.until, day(2));
    await page.keyboard.press('Escape');
  });
  await ok('PA: Josh\'s task has no action buttons, and direct changes to it or to sign-off are refused', async () => {
    await openTask('Demo: review the AI assistant plan');
    assert.equal(await page.locator('#wf-ack, #wf-dn').count(), 0);
    await page.keyboard.press('Escape');
    const r = await page.evaluate(async () => {
      const c = firebase.firestore().collection('patasks'), all = (await c.get()).docs.map(d => ({ id: d.id, ...d.data() }));
      const mine = all.find(t => t.owner === 'josh'), done = all.find(t => t.evidence);
      const tryIt = async (id, ch) => { try { await c.doc(id).update(ch); return 'saved'; } catch (e) { return e.code; } };
      return [await tryIt(mine.id, { status: 'doing' }), await tryIt(done.id, { ack: { at: 'x' } }), await tryIt(mine.id, { owner: 'pa' })];
    });
    assert.deepEqual(r, ['permission-denied', 'permission-denied', 'permission-denied']);
  });
  await ok('PA: "This is for Josh" hands a task over; she can still comment on it, but not take it back', async () => {
    await openTask('Demo: renew the parking permit');
    await page.click('#wf-hj'); await page.fill('#wf-hjr', 'I think this is for the AI parking tool'); await page.click('#wf-hjf button[type=submit]'); await page.waitForTimeout(200);
    const [id, t] = await task('Demo: renew the parking permit');
    assert.equal(t.owner, 'josh'); assert.equal(t.routeChecked, false);
    assert.equal(await page.locator('#wf-dn').count(), 0, 'no more PA buttons on it');
    const r = await page.evaluate(async id => {
      const d = firebase.firestore().collection('patasks').doc(id), at = new Date().toISOString();
      const tryIt = async ch => { try { await d.update({ ...ch, updatedAt: at, updatedBy: 'pa@example.test' }); return 'saved'; } catch (e) { return e.code; } };
      return [await tryIt({ owner: 'pa' }), await tryIt({ updates: firebase.firestore.FieldValue.arrayUnion({ at, by: 'pa@example.test', name: 'Faaria', text: 'Comment for Josh', kind: 'note' }) })];
    }, id);
    assert.deepEqual(r, ['permission-denied', 'saved']);
    await page.keyboard.press('Escape');
  });
  await shot('desk-3-pa-board');

  await as('josh@example.test');
  await ok('Josh: overview lists awaiting check and payments to approve; he approves, verifies and sends back', async () => {
    await page.click('[data-view=flow]');
    const txt = await page.locator('#v-flow').innerText();
    assert.match(txt, /Done, waiting for Josh to check \(1\)/); assert.match(txt, /Payments waiting for Josh's approval \(1\)/); assert.match(txt, /For Josh \(AI and other\) \(\d\)/);
    assert.match(txt, /the reminder script is not running/);
    assert.match(txt, /Routing to check \(1\)/);
    await shot('desk-4-josh-overview');
    await page.click('#v-flow [data-open] :text("Demo: pay the agreed supplier balance")'); await page.click('#wf-ok'); await page.waitForTimeout(150);
    assert.ok((await task('Demo: pay the agreed supplier balance'))[1].approval);
    await page.keyboard.press('Escape');
    await page.click('[data-view=board]');
    await openTask('Demo: confirm shipment DEMO-1 release');
    assert.match(await page.locator('#wf').innerText(), /Evidence: Checked: all in order/);
    await page.click('#s-more'); await page.fill('#s-text', 'Please add the release PDF'); await page.click('#s-send'); await page.waitForTimeout(200);
    const [, t] = await task('Demo: confirm shipment DEMO-1 release');
    assert.equal(t.status, 'todo'); assert.equal(t.more.text, 'Please add the release PDF'); assert.ok(t.followUp, 'a follow-up date is set');
  });
  await ok('Josh: routing to check: he looks at the handed-over task and gives it back to the PA', async () => {
    await page.keyboard.press('Escape');
    await page.click('[data-view=board]');
    await openTask('Demo: renew the parking permit');
    await page.click('#wf-give'); await page.waitForTimeout(200);
    const [, t] = await task('Demo: renew the parking permit');
    assert.equal(t.owner, 'pa'); assert.equal(t.routeChecked, true);
    await page.keyboard.press('Escape');
  });
  await as('pa@example.test');
  await ok('PA: after approval the payment can be marked done; then Josh verifies it', async () => {
    await openTask('Demo: pay the agreed supplier balance');
    await page.click('#wf-dn'); await page.selectOption('#wf-out', 'action'); await page.fill('#wf-note', 'Paid the agreed balance today.'); await page.fill('#wf-ref', 'DEMO-PAY');
    await page.click('#wf-done button[type=submit]'); await page.waitForTimeout(200);
    assert.equal((await task('Demo: pay the agreed supplier balance'))[1].status, 'done');
    await as('josh@example.test');
    await page.click('.tkw:has-text("supplier balance") [data-ack]'); await page.waitForTimeout(200);
    assert.ok((await task('Demo: pay the agreed supplier balance'))[1].ack);
  });
  await ok('rollback: Josh turns the database switch off and the workflow disappears without a reload; on again, it is back', async () => {
    await page.click('[data-view=flow]');
    await page.evaluate(() => firebase.firestore().collection('paconfig').doc('workflow').set({ on: false }));
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-view=intake]').isVisible(), false);
    assert.equal(await page.locator('#v-flow').isVisible(), false, 'back on the board');
    await openTask('Demo: pay the agreed supplier balance');
    assert.equal(await page.locator('#wf').count(), 0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => firebase.firestore().collection('paconfig').doc('workflow').set({ on: true }));
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-view=intake]').isVisible(), true);
    const [, t] = await task('Demo: pay the agreed supplier balance'); assert.ok(t.status === 'done' && t.ack && t.evidence, 'data unchanged');
  });
  await ok('no requests left the machine and no script errors', async () => { assert.deepEqual(outside, []); assert.deepEqual(errors, []); });
  await browser.close(); server.close();
})();
