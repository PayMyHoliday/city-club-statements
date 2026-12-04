// One-time copy of lease PDFs from BOA reports into Josh's Desk (landing/pa/, Leases tab, "Copy from BOA reports").
// BOA reports kept its PDFs in its own Firebase Storage (bucket boareports), which does not let pages on other sites
// read them, so the desk page asks this function to fetch each one:
//   POST /.netlify/functions/pa-fetchpdf  { url }   Authorization: Bearer <desk Firebase ID token>
// Only the desk owners may call it, and only for files in the BOA reports bucket. The file comes back as it is.
const API_KEY = 'AIzaSyBJFtalanOP2bxe4RPz9lGrAFKujINzOEE'; // desk Firebase web key (not secret: says which project)
const OWNERS = ['josh@boasouthafrica.com', 'josh@thehappyhomeza.com']; // must match PA_OWNER_EMAILS in landing/config.js
const BOA_FILES = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/boareports\.(firebasestorage\.app|appspot\.com)\/o\/[^?#]+\?alt=media(&token=[A-Za-z0-9-]+)?$/;
const MAX = 15 * 1024 * 1024;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function callerEmail(token) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: token }),
  });
  if (!r.ok) return '';
  const j = await r.json();
  return String((j.users && j.users[0] && j.users[0].email) || '').toLowerCase();
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length > 4096) return json(401, { error: 'Sign in first.' });
  if (!OWNERS.includes(await callerEmail(token))) return json(403, { error: 'Not allowed.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const url = String(body.url || '');
  if (!BOA_FILES.test(url)) return json(400, { error: 'Not a BOA reports file.' });
  const r = await fetch(url, { redirect: 'error' });
  if (!r.ok) return json(502, { error: `BOA reports answered ${r.status}.` });
  const buf = await r.arrayBuffer();
  if (buf.byteLength > MAX) return json(413, { error: 'File too big.' });
  return new Response(buf, { status: 200, headers: { 'content-type': r.headers.get('content-type') || 'application/pdf', 'cache-control': 'no-store' } });
};
