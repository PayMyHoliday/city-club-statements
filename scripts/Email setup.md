# Email statements to owners from accounts@thehappyhomeza.com

You can email the statements on the Final tab now, at a time you pick, or automatically when you sign them off. The emails come from accounts@thehappyhomeza.com and show up in that mailbox's Sent folder.

How it works: when you send or schedule, the site makes the PDF and puts the email in an outbox in your Firebase database. A small Google script, running in the accounts@ Google account, checks that outbox every 5 minutes and sends whatever is due. The site doesn't need to be open at the send time.

This takes about 15 minutes, once.

## 1. Give the mailer a Firebase login
1. Open https://console.firebase.google.com, then **club-club-statements > Authentication > Users > Add user**.
2. Email: `accounts@thehappyhomeza.com`. Password: make up a long one (20+ characters) and keep it for step 4. You never type it into the site, and don't send it to Claude.

## 2. Publish the new rules
In **Firestore Database > Rules**, replace everything with the contents of `firestore.rules` (one folder up) and click **Publish**. The new part lets the mailer read the outbox and mark emails as sent. It can't read statements or change who an email goes to.

## 3. Deploy the site
Drag the folder from the new **City Club Statements - Netlify.zip** onto your Netlify site's **Deploys** page.

## 4. Set up the Google script
1. Sign in to Google as **accounts@thehappyhomeza.com**. A private window helps if you're signed in as yourself.
2. Go to https://script.google.com and click **New project**. Name it `City Club statement mailer`.
3. Delete what's in `Code.gs`, paste in everything from **Mailer.gs** (this folder), and click **Save**.
4. Click the gear (**Project Settings**). Under **Script properties**, click **Add script property**.
   Name: `MAILER_PASSWORD`. Value: the password from step 1. Then click **Save script properties**.
5. Go back to the editor (the `< >` icon). In the function list at the top, pick **setup**, then click **Run**.
6. Google asks for permission. Click **Review permissions**, choose accounts@, then **Advanced > Go to City Club statement mailer** and **Allow**. You'll see this warning because the script is your own, not a published app. It asks to send email as you and to connect to an external service (Firebase).
7. The log should end with **Mailer is running**. From now on it checks every 5 minutes.

## 5. Add owner emails and test
1. In **Manage owners**, open an owner and fill in **Email**. Separate several addresses with commas. Co-owners (for example Jay 50%; Josh 50%) each get their own email box after you save the shares.
2. On **Final**, click **Email settings > Send me a test**. Within about 5 minutes you should get the first statement, with **[TEST]** in the subject, at your login email.
3. At the top of **Final**, the **Email statements to owners** box has **Send now**, a date-and-time picker and **Schedule**. It sends to everyone not emailed yet, or only to the rows you tick.

## Good to know
- **Automatic sending** is off until you switch it on in **Email settings**. You can choose to send straight away when you sign off, or at a date and time you pick. A statement that was already emailed is never sent again automatically.
- **Reopening** a statement cancels any email still waiting for it. You can also click **Cancel** next to a scheduled email.
- **Status** shows in the Email column: Scheduled, Emailed (with the time), or Not sent. Hover over Not sent to see why. Click **Refresh sent status** to update it.
- **Timing**: emails go out within 5 minutes after their time.
- **Daily limit**: Google Workspace sends up to 1,500 emails a day (a free Gmail account allows 100).
- **If accounts@ is a shared alias or group** and not its own Google login: do step 4 signed in as josh@ instead. Then in that Gmail, add accounts@ under **Settings > Accounts > Send mail as**. The script sends "from" accounts@ automatically.
- **Pausing**: in script.google.com, open **Triggers** (the clock icon) and delete the trigger. Run **setup** again to resume.
