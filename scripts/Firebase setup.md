# Connect the statements site to Firebase

This takes about 10 minutes. Everything is free on Firebase's Spark plan.

## 1. Create the project
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. Click **Create a project**, name it `City Club Statements`, turn **Google Analytics off**, then **Create project**.

## 2. Turn on email logins
1. In the left menu open **Build > Authentication** and click **Get started**.
2. Under **Sign-in method** pick **Email/Password**, switch on the first toggle only, and **Save**.
3. Open the **Users** tab and click **Add user** twice:
   - your email and a password of your choice
   - your accounts lady's email and a password for her
   Keep the passwords to yourselves. Don't send them to Claude.

## 3. Create the database
1. Open **Build > Firestore Database** and click **Create database**.
2. Pick the **Standard** edition, and **africa-south1 (Johannesburg)** as the location if it's offered (otherwise `europe-west1`).
3. Choose **Start in production mode**, then **Create**.

## 4. Register the website
1. Click the gear next to **Project Overview**, then **Project settings**.
2. Under **Your apps** click the **</>** (Web) icon, give it the nickname `Statements site`, leave Hosting unticked, and click **Register app**.
3. Copy the `firebaseConfig = { ... }` block it shows.

## 5. Allow your Netlify address
1. Back in **Authentication**, open **Settings > Authorized domains** and click **Add domain**.
2. Add your Netlify address, for example `city-club-statements.netlify.app` (no https://).

## 6. Send Claude three things
- the `firebaseConfig` block from step 4 (it is not a secret; it only says which project to talk to)
- your login email
- the accounts lady's login email

Claude then sends back:
- a new Netlify zip with the settings filled in
- the security rules with both emails filled in

## 7. Paste the rules and deploy
1. In **Firestore Database > Rules**, replace everything with the rules Claude sends and click **Publish**.
2. Drag the new zip's folder onto your Netlify site's **Deploys** page.
3. Open the site and sign in with your email and password.
4. Upload September once more. Earlier uploads were kept only in the browser you used, so they don't carry over.

## What the rules do
- Your login can read and change everything.
- The accounts login can only read and change expenses. Firebase's server refuses to send it revenue, direct bookings or payouts, so this is real separation, not just hiding them on screen.
- Any other Firebase account gets "has not been given access" and sees nothing.

Forgot a password? The sign-in page has a **Forgot password?** link that emails a reset.
