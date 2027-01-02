// Loads landing/pa/workflow.js the way a browser does (a plain script that sets self.PAFlow), so the tests
// check the exact file the pages use. (landing/package.json says "type": "module", so require() can't be used.)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../../..');
export function loadFlow() {
  const self = {};
  const src = readFileSync(path.join(root, 'landing/pa/workflow.js'), 'utf8');
  vm.runInThisContext('(function (self) {' + src + '\n})', { filename: 'workflow.js' })(self);
  return self.PAFlow;
}

// The live settings' own identifiers (emails, Firebase project id and web key), read from landing/config.js so the
// tests can check new files don't contain them without writing them out again here.
export function liveIdentifiers() {
  const cfg = readFileSync(path.join(root, 'landing/config.js'), 'utf8');
  const emails = [...new Set(cfg.match(/[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || [])];
  const domains = [...new Set(emails.map(e => e.split('@')[1]))];
  const keys = cfg.match(/AIza[0-9A-Za-z_-]{20,}/g) || [];
  const project = (cfg.match(/projectId:\s*"([^"]+)"/) || [])[1];
  return [...emails, ...domains.map(d => '@' + d), ...keys, project].filter(Boolean);
}
