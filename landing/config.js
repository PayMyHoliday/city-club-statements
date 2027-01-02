// cityclubops.co.za landing page settings.
// 1) Firebase: the same Firebase project as the owner statements site (Google sign-in).
//    These values are not secret: they only say which Firebase project to talk to.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBJFtalanOP2bxe4RPz9lGrAFKujINzOEE",
  authDomain: "club-club-statements.firebaseapp.com",
  projectId: "club-club-statements",
  storageBucket: "club-club-statements.firebasestorage.app",
  messagingSenderId: "829044314860",
  appId: "1:829044314860:web:c885247f2e96e98d200bc9"
};
// The master owner: sees every tile and is the only one with the Team page (Joshua, 2026-12-04).
// Everyone else, John included, sees only what is ticked for them on the Team page.
window.OWNER_EMAILS = ['josh@thehappyhomeza.com'];
// Everyone else gets in only if an owner added them on the Team page (with Google or a team code),
// and only sees the tiles ticked for them there. No passwords or codes are kept on this site.
// People with an old statements-site PIN (tried in this order when someone types a 4 to 8 digit PIN):
window.PIN_EMAILS = ['josh@thehappyhomeza.com', 'john@thehappyhomeza.com', 'layla@thehappyhomeza.com'];
// Tiles for a person who has no Team access entry yet (by tile id). The Team page overrides this.
// Word of the day card on the home page (and the word/ page link) is shown only to these people.
window.WORD_EMAILS = ['josh@thehappyhomeza.com'];
window.DEFAULT_ACCESS = {
  'layla@thehappyhomeza.com': ['statements'], 'faaria@boasouthafrica.com': [],
  // John was an owner until 2026-12-04: he keeps every tile until Joshua unticks some on the Team page
  'john@thehappyhomeza.com': ['live', 'ops', 'maint', 'statements', 'hotel', 'builder', 'km', 'boa'],
  'jacques@thehappyhomeza.com': []
};

// 2) The business tiles. To change where a tile goes, edit its url; it goes live when merged to main.
//    id: a short name used on the Team page; don't change it once people have access.
//    Leave url empty ('') and the tile shows "Link coming soon".
//    The round picture is the site's own favicon (found automatically from its url).
//    To use a different picture, add icon: 'https://.../logo.png' to that tile.
//    links: [{ label, url }, ...] = show buttons on the tile instead of one link (e.g. website + admin).
//    A url like 'pa/' is a page on this site (Josh's Desk, the PA task board, lives in landing/pa/).
//    back: true = this app shows a "City Club Ops" back button (Netlify snippet), but only in
//    browsers that opened it from these tiles (the tile adds ?from=cco to the link).
window.CITY_CLUB_APPS = [
  { id: 'live', name: 'City Club Live',  tag: 'Live',  blurb: 'Live bookings and today at the hotel',         url: 'https://cityclublive.netlify.app', back: true, icon: 'icons/live.png', accent: '#FF6B6B' },
  { id: 'ops', name: 'City Club Ops',   tag: 'Ops',   blurb: 'Operations, cleaning and maintenance',          url: 'https://cityclubhotelops.netlify.app', back: true, accent: '#3DD6C6' },
  { id: 'maint', name: 'City Club Maintenance', tag: 'Fix', blurb: 'Maintenance jobs and staff tasks',       url: 'https://cityclubmaintenance.netlify.app', back: true, icon: 'https://cityclubmaintenance.netlify.app/apple-touch-icon.png', accent: '#4C8DFF' },
  { id: 'statements', name: 'Owner Statements', tag: 'OS', blurb: 'Hotel owner statements and monthly payouts',          url: 'https://cityclubpayouts.netlify.app', back: true, icon: 'icons/hotel.png', accent: '#DF81FF' },
  { id: 'hotel', name: 'City Club Hotel', tag: 'Hotel', blurb: 'Hotel website (cityclubhotels.co.za)',      url: 'https://cityclubhotels.co.za', accent: '#7C5CFF' },
  { id: 'builder', name: 'City Club Hotel Builder', tag: 'HB', blurb: 'Hotel builder', url: 'https://cityclubhotelbuilder.netlify.app', back: true, accent: '#2BB673' },
  { id: 'pa', name: "Josh's Desk", tag: 'JD', blurb: 'Tasks, invoices and payments, taken care of.', url: 'pa/', icon: 'icons/pa.png', accent: '#A63FD6' },
  { id: 'km', name: 'KM Furniture',    tag: 'KM',    blurb: 'City Club Interiors shop and back office',      url: 'https://cityclubinteriors.co.za', accent: '#F5B544',
    links: [{ label: 'Admin login', url: 'https://cityclubinteriors.co.za/admin' }, { label: 'Website', url: 'https://cityclubinteriors.co.za' }] },
  { id: 'boa', name: 'BOA Beauty Bar', tag: 'BOA', blurb: 'Partner salons: bookings and staff app',          url: 'https://www.boabeautybar.com', accent: '#E58FA8',
    links: [{ label: 'Staff app', url: 'https://staff.boasouthafrica.com' }, { label: 'Website', url: 'https://www.boabeautybar.com' }] }
];

// Josh's Desk (PA board, pa/): ONLY these people can open it (Joshua, 2026-12-03). They sign in with Google using
// this exact email. Anyone else, owners included, does not see the tile. Must match paTeam() in the Firestore rules.
window.PA_EMAILS = ['josh@thehappyhomeza.com', 'josh@boasouthafrica.com', 'faaria@boasouthafrica.com', 'jacques@boasouthafrica.com', 'theresa@boasouthafrica.com'];
// Of those, who runs the board (can edit or delete any task). Must match paBoss() in the Firestore rules.
window.PA_OWNER_EMAILS = ['josh@thehappyhomeza.com', 'josh@boasouthafrica.com'];
// (josh@thehappyhomeza.com is an owner, so the rules already let him in through the office catch-all, PIN login included.)
// Who gets an email (and a WhatsApp, once it is set up in Netlify) when someone else adds a task.
// The email goes out through the statements mailer (accounts@, every 5 minutes). Leave email '' to switch off.
// The address must match the outbox rule in the Firestore rules.
// from: the emails come from this address (sent by the copy of the mailer script in that Google account).
// Emails on again (Joshua, 2026-12-05): new tasks and tasks Josh sends back email Faaria. Set email to '' to switch them off.
// boss: gets an email (from the accounts@ mailer, "Josh's Desk") whenever someone else marks a task Done. Must match the outbox rule.
window.PA_NOTIFY = { name: 'Faaria', pa: 'faaria@boasouthafrica.com', email: 'faaria@boasouthafrica.com', boss: 'josh@thehappyhomeza.com', from: 'josh@boasouthafrica.com', fromName: 'Josh du Preez' };
// The task types in the Type list.
window.PA_CATEGORIES = ['Lease', 'Traffic fine', 'Property rates', 'Meeting', 'Payment', 'Municipal', 'Insurance', 'For Josh', 'Other'];
// Claude on the PA board: reads invoice photos and PDFs and answers questions about a task.
// Needs ANTHROPIC_API_KEY set in Netlify (project citycluboperations). Set to false to hide it.
window.PA_CLAUDE = true;
// PA workflow (review queue, acknowledge / snooze / blocked / done with evidence, Josh's check, overview).
// ON in code (rules published 2 Jan 2027). It shows only while the database switch paconfig/workflow has on: true.
// With it off the desk works exactly as before. Logic: pa/workflow.js. Reminders: scripts/PAReminders.gs (dry run).
window.PA_WORKFLOW = true;
