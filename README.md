# City Club Hotels owner statements

The owner statement site: monthly owner statements and invoices, with live revenue from Beds24.

## How it is built

`python3 build.py` puts these together:

- `src/` holds the screens, the statement maths and the styles.
- `register.json` is the owner register.
- `logo.json` is the logo.

The result goes into `dist/`:

- `dist/netlify/` is the live site. It uses Firebase and `netlify-extra/config.js`.
- `dist/artifact.html` is the claude.ai copy.

Netlify runs the build itself on every push to `main` (see `netlify.toml`).

## Scripts that run outside the site

These run in Google Apps Script, signed in as accounts@:

- `scripts/Mailer.gs` emails signed-off statements to owners.
- `scripts/Beds24.gs` reads bookings from Beds24 every 30 minutes and saves them for the site.

The Beds24 key lives only in the Apps Script's properties, never in this repository.

## Database rules

`firestore.rules.template` holds the Firestore rules. Fill in the office and accounts emails, then publish them in the Firebase console. The rules also read each person's switches from `team/{email}` (the office's Team screen).

## Landing page (cityclubops.co.za)
`landing/` is the cityclubops.co.za front door (Google or PIN sign-in, then a tile per business).
It is plain static files deployed by the Netlify project "citycluboperations" with Base directory `landing`.
Edit tiles and owner emails in `landing/config.js`.
Owners see every tile and a **Team** page. There they add team members, either with their Google email or with a personal team code (like `ABCD-1234-5678`), and tick which tiles each person sees.
Each code is its own Firebase login (`abcd@team.cityclubops.co.za`, password `cco-<code>`), so the code itself is never stored. The tile list for each person is kept in Firestore `access/{email}`, and the `access` block in `firestore.rules.template` lets each person read only their own entry. `landing-src/` holds the page source (`index.src.html`, `%MARK%` = mark.png as a data URI) and the favicon generator.

### Executive PA board (`landing/pa/`)
The **Josh's Desk** tile (was Executive PA) opens a task board at cityclubops.co.za/pa/. Owners add admin tasks (leases, traffic fines, rates, meetings…); the PA moves them through To do, In progress, Waiting on someone and Done, and posts updates. Tasks live in Firestore `patasks/{id}`.
Only the people in `PA_EMAILS` (`landing/config.js`) can open the board, signed in with Google (josh@thehappyhomeza.com, plus josh@, faaria@, jacques@ and theresa@boasouthafrica.com); `PA_OWNER_EMAILS` (both Josh emails) runs it and can edit or delete any task. Nobody else sees the tile, owners included. The same list is in `paTeam()` / `paBoss()` in `firestore.rules.template`, so change both together and republish the rules. The **Upload invoice or payment** button on the Board and Payments pages adds one task per photo or PDF and Claude fills it in. Task types are `PA_CATEGORIES` in `landing/config.js`.
Tasks can carry an amount, who it is paid to, the property or unit, the date paid and a reference. The **Payments** view totals what was paid month by month (by type, payee or property, with a CSV download) and lists what is still to pay. The **Monthly recap** view counts the month's work (finished, time to finish, on time, payments, updates) and holds a written summary in `parecap/{YYYY-MM}`.
Invoice photos and PDFs are stored in Firestore itself, not Firebase Storage: `pafiles/{id}` holds the name and a small preview, and `pafiles/{id}/parts/{n}` holds the file in pieces under 1 MB. Photos are shrunk to 2000 px; the limit is 10 MB a file.
**Claude on the PA board:** `landing/netlify/functions/pa-claude.mjs` (Netlify function, `@anthropic-ai/sdk`) reads an invoice photo or PDF and returns the amount, payee, due date, reference and things to check, and answers questions about a task and its files. When a task is added with an invoice attached, the details are read and filled in by themselves. The function fetches the file or task from Firestore with the caller's own sign-in token, so the database rules decide who may use it. It needs the Netlify environment variable `ANTHROPIC_API_KEY` on the citycluboperations project; `PA_CLAUDE = false` in `landing/config.js` hides it.

### Josh's Desk alerts to Faaria
When anyone other than Faaria adds a task (or uploads an invoice), the page queues an email to `PA_NOTIFY.email` in the mailer's `outbox` (kind `pa`, no PDF, `sendAs` josh@boasouthafrica.com; a second copy of `scripts/Mailer.gs` installed in that Google account sends it from there within 5 minutes) and calls `landing/netlify/functions/pa-notify.mjs`, which sends a WhatsApp template message through the WhatsApp Business Cloud API once `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `PA_WHATSAPP_TO` are set in Netlify (template `new_task`, three body blanks: who, task, due/urgent/amount).

## Bank payouts (Netbank bulk payment CSV)
The **Bank payouts** tab (office only) lists the month's Management and Fixed management payouts, one row per statement (one per co-owner on split statements), under the account they are paid from. Tick or untick rows, move an owner to the other account, and download one Netbank bulk payment CSV per account (same header and columns as Netbank's own file). After downloading, the rows can be marked paid on Final.
Owners' bank details are stored only in Firestore `config/payees` (office-only by the catch-all rule), never in this repository. **Import bank details from a Netbank CSV** fills them in from a previous payment file by matching each line to its units.
The **New and changed beneficiaries** dropdown on Bank payouts lists anyone added or whose account, branch or name changed since they were last loaded on Netbank, adds one-off beneficiaries not linked to a unit, and downloads Netbank's beneficiary upload CSV per paying account (then **Mark as loaded**).
An accounts login with the **Bank details** switch (Team screen, off until ticked) gets a Bank details tab to add and edit these; the `config/payees` rule in `firestore.rules.template` allows it only when that switch is on.
