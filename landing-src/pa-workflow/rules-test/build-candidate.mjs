// Builds a candidate rules file: a copy of the live rules with the draft PA workflow blocks put in.
// Writes a file only; publishes nothing. Usage (from the repository root):
//   node landing-src/pa-workflow/rules-test/build-candidate.mjs --base <live rules file> --out <file> --pa-email <the PA's desk login>
//        [--scheduler-uid <uid>]   (left as the placeholder SCHEDULER_UID if not given: then no login is the scheduler)
// --base is required: the rules as published today (keep that file out of this public repository).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const DRAFT = path.join(here, '..', 'firestore.workflow.rules');

function section(draft, name) {
  const m = draft.match(new RegExp(`// @@BEGIN ${name}\\n([\\s\\S]*?)\\n\\s*// @@END ${name}`));
  if (!m) throw new Error('draft has no section ' + name);
  return m[1].replace(/\s+$/, '');
}
// the `match /<col>/{id} { ... }` block (balanced braces) starting at the first line that opens it
function block(src, col) {
  const start = src.search(new RegExp(`\\n[ \\t]*(//[^\\n]*\\n[ \\t]*)*match /${col}/\\{id\\} \\{`));
  if (start < 0) throw new Error('live rules have no ' + col + ' block');
  const open = src.indexOf('{', src.indexOf(`match /${col}/`, start) + `match /${col}/{id}`.length);
  let depth = 0, i = open;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
  const lineStart = src.lastIndexOf('\n', src.indexOf(`match /${col}/`, start)) + 1;
  return { from: lineStart, to: i + 1 };
}
export function buildCandidate(base, draft, { paEmail, schedulerUid } = {}) {
  if (!paEmail || !/^[^@\s']+@[^@\s']+$/.test(paEmail)) throw new Error('--pa-email is needed (the PA\'s desk login)');
  if (/paSched\(\)|paintake|padelivery|paconfig/.test(base)) throw new Error('the base rules already contain the workflow: start from the rules as published today');
  let out = base;
  // 1) the two helper functions, right after paBoss()
  const boss = out.match(/\n([ \t]*)function paBoss\(\)[^\n]*\n/);
  if (!boss) throw new Error('live rules have no paBoss()');
  const at = boss.index + boss[0].length;
  out = out.slice(0, at) + section(draft, 'functions') + '\n' + out.slice(at);
  // 2) patasks replaced, with the new collections right after it
  const p = block(out, 'patasks');
  out = out.slice(0, p.from) + section(draft, 'patasks') + '\n' + section(draft, 'new') + '\n' + section(draft, 'new2') + out.slice(p.to);
  // 3) parepeat replaced
  const r = block(out, 'parepeat');
  out = out.slice(0, r.from) + section(draft, 'parepeat') + out.slice(r.to);
  out = out.replace(/'PA_EMAIL'/g, `'${paEmail.toLowerCase()}'`);
  if (schedulerUid) { if (!/^[A-Za-z0-9]{10,128}$/.test(schedulerUid)) throw new Error('a uid is letters and digits'); out = out.replace(/'SCHEDULER_UID'/g, `'${schedulerUid}'`); }
  if (/'PA_EMAIL'/.test(out)) throw new Error('placeholder left');
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
  const out = arg('--out'); if (!out) { console.error('Give --out <file>'); process.exit(1); }
  if (!arg('--base')) { console.error('Give --base <the rules as published today>'); process.exit(1); }
  const text = buildCandidate(readFileSync(arg('--base'), 'utf8'), readFileSync(DRAFT, 'utf8'), { paEmail: arg('--pa-email'), schedulerUid: arg('--scheduler-uid') });
  writeFileSync(out, text);
  console.log('Wrote', out, '(' + text.split('\n').length + ' lines). Nothing was published.');
}
