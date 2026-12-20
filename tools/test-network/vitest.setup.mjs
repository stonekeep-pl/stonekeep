import { afterAll, afterEach } from 'vitest';
import { takeBlocked } from './local-only.mjs';

const check = () => {
  const hosts = takeBlocked();
  if (hosts.length > 0)
    throw new Error(`This test tried to reach another computer: ${hosts.join(', ')}`);
};
afterEach(check);
afterAll(check); // what the last hooks of a file did
