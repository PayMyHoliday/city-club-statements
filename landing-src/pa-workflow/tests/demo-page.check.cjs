// Clicks through landing/pa/workflow-demo.html in a headless browser and checks what happens on screen.
// Optional: needs Playwright with Chromium already on the machine (it is not a dependency of this repository).
// Run from the repository root:  node landing-src/pa-workflow/tests/demo-page.check.cjs [screenshot-folder]
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert/strict');
const page_url = 'file://' + path.resolve(__dirname, '../../../landing/pa/workflow-demo.html');
const shots = process.argv[2] || '';
setTimeout(() => { console.log('FAIL whole check took over 90 s, stopped'); process.exit(2); }, 90000).unref();
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(4000); // a missing button fails in 4 s instead of hanging
  const outside = [], errors = [];
  page.on('request', r => { const u = r.url(); if (!u.startsWith('file://') && !/fonts\.(googleapis|gstatic)\.com/.test(u)) outside.push(u); });
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(page_url);
  const S = () => page.evaluate(() => window.__demo.state());
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png'), fullPage: true }); };
  const card = t => page.locator('.item', { hasText: t }).first();
  const ok = (name, fn) => fn().then(() => console.log('ok  ', name), e => { console.log('FAIL', name, '\n    ', e.message.split('\n')[0]); process.exitCode = 1; });

  await ok('review queue shows 7 suggestions, AI one routed to Josh, forwarded copy flagged', async () => {
    assert.equal(await page.locator('[data-q]').count(), 7);
    await assert.doesNotReject(card('AI assistant usage alert').locator('.chip.josh').waitFor({ timeout: 2000 }));
    assert.match(await card('against December invoices').innerText(), /maybe the same as/);
  });
  await shot('1-review-queue');
  await ok('capturing the same email again is refused', async () => {
    await page.fill('#cap [name=title]', 'Check the filing again'); await page.fill('#cap [name=ref]', 'demo-email-001');
    await page.fill('#cap [name=nextAction]', 'Look it up'); await page.fill('#cap [name=due]', '2027-01-15');
    await page.click('#cap button[type=submit]');
    assert.match(await page.locator('#cap .err').innerText(), /Already on the list \(same email\)/);
  });
  await ok('edit, then accept the filing check as a task for Faaria', async () => {
    await card('annual company filing').locator('[data-qa=edit]').click();
    await page.fill('[data-edit] [name=due]', '2027-01-14'); await page.click('[data-edit] button[type=submit]');
    await card('annual company filing').locator('[data-qa=accept]').click();
    const s = await S(); const t = s.tasks.find(x => x.title === 'Check annual company filing status');
    assert.equal(t.due, '2027-01-14'); assert.equal(t.owner, 'pa'); assert.equal(t.source.ref, 'demo-email-001');
  });
  await ok('reject needs a reason; rejected duplicate stays in history', async () => {
    await card('against December invoices').locator('[data-qa=reject]').click();
    await page.click('[data-rej] button[type=submit]');
    assert.match(await page.locator('[data-rej] .err').innerText(), /why/);
    await page.fill('[data-rej] [name=reason]', 'Same statement as the one above'); await page.click('[data-rej] button[type=submit]');
    assert.equal((await S()).queue.find(q => q.id === 's_stmt2').state, 'rejected');
  });
  await ok('AI item cannot be given to Faaria and lands with Josh', async () => {
    await card('AI assistant usage alert').locator('[data-qa=edit]').click();
    assert.equal(await page.locator('[data-edit] option[value=pa]').isDisabled(), true);
    await page.click('[data-edit] [data-qa=cancel]');
    await card('AI assistant usage alert').locator('[data-qa=accept]').click();
    assert.equal((await S()).tasks.find(t => t.title.startsWith('AI assistant')).owner, 'josh');
  });
  await ok('rates suggestion becomes repeated work', async () => {
    await card('property rates account').locator('[data-qa=accept]').click();
    assert.equal((await S()).rules.length, 1);
  });
  await page.click('[data-role=pa]'); await page.click('[data-view=jobs]');
  await shot('2-faaria-jobs');
  await ok('Faaria acknowledges and starts the filing check; AI task is not on her list', async () => {
    assert.equal(await page.locator('.item', { hasText: 'AI assistant' }).count(), 0);
    await card('annual company filing').locator('[data-ta=acknowledge]').click();
    await card('annual company filing').locator('[data-ta=start]').click();
    assert.equal((await S()).tasks.find(t => t.title === 'Check annual company filing status').status, 'doing');
  });
  await ok('Done without evidence is refused, with evidence it goes to Josh', async () => {
    await card('annual company filing').locator('[data-tf=done]').click();
    await page.click('[data-tsub=done] button:not([type=button])');
    assert.match(await card('annual company filing').locator('.err').innerText(), /outcome/);
    await card('annual company filing').locator('[data-tf=done]').click();
    await page.selectOption('[data-tsub=done] [name=outcome]', 'ok');
    await page.fill('[data-tsub=done] [name=note]', 'Portal shows the return as filed on time.');
    await page.fill('[data-tsub=done] [name=ref]', 'DEMO-FILING-REF');
    await page.click('[data-tsub=done] button:not([type=button])');
    assert.equal((await S()).tasks.find(t => t.title === 'Check annual company filing status').status, 'done');
  });
  await ok('payment cannot be marked done before Josh approves', async () => {
    await card('Pay the agreed supplier').locator('[data-tf=done]').click();
    await page.selectOption('[data-tsub=done] [name=outcome]', 'action');
    await page.fill('[data-tsub=done] [name=note]', 'Paid the agreed balance.'); await page.fill('[data-tsub=done] [name=ref]', 'DEMO-PAY');
    await page.click('[data-tsub=done] button:not([type=button])');
    assert.match(await card('Pay the agreed supplier').locator('.err').innerText(), /not approved/);
  });
  await ok('Faaria snoozes and flags blocked', async () => {
    await card('signed lease addendum').locator('[data-tf=block]').click();
    await page.fill('[data-tsub=block] [name=reason]', 'Tenant is away until next week'); await page.click('[data-tsub=block] button:not([type=button])');
    assert.ok((await S()).tasks.find(t => t.id === 't_lease').blocked);
  });
  await page.click('[data-role=josh]'); await page.click('[data-view=overview]');
  await ok('Josh sees awaiting check, verifies one and sends one back', async () => {
    await card('annual company filing').locator('[data-ta=verify]').click();
    await card('courier invoice').locator('[data-tf=sendBack]').click();
    await page.fill('[data-tsub=sendBack] [name=text]', 'Please attach the quote as well'); await page.click('[data-tsub=sendBack] button:not([type=button])');
    const s = await S();
    assert.ok(s.tasks.find(t => t.title === 'Check annual company filing status').ack);
    assert.equal(s.tasks.find(t => t.id === 't_courier').status, 'doing');
    await card('Pay the agreed supplier').locator('[data-ta=approve]').click();
    assert.ok((await S()).tasks.find(t => t.id === 't_pay').approval);
  });
  await shot('3-josh-overview');
  await ok('reminder check: everything is dry-run, nothing sent', async () => {
    await page.click('#run');
    await page.waitForTimeout(200);
    const s = await S();
    assert.ok(s.log.length > 0); assert.ok(s.log.every(e => e.status === 'dry-run'), s.log.map(e => e.status).join());
  });
  await ok('moving the clock makes the repeated rates task once, not twice', async () => {
    for (let i = 0; i < 17; i++) { await page.click('[data-clock="1d"]'); await page.waitForTimeout(30); }
    await page.click('#run'); await page.waitForTimeout(100);
    const s = await S(); assert.equal(s.tasks.filter(t => t.repeat).length, 1, 'one repeated task');
  });
  await ok('a failing push is logged, retried, and Josh gets a delivery alert', async () => {
    await page.click('[data-view=log]'); await page.check('#pushFail');
    await page.click('[data-clock="9am"]'); await page.waitForTimeout(100); // first try happens here
    for (const m of [6, 31, 121]) { await page.evaluate(m => { window.__demo.state().clock += m * 6e4; return window.__demo.check(); }, m); }
    const s = await S();
    assert.ok(s.log.some(e => e.status === 'failed' && /503/.test(e.error)));
    assert.ok(s.log.some(e => e.status === 'alert'));
  });
  await shot('4-delivery-log');
  await ok('no network calls leave the page and no script errors', async () => { assert.deepEqual(outside, []); assert.deepEqual(errors, []); });
  await browser.close();
})();
