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
