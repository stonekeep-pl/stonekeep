import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packageUrl } from './registry-url.mjs';

test('a plain name is left as it is', () => {
  assert.equal(
    packageUrl('https://registry.npmjs.org', 'left-pad'),
    'https://registry.npmjs.org/left-pad',
  );
});

test('the slash of a scoped name is written as %2f', () => {
  assert.equal(
    packageUrl('https://registry.npmjs.org', '@stonekeep/core'),
    'https://registry.npmjs.org/@stonekeep%2fcore',
  );
});

test('every slash is written, not only the first', () => {
  assert.equal(packageUrl('http://x', 'a/b/c'), 'http://x/a%2fb%2fc');
});
