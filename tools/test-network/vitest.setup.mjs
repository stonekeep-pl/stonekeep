import { setImmediate as soon } from 'node:timers';
import { afterAll, afterEach, beforeEach } from 'vitest';
import { takeBlocked } from './local-only.mjs';

// A hook of git and `git bisect run` name their repository here, and then the git of a test, started in its own
// temporary folder, writes into that real one.
for (const name of [
  'DIR',
  'WORK_TREE',
  'INDEX_FILE',
  'OBJECT_DIRECTORY',
  'COMMON_DIR',
  'PREFIX',
  'NAMESPACE',
])
  Reflect.deleteProperty(process.env, `GIT_${name}`);

const check = () => {
  const hosts = takeBlocked();
  if (hosts.length > 0)
    throw new Error(`This test tried to reach another computer: ${hosts.join(', ')}`);
};
// Tests that start git or the program wait for it synchronously. A file of them that takes more than a minute never
// lets the runner hear an answer of its own, and it ends with "Timeout calling onTaskUpdate" although all passed.
beforeEach(() => new Promise((done) => soon(done)));
afterEach(check);
afterAll(check); // what the last hooks of a file did
