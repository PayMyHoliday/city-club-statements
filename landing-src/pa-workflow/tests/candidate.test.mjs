// The candidate rules build from a copy of the live rules and the draft blocks. This only checks the text is put
// together as intended; it does not run the rules (that needs Google's rules engine: the emulator or the console).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCandidate, DRAFT } from '../rules-test/build-candidate.mjs';
import { liveIdentifiers } from './load.mjs';

// A small invented stand-in with the same shape as the live rules around the parts that change (no real rules file here).
const LIVE = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function email() { return request.auth != null && request.auth.token.email != null ? request.auth.token.email.lower() : ''; }
    function office() { return email() in ['office@example.test']; }
    match /{document=**} {
      allow read, write: if office();
    }
    function paTeam() { return request.auth != null && request.auth.token.email_verified == true
      && email() in ['josh@example.test', 'pa@example.test', 'helper@example.test']; }
    function paBoss() { return paTeam() && email() == 'josh@example.test'; }
    match /patasks/{id} {
      allow read: if paTeam();
      allow update: if paTeam() && (paBoss() || request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status']));
      allow delete: if paBoss();
    }
    match /pafiles/{fid} {
      allow read: if paTeam();
      match /parts/{n} {
        allow read: if paTeam();
      }
    }
    // repeated tasks
    match /parepeat/{id} {
      allow read: if paTeam();
      allow write: if paBoss();
    }
    match /parecap/{month} {
      allow read: if paTeam();
    }
  }
}
`;
test('candidate = live rules with patasks and parepeat replaced and the new blocks added once', () => {
  const live = LIVE, c = buildCandidate(live, readFileSync(DRAFT, 'utf8'), { paEmail: 'pa@example.test' });
  let d = 0; for (const ch of c.replace(/\/\/[^\n]*/g, '').replace(/'[^'\n]*'/g, "''")) { d += ch === '{'; d -= ch === '}'; assert.ok(d >= 0); }
  assert.equal(d, 0, 'braces balance');
  for (const m of ['match /patasks/{id}', 'match /parepeat/{id}', 'match /paconfig/{id}', 'match /paintake/{id}', 'match /padelivery/{id}', 'function paSched()', 'function wfOn()'])
    assert.equal(c.split(m).length - 1, 1, m);
  assert.ok(c.includes("email() == 'pa@example.test'") && !c.includes("'PA_EMAIL'"));
  // everything else in the live rules is unchanged
  const strip = s => s.replace(/\n[ \t]*(\/\/[^\n]*\n[ \t]*)*match \/(patasks|parepeat)\/\{id\} \{[\s\S]*?\n    \}\n/g, '\n').split('\n').filter(l => l.trim() && !/paSched|wfOn|paconfig|paintake|padelivery/.test(l));
  for (const line of strip(live)) assert.ok(c.includes(line), 'kept: ' + line.trim().slice(0, 60));
  assert.throws(() => buildCandidate(c, readFileSync(DRAFT, 'utf8'), { paEmail: 'pa@example.test' }), /already contain/);
  for (const x of liveIdentifiers()) assert.ok(!live.includes(x) && !c.includes(x), 'no live identifier');
});
