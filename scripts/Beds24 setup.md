# Beds24 live revenue: setup (about 10 minutes, once)

Once this is done, the statement site reads revenue from Beds24 by itself. You only upload the expenses sheet.

The Beds24 key goes into the Google Apps Script that already sends owner emails (the mailer), not into the website. So nobody visiting the site can see it.

## 1. Make a Beds24 invite code

1. In Beds24, go to **Settings > Marketplace > API**. The direct link is https://beds24.com/control3.php?pagetype=apiv2
2. Click **Generate invite code**.
3. Tick these scopes:
   - **read:bookings**
   - **read:bookings-financial**
   - **read:bookings-personal** (guest names, used only to spot a guest extending their stay for the changeover count; names are never saved, only a short code)
   - **read:properties**
4. If your properties sit in linked accounts, also tick **Allow linked properties**.
5. Generate the code and copy it.

The code only works for 24 hours, so do steps 2 and 3 straight after.

## 2. Add it to the mailer script

1. Open the Apps Script project that holds **Mailer.gs**. That is the script running as accounts@.
2. Click **+** next to Files, choose **Script**, and name it `Beds24`.
3. Paste in everything from **Beds24.gs**. The same text is in Beds24.txt if .gs won't open.
4. Replace the setup part of **Mailer.gs** with the new copy in "Email mailer". There is a one-line change, so that re-running the mailer setup no longer stops the Beds24 timer.
5. Save.

## 3. Turn it on

1. Go to **Project Settings** (the gear icon) and find **Script properties**. Add one:
   - Property: `BEDS24_INVITE_CODE`
   - Value: the code from step 1
2. Go back to the editor. Choose **beds24Setup** in the function list and click **Run**.
3. If Google asks for permission, allow it.

The log should say **"Beds24 sync is running. Saved 2026-11 (… bookings)"**. The invite code is then swapped for a lasting key, and the code itself is deleted.

## 4. Update the database rules

In the Firebase console, go to **Firestore > Rules**. Paste in the new **firestore.rules** and click **Publish**.

The new part is the `beds24` block. It lets the script save bookings there, and only the office logins can read them.

## 5. Put the new site live

Deploy the new **City Club Statements - Netlify.zip**. If you have linked the site to GitHub, it deploys by itself instead.

## How it works day to day

- **When it runs.** The script reads Beds24 by itself once a day, from 6 AM South African time. **Refresh now** on the Upload tab gets fresh figures within about 5 minutes, whenever you want. Each read covers this month, and last month until the 15th.
- **How revenue is counted.** Booking.com bookings are booking revenue. Everything else is direct bookings: direct, website, cash, Airbnb and other channels. Each stay's price is spread evenly over its nights, so a stay across two months is split between them.
- **Which statements change.** Drafts follow Beds24 by themselves. Approved and signed-off statements never change, and neither does revenue you typed over.
- **Checking the split.** "Where the bookings came from" on the Upload tab shows every channel and how it was counted. If something is in the wrong bucket, tell Claude.
- **Testing by hand.** To see the raw data, run **beds24Test()** in the script. It saves nothing.

## Changeovers

Each new stay in a room counts as one changeover. A long stay gets another one every 3rd day, on day 3, 6, 9 and so on. A booking that runs straight on from the previous one in the same room, under the same guest name, counts as the same guest extending, so it adds no new changeover.

The count fills in the changeovers box on statements that have changeover fees ticked on. You or Layla can still type over it.

## If something goes wrong

- **"Beds24 refused the saved key".** The key expires after 30 days with no use. Make a new invite code, put it in `BEDS24_INVITE_CODE`, and run **beds24Setup()** again.
- **"usage limit reached".** Beds24 allows about 100 credits every 5 minutes. The script tries again by itself.
