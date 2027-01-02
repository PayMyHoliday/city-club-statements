# Josh's Desk: PA workflow

Status: **not live**. Two switches: `PA_WORKFLOW` in `landing/config.js` (false in this deploy) and the database switch
`paconfig/workflow` (does not exist yet, so it reads as off for everyone). No rules published, no scheduler installed, no channel sending,
no inbox connected. Everything was tested offline with invented data and mocks.

## Files

| File | What it is |
|---|---|
| `landing/pa/workflow.js` | All the rules as pure functions: review queue, duplicates, routing, the PA's steps, evidence, Josh's check, lists, reminders, delivery with retries, and who may change what. Used by the desk, the demo page, the reminder script and the tests. |
| `landing/pa/index.html` | The desk. New code runs only while both switches are on: **Review queue** and **Overview** tabs, a **Workflow** box in the task drawer, chips on cards, evidence before Done, AI routing, "Routing to check". |
| `landing/config.js` | `window.PA_WORKFLOW = false`. |
| `landing/pa/workflow-demo.html` | Stand-alone demo with made-up data in the browser only. |
| `landing-src/pa-workflow/firestore.workflow.rules` | **Draft** rules for `patasks`, `paintake`, `padelivery`, `paconfig`. Not published, not run in an emulator. |
| `landing-src/pa-workflow/PAReminders.gs` | **Draft** Apps Script scheduler and delivery adapter. Safe defaults: reads only and logs. Not installed. |
| `landing-src/pa-workflow/tests/` | Tests (below). `mock-firebase.js` is a stand-in for Firebase used only by the desk check. |

## Tests (run from the repository root, no installs)

```
node --test landing-src/pa-workflow/tests/*.test.mjs        # 58 unit tests: workflow, permissions, scheduler, time zones, candidate
node landing-src/pa-workflow/tests/desk.check.cjs           # 18 checks of the real desk page on a mock database
node landing-src/pa-workflow/tests/demo-page.check.cjs      # 15 checks of the demo page
```
The two `.check.cjs` files need Playwright and Chromium already on the machine (not repo dependencies) and stop themselves after
170 s / 90 s. They serve the page from 127.0.0.1, block every outside request and fail if any is attempted.

## Audit (2 Jan 2027): what was found and fixed

Compared against the live rules file and the desk's sign-in and data flows. Fixed here, each with a test:

1. **An old sign-off could count for a new Done.** The PA could reopen a checked task and send a Done dated before Josh's old thumbs up.
   Now Done must be dated after the last change, and a sign-off must be later than the Done (also with a slow clock on either side).
2. **Evidence could be edited after Done.** Now locked while the task stays Done (move it back to In progress to change it).
3. **Payment approval was not tied to what was approved.** Approval now records amount and payee; if either changes, it needs approving
   again. The PA also can't mark an unapproved payment "paid" through the Payment box ("Paid today"), which was a way around it.
4. **Done through the workflow didn't mark a payment paid**, so it kept showing in Payments. Fixed (same as the desk's own Done).
5. **A helper could acknowledge for the PA** (and silence her reminders). Now only the PA's own login can.
6. **The PA couldn't comment on Josh's tasks.** She can now comment, but not change them.
7. **Two people capturing the same email at once made two suggestions.** The suggestion's id now comes from the email reference, so the
   second one is refused. Accepting twice (two windows, double click) makes one task.
8. **New tasks from the team could arrive already signed off, approved or checked** (the draft only limited updates). Now refused.
9. **AI routing relied on words alone.** See "Manual check for AI work" below.
10. **Repeated tasks from the script could be routed differently from the desk** (it ignored the notes). Same routing now.
11. **A crash between queueing an email and saving the log would send the reminder twice.** The outbox id is now fixed per reminder.
12. **The scheduler login was identified by email** in the draft rules. Email/password logins are not verified, so it is now a uid.

Also added: the **database switch** `paconfig/workflow {on: true}`. The desk follows it live, the script checks it before doing
anything, and the draft rules only apply the workflow limits while it is on. So switching off is instant and needs no deploy.

## Manual check for AI work (words are not a guarantee)

- **Capture asks a question.** "Is it about AI?" must be answered No, Not sure or Yes. Yes locks it to Josh. Not sure goes to Josh to check.
- **Clear words** (Claude, ChatGPT, OpenAI, AI tool…) lock it to Josh, even if someone answered No.
- **Maybe-words** (bot, automation, Zapier, API, transcription…) send it to Josh to check instead of the PA. Plain words like "agent",
  "model", "machine" or "tokens" don't count, so shipping agents and prepaid electricity stay with the PA.
- **Josh reviews every suggestion** before it becomes a task, and the owner is shown on each one.
- **Anyone can hand a task to Josh** ("This is for Josh…", with a reason). Only Josh can give work back to the PA.
- **"Routing to check"** (top of Overview) lists tasks that start with Josh because they might be AI, or that were handed to him. He
  keeps each one or gives it to the PA.
- The database enforces the same: the team can't aim a maybe-AI suggestion at the PA, can't take work from Josh, and can't confirm a route.

## What is still not verified or not solved

- The Firestore rules were **not** run by Google's rules engine (no emulator here). If the console refuses to publish the candidate,
  it will say which line; nothing changes until a publish succeeds.
- The Apps Script ran in Node with a fake Apps Script and fake Firestore, not in Google. Untested there: the trigger, the script lock,
  real REST responses, and loading `workflow.js` as a second script file.
