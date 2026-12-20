import { expect, it } from 'vitest';
import { parse } from 'yaml';
import * as core from '../src/index.js';
import type { DataMap } from '../src/index.js';

it('the template knows no legal basis: that is for a person to say, like every other unknown', () => {
  const map = { version: 1, generatedBy: 'stonekeep', fields: [] } as unknown as DataMap;
  for (const language of ['pl', 'en'] as const) {
    const text = core.ropaTemplate(map, language);
    expect(text).not.toMatch(/^ +- contract$/m);
    const record = core.buildRopa(core.parseRopa(parse(text)), map);
    expect(record.issues.map((i) => i.subject)).toContain('activities.todo.legalBasis');
    expect(core.renderRopaMarkdown(record)).not.toMatch(
      /wykonanie umowy|performance of a contract/i,
    );
  }
});

it('without a legal basis the notice asks for it and concludes nothing from it', () => {
  const map = { version: 1, generatedBy: 'stonekeep', fields: [] } as unknown as DataMap;
  const ropa = core.parseRopa(parse(core.ropaTemplate(map, 'pl')));
  const notice = core
    .generateDocumentPack({ ropa, datamap: map, asOf: '2026-12-20' })
    .map((f) => f.content)
    .join('\n');
  expect(notice).toContain('[UZUPEŁNIJ: podstawa prawna z art. 6 ust. 1 RODO]');
  expect(notice).toContain('[UZUPEŁNIJ: prawa, które zależą od podstawy prawnej');
  expect(notice).not.toContain('niezbędne do zawarcia i wykonania umowy');
});
