// Claude helper for the Executive PA board (landing/pa/).
// POST /.netlify/functions/pa-claude with the person's Firebase sign-in token (Authorization: Bearer ...)
//   { action: 'read', fileId, types: [...] }   -> reads an invoice photo or PDF and returns its details
//   { action: 'ask', taskId, question }         -> answers a question about a task and its files
// Who may use it: the function fetches the file or task from Firestore WITH the person's own token,
// so the database rules decide (owners and the PA only). Nobody else gets anything back.
// Needs the Netlify environment variable ANTHROPIC_API_KEY on the citycluboperations project.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

const PROJECT = 'club-club-statements';
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const MODEL = 'claude-opus-5-5';
const MAX_FILES = 6;
const MAX_B64 = 24 * 1024 * 1024; // keep a request well under Claude's 32 MB limit

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Firestore REST returns typed values ({ stringValue: 'x' }); turn them into plain values.
function plain(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  return null;
}
const fields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, plain(v)]));

async function fsGet(path, token) {
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401 || r.status === 403) throw new HttpError(403, 'You do not have access to this.');
  if (r.status === 404) throw new HttpError(404, 'That was not found. It may have been removed.');
  if (!r.ok) throw new HttpError(502, `The database did not answer (${r.status}). Try again.`);
  return r.json();
}
async function fileBlock(id, token) {
  const meta = fields((await fsGet(`pafiles/${encodeURIComponent(id)}`, token)).fields);
  let data = '', pageToken = '';
  const parts = [];
  do {
    const page = await fsGet(`pafiles/${encodeURIComponent(id)}/parts?pageSize=100${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`, token);
    (page.documents || []).forEach(d => parts.push([Number(d.name.split('/').pop()), fields(d.fields).d || '']));
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  data = parts.sort((a, b) => a[0] - b[0]).map(p => p[1]).join('');
  if (!data) throw new HttpError(422, `${meta.name || 'The file'} is empty.`);
  const type = String(meta.type || '');
  if (type === 'application/pdf') return { meta, size: data.length, block: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: meta.name || 'file.pdf' } };
  if (/^image\/(jpeg|png|gif|webp)$/.test(type)) return { meta, size: data.length, block: { type: 'image', source: { type: 'base64', media_type: type, data } } };
  throw new HttpError(422, `${meta.name || 'That file'} is not a photo or PDF Claude can read.`);
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
const SYSTEM = () => `You help the executive PA of a South African property and hotel business (City Club Hotels and related companies) handle admin: invoices, municipal rates, traffic fines, leases, insurance and meetings. Today is ${today()} (South Africa). Amounts are in South African Rand unless the document says otherwise. Read documents carefully and never invent a value: if something is missing or unclear, leave it empty and say what to check. Be brief and practical.`;

const Invoice = z.object({
  is_payable: z.boolean().describe('true if this document asks for a payment'),
  document_kind: z.string().describe('e.g. invoice, municipal account, traffic fine, quote, statement, receipt, lease, letter'),
  suggested_title: z.string().describe('short task title, e.g. "Pay City of Cape Town rates for Unit 819"'),
  suggested_type: z.string().describe('one of the task types given'),
  pay_to: z.string().describe('who must be paid, empty if not stated'),
  amount_due: z.number().nullable().describe('total amount now due, as a number, null if not stated'),
  currency: z.string(),
  due_date: z.string().describe('YYYY-MM-DD, empty if not stated'),
  invoice_number: z.string(),
  payment_reference: z.string().describe('the reference to use when paying (account, notice or invoice number), empty if not stated'),
  property_or_unit: z.string().describe('property, unit or address the document is about, empty if not stated'),
  bank_details: z.string().describe('bank, account number and branch code if printed, else empty'),
  summary: z.string().describe('one or two sentences on what this is and what needs doing'),
  checks: z.array(z.string()).describe('things the PA should double-check: unclear amounts, overdue, penalties, missing details, anything odd'),
});

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Claude is not switched on yet: the ANTHROPIC_API_KEY setting is missing in Netlify.');
  return new Anthropic();
}
function refused(res) {
  if (res.stop_reason === 'refusal') throw new HttpError(422, 'Claude could not help with this one. Please check it by hand.');
}

