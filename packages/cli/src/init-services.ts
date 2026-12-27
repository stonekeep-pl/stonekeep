/**
 * What `init` says about outside services it can see in the project: one proposal per described
 * service, with the entry for stonekeep.connector.yaml. It reads names only (packages, names of
 * variables in .env.example), never a value, and it writes nothing.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { proposeServices } from '@stonekeep/connectors';

const MAX_BYTES = 500_000;
/** How a sign is named in the English output; the Polish wording comes with the proposal. */
const SIGN_EN = { npm: 'npm', composer: 'composer', host: 'address', env: 'variable' } as const;

function read(root: string, name: string): string | undefined {
  try {
    const file = join(root, name);
    if (statSync(file).size > MAX_BYTES) return undefined;
    return readFileSync(file, 'utf8');
  } catch {
    return undefined; // not there, or not readable: nothing is proposed from it
  }
}

function keysOf(text: string | undefined, fields: readonly string[]): string[] {
  if (text === undefined) return [];
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    return fields.flatMap((f) => {
      const part = json[f];
      return typeof part === 'object' && part !== null ? Object.keys(part) : [];
    });
  } catch {
    return [];
  }
}

/** Names on the left of `=` in a file of examples. The right side is never looked at. */
function envNames(text: string | undefined): string[] {
  if (text === undefined) return [];
  return text
    .split(/\r?\n/)
    .flatMap((line) => /^\s*(?:export\s+)?([A-Z][A-Z0-9_]{1,60})\s*=/.exec(line)?.[1] ?? []);
}

export function serviceProposalLines(root: string, lang: 'pl' | 'en'): string[] {
  const proposals = proposeServices({
    npm: keysOf(read(root, 'package.json'), ['dependencies', 'devDependencies']),
    composer: keysOf(read(root, 'composer.json'), ['require']),
    envNames: [...envNames(read(root, '.env.example')), ...envNames(read(root, '.env.dist'))],
  });
  if (proposals.length === 0) return [];
  const head =
    lang === 'pl'
      ? 'Usługi zewnętrzne, które Stonekeep umie przeszukać (propozycja, niczego nie zapisano):'
      : 'Outside services Stonekeep can search (a proposal, nothing was written):';
  const add =
    lang === 'pl'
      ? 'dopisz do stonekeep.connector.yaml pod saas:'
      : 'add to stonekeep.connector.yaml under saas:';
  const more =
    lang === 'pl'
      ? 'W żadnej z nich Stonekeep niczego nie usuwa: znajduje, robi kopię i podaje krok dla człowieka. Opis: packages/docs/integracje.md'
      : 'Stonekeep erases nothing in any of them: it finds, copies and names the step for a person. See packages/docs/integracje.md';
  return [
    head,
    ...proposals.flatMap((p) => [
      `  ${p.labelPl} (${lang === 'pl' ? p.seen : `${SIGN_EN[p.sign.kind]}: ${p.sign.name}`}): ${add}`,
      ...(lang === 'pl' ? p.snippet : p.snippetEn).split('\n').map((l) => `    ${l}`),
      `    # ${lang === 'pl' ? 'dokumentacja dostawcy' : "the provider's documentation"}: ${p.docs}`,
    ]),
    more,
  ];
}
