import { afterEach } from 'vitest';
import { blocked } from './local-only.mjs';

afterEach(() => {
  const hosts = blocked.splice(0);
  if (hosts.length > 0)
    throw new Error(`This test tried to reach another computer: ${[...new Set(hosts)].join(', ')}`);
});
