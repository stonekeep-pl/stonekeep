// The TypeScript of a component is read in its place; everything else is known to be unread.
import { describe, expect, it } from 'vitest';
import { partsOf, typeScriptIn } from '../src/changes/component.js';

const at = (text: string, word: string) => {
  const lines = text.slice(0, text.indexOf(word)).split('\n');
  return [lines.length, lines.at(-1)?.length];
};

describe('the script of a component', () => {
  it('keeps its line and column, also with CRLF and more than one script', () => {
    const vue =
      '<template>\r\n  <p>{{ user.email }}</p>\r\n</template>\r\n<script lang="ts">\r\nexport const a = 1;\r\n</script>\r\n<script setup lang="ts">const b = 2;\r\n  send(user);\r\n</script>\r\n';
    const code = typeScriptIn('a.vue', vue) ?? '';
    expect(code).toHaveLength(vue.length);
    for (const word of ['export const a', 'const b', 'send(user)'])
      expect(at(code, word), word).toEqual(at(vue, word));
    expect(code).not.toContain('email');
    expect(code).not.toContain('script');
  });

  it('is TypeScript where the file says so; in Astro it is unless it goes out as it is', () => {
    expect(typeScriptIn('a.vue', '<script>send(1)</script>')).toBeUndefined();
    expect(typeScriptIn('a.vue', '<script data-lang="ts">send(1)</script>')).toBeUndefined();
    expect(typeScriptIn('a.vue', '<template><p>tekst</p></template>')).toBeUndefined();
    expect(typeScriptIn('a.svelte', "<script module lang='ts'>send(1)</script>")).toContain('send');
    const astro =
      '---\nconst user = await load();\n---\n<p>{user.email}</p>\n<script>one()</script>\n<script is:inline>two()</script>\n';
    const code = typeScriptIn('a.astro', astro) ?? '';
    expect(code).toContain('const user');
    expect(code).toContain('one()');
    expect(code).not.toContain('two()');
    expect(code).not.toContain('email');
    expect(typeScriptIn('a.ts', 'x();')).toBe('x();');
  });

  it('is not what only looks like one: in a comment or in a quoted attribute', () => {
    const text =
      '<!-- <script lang="ts">no()</script> -->\n<p title=\'<script lang="ts">\'>x</p>\n<script lang="ts">yes()</script>\n';
    const code = typeScriptIn('a.vue', text) ?? '';
    expect(code).toContain('yes()');
    expect(code).not.toContain('no()');
    expect(code).not.toContain('<p');
  });
});

it('the rest is the markup and what is not TypeScript, without styles and spaces', () => {
  const rest = (style: string, markup: string, script = 'a()') =>
    partsOf(
      'a.vue',
      `<template>${markup}</template>\n<script lang="ts">${script}</script>\n<style>${style}</style>\n`,
    ).rest;
  const was = rest('p { color: red }', '<p>{{ a }}</p>');
  expect(rest('p { color: blue }', '<p>{{ a }}</p>', 'b()')).toBe(was);
  expect(rest('', '<p>{{ a }}</p>')).toBe(was);
  expect(rest('', '<p @click="send(user)">{{ a }}</p>')).not.toBe(was);
  expect(partsOf('a.vue', '<script>a()</script><script lang="ts">b()</script>').rest).toContain(
    'a()',
  );
});

it('a long file with a tag that never ends takes no time', () => {
  const started = Date.now();
  partsOf('a.vue', `${'<p a="'.repeat(40_000)}<script lang="ts">`);
  partsOf('a.vue', '<script lang="ts">'.repeat(20_000));
  expect(Date.now() - started).toBeLessThan(2_000);
});