- **Office logins see everything.** The live rules start with a catch-all for office logins (the two office emails, and anyone given the
  office role on the Team screen). Rules add up, so those logins can read and write the queue, the log and every task whatever the draft
  says. That is how Josh's PIN login works today. See decision D2.
- **The accounts login can read the outbox**, so it can read the desk's task emails today, and would read reminder emails. Decision D3.
- **Time zones.** `workflow.js` uses South Africa time (UTC+2) for every day and reminder. The desk's own due dates and repeats use the
  browser's clock. Tests show repeat dates agree in five time zones, but "today" and "overdue" on a laptop set to another time zone
  can differ by a day around midnight. Not changed (existing behaviour).
- **Clock skew with the switch off.** The desk's thumbs up takes the browser's time; a slow clock can make a sign-off look older than the
  Done. Fixed only while the workflow is on, so the desk stays exactly as it is with it off.
- The desk and the script can both make the same repeated task at the same moment; the ids are the same, so the second write fails or
  overwrites the identical task. Not tested against the real database.
- "Files attached" counts as proof of Done, even if the file is unrelated. Josh's check is the safeguard.
- Payments need approval only when marked as payments ("Includes a payment", or the Payment type on capture). An uploaded invoice
  doesn't set it by itself.
- Push notifications not built; WhatsApp not wired to reminders; no inbox reading (suggestions are captured by hand).
- Working hours fixed (08:00–18:00 weekdays); public holidays unknown.
- Josh's own tasks (AI items) still show on everyone's board, marked "For Josh", with no buttons for the PA. **Whether the PA should see
  them is an open decision (D1); nothing here changes who sees what.**

## Launch (Joshua does each step; nothing here has been done)

Files (in the project's private files, not in this repository): `firestore-rules-CANDIDATE-pa-workflow.txt` (the live rules with the
workflow blocks, the PA's login filled in) and `firestore-rules-ROLLBACK-current.txt` (the rules as saved in Dec 2026).

1. **Save what is published now.** Firebase console, Firestore, Rules: select all, copy, save it. If it differs from the ROLLBACK
   file, use your copy for rollback and tell me, because the candidate was built from the saved file.
2. **Publish the candidate rules.** Paste the CANDIDATE file, Publish. The switch document doesn't exist yet, so the workflow limits
   are off and the desk works as today. Check the desk once as yourself and once as Faaria (add, move, comment, Done, your thumbs up).
0. **Deploy the code first, with `PA_WORKFLOW = false`.** Nothing changes on the desk.
3. **Set `PA_WORKFLOW = true`** (a one-line change and deploy) once the rules are published. Still nothing new shows, because the switch document is missing.
4. **Switch on: this is a global exposure.** Create `paconfig/workflow` with field `on` (boolean) `true`. From that moment the workflow
   is on **for everyone on the desk at once** (Faaria, the helpers and you), with the workflow limits enforced by the rules. There is no
   per-person or Josh-only mode. If you want a true private trial first, that needs a separate test project or the emulator (below).
5. **Reminders are not part of this launch.** `PAReminders.gs` needs its own login (credentials), a trigger and the outbox rule, which
   are separate decisions. Without it, the Overview shows "the reminder script is not running" and no reminders are sent.

## Rollback (fastest first; no data is lost)

- **R1, seconds:** set `paconfig/workflow` `on` to `false` (or delete it). The desk drops the workflow without a reload and the rules
  stop applying the workflow limits. Tasks keep their new fields; the desk ignores them.
- **R2, minutes:** paste back the rules saved in step 1 and publish.
- **R3, a deploy:** `PA_WORKFLOW = false` in `landing/config.js`, or revert the code.

## Testing the rules with Google's engine (not done yet)

- The offline tests here use **my own mock** of the permission checks (`workflow.js` and `mock-firebase.js`), not Google's rules engine.
  They show what the page does when a write is refused. They do not prove the rules file parses or enforces the same thing.
  `tests/candidate.test.mjs` only checks that the candidate text is assembled correctly (blocks replaced once, braces balanced).
- **Rules Playground:** Firebase's docs (checked 2 Jan 2027) still describe a "Rules Playground" button inside the Firestore Rules
  editor, not under Develop & Test. If your console doesn't show it, rely on the emulator. As far as I know the Playground
  takes `get()` / `exists()` and existing documents from the live database (the docs don't say), so treat it as a quick check only.
- **Emulator in Cloud Shell (isolated option):** Cloud Shell has the Firebase CLI and emulators. Use it with a project id starting
  `demo-` (for example `firebase emulators:start --only firestore --project demo-pa-workflow`): a demo project has no real resources and
  the emulator never reaches the live database. Safeguards: don't run `firebase login` or `firebase use`, never pass the real project
  id, don't run `firebase deploy`, and upload only a candidate built from an invented copy of the rules and
  invented data. Needs a Google account that accepts the Google Cloud terms; Cloud Shell has a weekly usage quota. Opening Cloud Shell
  links it to your Google account, not to the desk's project, as long as you don't select that project.

## Decisions still open (none assumed here)

- **D1** Should Faaria see Josh's AI tasks on the board? Today everyone sees every task. Not changed.
- **D2** Office logins bypass the draft rules (catch-all). Accept, or narrow the catch-all (that affects the statement site too).
- **D3** The accounts login can read desk emails in the outbox. Accept, or narrow the outbox read rule before reminder emails start.
- **D4** Reminders: who creates the scheduler login and where the script runs (not part of the first launch).
- **D5** Which reminders Faaria gets by email, and quiet hours / public holidays.

Payments always stay with the PA, after discussion and Josh's approval. Nothing here pays, or marks anything paid, by itself.
