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
// Only these Google accounts can open the landing page. Anyone else is signed straight out.
// Add or remove an address here; it goes live when merged to main. (No passwords are kept anywhere on this site.)
window.ALLOWED_EMAILS = ['josh@thehappyhomeza.com', 'john@thehappyhomeza.com', 'layla@thehappyhomeza.com'];

// 2) The business tiles. To change where a tile goes, edit its url; it goes live when merged to main.
//    Leave url empty ('') and the tile shows "Link coming soon".
//    The round picture is the site's own favicon (found automatically from its url).
//    To use a different picture, add icon: 'https://.../logo.png' to that tile.
//    back: true = this app shows a "City Club Ops" back button (Netlify snippet), but only in
//    browsers that opened it from these tiles (the tile adds ?from=cco to the link).
window.CITY_CLUB_APPS = [
  { name: 'City Club Live',  tag: 'Live',  blurb: 'Live bookings and today at the hotel',         url: 'https://cityclublive.netlify.app', back: true, icon: 'icons/live.png', accent: '#FF6B6B' },
  { name: 'City Club Ops',   tag: 'Ops',   blurb: 'Operations, cleaning and maintenance',          url: 'https://cityclubhotelops.netlify.app', back: true, accent: '#3DD6C6' },
  { name: 'City Club Maintenance', tag: 'Fix', blurb: 'Maintenance jobs and staff tasks',       url: 'https://cityclubmaintenance.netlify.app', back: true, icon: 'https://cityclubmaintenance.netlify.app/apple-touch-icon.png', accent: '#4C8DFF' },
  { name: 'Owner Statements', tag: 'OS', blurb: 'Hotel owner statements and monthly payouts',          url: 'https://cityclubpayouts.netlify.app', back: true, icon: 'icons/hotel.png', accent: '#DF81FF' },
  { name: 'City Club Hotel', tag: 'Hotel', blurb: 'Hotel website (cityclubhotels.co.za)',      url: 'https://cityclubhotels.co.za', accent: '#7C5CFF' },
  { name: 'KM Furniture',    tag: 'KM',    blurb: 'Furniture back office',                         url: 'https://cityclubinteriors.co.za/admin', accent: '#F5B544' }
];
