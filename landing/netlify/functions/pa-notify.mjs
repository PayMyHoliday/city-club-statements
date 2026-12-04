// WhatsApp alert for Josh's Desk (landing/pa/): when someone adds a task, the page calls
//   POST /.netlify/functions/pa-notify  { taskId }   with the person's Firebase sign-in token.
// The function reads that task from Firestore WITH the person's own token (so the database rules decide
// who may use it), checks they added it in the last 15 minutes, and sends Faaria a WhatsApp template
// message through the WhatsApp Business Cloud API (Meta).
//
// Netlify environment variables (project citycluboperations). Until the first three are set it does nothing:
//   WHATSAPP_TOKEN            permanent access token of the Meta system user
//   WHATSAPP_PHONE_NUMBER_ID  the "Phone number ID" of the business number that sends
//   PA_WHATSAPP_TO            Faaria's WhatsApp number with country code, digits only (e.g. 27821234567)
//   WHATSAPP_TEMPLATE         approved template name (default: new_task)
//   WHATSAPP_TEMPLATE_LANG    its language code (default: en)
//   WHATSAPP_API_VERSION      Graph API version (default: v23.0)
// The template body has three blanks: {{1}} who added it, {{2}} the task, {{3}} due date / urgent / amount.

const PROJECT = 'club-club-statements';
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const FRESH_MS = 15 * 60 * 1000;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
function plain(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  return null;
}
// The token was accepted by Firestore below, so its email claim can be trusted.
function emailOf(token) {
  try { return String(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).email || '').toLowerCase(); } catch { return ''; }
}
const money = n => 'R ' + Number(n).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { WHATSAPP_TOKEN: waToken, WHATSAPP_PHONE_NUMBER_ID: phoneId, PA_WHATSAPP_TO: to } = process.env;
  if (!waToken || !phoneId || !to) return json(200, { whatsapp: 'off' });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length > 4096) return json(401, { error: 'Please sign in again.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const id = String(body.taskId || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return json(400, { error: 'Bad task.' });

  const r = await fetch(`${FS}/patasks/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401 || r.status === 403) return json(403, { error: 'You do not have access to this.' });
  if (!r.ok) return json(404, { error: 'Task not found.' });
  const f = Object.fromEntries(Object.entries((await r.json()).fields || {}).map(([k, v]) => [k, plain(v)]));
  const me = emailOf(token);
  if (!me || String(f.createdBy || '').toLowerCase() !== me) return json(403, { error: 'Only the person who added the task can send its alert.' });
  if (!(Date.now() - new Date(f.createdAt).getTime() < FRESH_MS)) return json(409, { error: 'That task is not new any more.' });

  const extra = [f.due ? 'Due ' + f.due : '', f.urgent ? 'URGENT' : '', Number(f.amount) > 0 ? money(f.amount) + ' to pay' : '', f.cat || ''].filter(Boolean).join(' · ') || 'No due date';
  const params = [clip(f.createdName || 'Josh', 40), clip(f.title, 200), clip(extra, 120)].map(text => ({ type: 'text', text }));
  const ver = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const wa = await fetch(`https://graph.facebook.com/${ver}/${encodeURIComponent(phoneId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${waToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: String(to).replace(/\D/g, ''), type: 'template',
      template: { name: process.env.WHATSAPP_TEMPLATE || 'new_task', language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: params }] }
    })
  });
  if (!wa.ok) {
    let msg = ''; try { const j = await wa.json(); msg = (j.error && (j.error.error_user_msg || j.error.message)) || ''; } catch { /* not json */ }
    console.error('WhatsApp', wa.status, msg);
    return json(502, { error: 'WhatsApp did not accept the message' + (msg ? ': ' + msg : '.') });
  }
  return json(200, { whatsapp: 'sent' });
};
