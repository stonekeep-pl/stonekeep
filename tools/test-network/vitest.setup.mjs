import { afterAll, afterEach } from 'vitest';
import { blocked } from './local-only.mjs';

const check = () => {
  const hosts = blocked.splice(0);
  if (hosts.length > 0)
    throw new Error(`This test tried to reach another computer: ${[...new Set(hosts)].join(', ')}`);
};
afterEach(check);
afterAll(check); // what the last hooks of a file did