async function readFile(body, token) {
  const fileId = String(body.fileId || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(fileId)) throw new HttpError(400, 'Which file?');
  const types = (Array.isArray(body.types) ? body.types : []).map(String).filter(Boolean).slice(0, 30);
  const f = await fileBlock(fileId, token);
  const res = await client().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM(),
    output_config: { format: betaZodOutputFormat(Invoice) },
    messages: [{ role: 'user', content: [f.block, { type: 'text', text: `Read this document (${f.meta.name || 'file'}) and pull out the details needed to pay or handle it. Task types to choose from: ${types.join(', ') || 'Other'}.` }] }],
  });
  refused(res);
  if (!res.parsed_output) throw new HttpError(502, 'Claude did not return the details. Try again.');
  return { file: f.meta.name || '', details: res.parsed_output };
}

async function ask(body, token) {
  const taskId = String(body.taskId || '');
  const question = String(body.question || '').trim().slice(0, 2000);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(taskId)) throw new HttpError(400, 'Which task?');
  if (!question) throw new HttpError(400, 'Type a question.');
  const task = fields((await fsGet(`patasks/${encodeURIComponent(taskId)}`, token)).fields);
  // the task's files: run a query with the person's token so the rules still apply
  const q = await fetch(`${FS}:runQuery`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'pafiles' }], where: { fieldFilter: { field: { fieldPath: 'taskId' }, op: 'EQUAL', value: { stringValue: taskId } } }, limit: MAX_FILES } }),
  });
  if (!q.ok) throw new HttpError(q.status === 403 ? 403 : 502, 'Could not load the task files.');
  const ids = (await q.json()).filter(r => r.document).map(r => r.document.name.split('/').pop());
  const blocks = []; let total = 0; const skipped = [];
  for (const id of ids) {
    try { const f = await fileBlock(id, token); if (total + f.size > MAX_B64) { skipped.push(f.meta.name); continue; } total += f.size; blocks.push(f.block); }
    catch (x) { if (x.status === 403) throw x; }
  }
  const t = {
    title: task.title, type: task.cat, status: task.status, due: task.due, urgent: task.urgent, details: task.notes,
    amount: task.amount, paid_to: task.payee, property: task.place, paid_on: task.paidOn, reference: task.payRef,
    updates: (task.updates || []).filter(u => u && u.text && !u.kind).slice(-20).map(u => `${u.at} ${u.name}: ${u.text}`),
  };
  const res = await client().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM() + ' Answer the question about this task in plain language, in a few short sentences or a short list. If the documents do not answer it, say so.',
    messages: [{ role: 'user', content: [...blocks, { type: 'text', text: `The task (JSON):\n${JSON.stringify(t, null, 2)}\n${skipped.length ? `\n(Not attached because they are too big: ${skipped.join(', ')})\n` : ''}\nQuestion: ${question}` }] }],
  });
  refused(res);
  const answer = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  return { answer: answer || 'Claude had no answer. Try asking another way.', files: blocks.length };
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length > 4096) return json(401, { error: 'Please sign in again.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  try {
    if (body.action === 'read') return json(200, await readFile(body, token));
    if (body.action === 'ask') return json(200, await ask(body, token));
    return json(400, { error: 'Unknown action.' });
  } catch (x) {
    if (x instanceof HttpError) return json(x.status, { error: x.message });
    if (x instanceof Anthropic.AuthenticationError) return json(503, { error: 'The Claude API key in Netlify is not valid.' });
    if (x instanceof Anthropic.RateLimitError) return json(429, { error: 'Claude is busy. Wait a minute and try again.' });
    if (x instanceof Anthropic.BadRequestError) return json(422, { error: 'Claude could not read that file: ' + x.message });
    if (x instanceof Anthropic.APIError) return json(502, { error: `Claude had a problem (${x.status}). Try again.` });
    console.error(x);
    return json(500, { error: 'Something went wrong. Try again.' });
  }
};
