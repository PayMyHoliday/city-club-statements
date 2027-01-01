# Josh's Desk: PA workflow (first reviewable version, demo only)

Status: **not live**. Nothing here is wired to Firestore, the mailers, WhatsApp, push or any inbox. Nothing runs on a schedule.

## Files

| File | What it is |
|---|---|
| `landing/pa/workflow.js` | All the rules, as pure functions (no Firebase, no network, no clock of its own). |
| `landing/pa/workflow-demo.html` | Demo page at `pa/workflow-demo.html`. Made-up data, kept in the browser's localStorage only. |
| `landing-src/pa-workflow/tests/workflow.test.mjs` | 26 unit tests (Node's built-in runner, no packages). |
| `landing-src/pa-workflow/tests/demo-page.check.cjs` | 15 click-through checks of the demo page (needs Playwright already installed on the machine; it is not a repo dependency). |

`pa/index.html` (the live desk) is **not changed**.

## Run the checks

```
node --test landing-src/pa-workflow/tests/*.test.mjs
node landing-src/pa-workflow/tests/demo-page.check.cjs [folder-for-screenshots]   # optional, stops itself after 90 s
```

## How it fits the existing desk (extends, does not compete)

- Status stays To do / In progress / Done (`patasks.status`). No "Waiting" column: **blocked** and **snoozed** are flags on a task and show as lists.
- Josh's **verify** is the existing `ack` field; **send back** is the existing `more` field.
- Repeated work uses the Repeated tasks rules (`parepeat`) and the same task ids `r_<rule>_<due>`. A test reads `rpDue()` out of `pa/index.html` and checks both give the same dates for 210 cases.
- New task fields (all optional, old tasks keep working): `owner` ('pa' | 'josh'), `nextAction`, `source {kind, ref, from, subject, receivedAt}`, `paAck {at,by}`, `snooze {until,reason}`, `blocked {reason,waitingOn,at}`, `followUp`, `evidence {outcome,note,ref,link,files}`, `needsApproval`, `approval {at,by,text}`.
- New collections needed at launch: `paintake` (review queue) and `padelivery` (reminder/delivery log).

## Rules in this version

- **Review queue**: a capture needs a title, a source reference, a next action and a due date or a repeat. Same email (source ref) or the same job in other words (same title words + counterparty + due month) is refused; a similar one is only flagged for the reviewer. Rejected items need a reason and still block the same email coming back. Only Josh accepts.
- **Routing**: anything about AI (whole words: AI, Claude, Anthropic, OpenAI, ChatGPT, GPT, LLM, API key, prompt, chatbot…) goes to Josh and cannot be handed to the PA. "paid", "email", "maintain" do not count.
- **PA actions**: acknowledge, start, snooze (future date; reason if past the due date), blocked (reason, who, chase date, default 2 days), done (outcome + a sentence + a reference, link or file).
- **Payments**: a task marked as a payment cannot be marked done as paid until Josh approves it (after discussing it). The system never pays and never marks anything paid by itself. A check that finds nothing to pay can close as "Not needed".
- **Josh**: verify or send back (with what still needs doing; a follow-up reminder 2 days later).
- **Reminders**: acknowledge after 4 h → Josh after 24 h; due tomorrow and today; overdue daily → Josh at 2 days; blocked chased on the follow-up date → Josh at 3 days; done but unchecked → Josh after 2 days. Once per task, kind and day. Nothing goes out 18:00–08:00 or at weekends (SA time).
- **Delivery**: a channel is used only when it is enabled, configured and tested. Until then the dry-run adapter logs what would be sent. A failure is logged, retried after 5, 30 and 120 minutes, falls back to the next live channel, and after 4 tries Josh gets a delivery alert. Acknowledging a task stamps the reminder log entries.

## Limitations (honest list)

- Demo only: not connected to the real tasks, no Firestore rules written for the new collections, nothing published.
- No scheduler exists. On the live desk, repeated tasks are still made only when someone opens the desk. Reminders need a real scheduler to be useful.
- No inbox reading. Capture is by hand; automatic suggestions from email are not built.
- Working hours are fixed (08:00–18:00 weekdays, UTC+2). Public holidays are not known.
- The demo page has no sign-in (it only ever shows the made-up data in the file).

## Steps to launch (each needs Joshua's go-ahead)

1. **Wire the desk** (code, one pull request): add Review, blocked/snooze/acknowledge/evidence buttons and the overview lists to `pa/index.html`, reading/writing `patasks`, `paintake`, `padelivery`, using `workflow.js`.
2. **Firestore rules** (Joshua publishes in the Firebase console, project `club-club-statements`): `paintake` read/create by `paTeam()`, accept/reject/edit by `paBoss()`; `padelivery` create by the scheduler account, read by `paTeam()`; `patasks` updates so the PA can set only `paAck/snooze/blocked/followUp/evidence/status` and only Josh sets `ack/more/approval`.
3. **Scheduler** (pick one, then test it): an Apps Script time trigger in the josh@boasouthafrica.com "Josh's Desk" project (same pattern as Mailer.gs, every 15 minutes) or a Netlify scheduled function. Needs a sign-in for the script (like the mailer login) and the rules in step 2. Run it in dry-run for a week and compare the log with what Faaria saw.
4. **Delivery channels**, one at a time, each stays off until a test send is confirmed:
   - Email fallback: reuse the existing `outbox` + Mailer.gs (kind `pareminder`); rule change to allow that kind.
   - WhatsApp: Meta Business account, approved template, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `PA_WHATSAPP_TO` in Netlify (citycluboperations). Not set up yet.
   - Browser push: Firebase Cloud Messaging web push key (VAPID), a service worker on cityclubops.co.za, Faaria allowing notifications on her phone. Not built.
5. **Inbox suggestions** (later, optional): the existing `scripts/Inbox.gs` pattern could write to `paintake` instead of creating tasks, so every email suggestion still passes Josh's review.
