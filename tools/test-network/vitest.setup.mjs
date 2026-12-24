import { afterAll, afterEach, beforeEach } from 'vitest';
import { takeBlocked } from './local-only.mjs';

const check = () => {
  const hosts = takeBlocked();
  if (hosts.length > 0)
    throw new Error(`This test tried to reach another computer: ${hosts.join(', ')}`);
};
// Tests that start git or the program wait for it synchronously. A file of them that takes more than a minute never
// lets the runner hear an answer of its own, and it ends with "Timeout calling onTaskUpdate" although all passed.
const soon = setImmediate; // the real one, also when a file has a clock of its own
beforeEach(() => new Promise((done) => soon(done)));
afterEach(check);
afterAll(check); // what the last hooks of a file did
