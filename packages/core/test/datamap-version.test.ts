import { describe, expect, it } from 'vitest';
import { StonekeepError } from '../src/errors.js';
import { createDataMap, parseDataMap, serializeDataMap } from '../src/index.js';

const message = (json: unknown): string => {
  try {
    parseDataMap(json, 'mapa.json');
  } catch (error) {
    expect(error).toBeInstanceOf(StonekeepError);
    return (error as Error).message;
  }
  throw new Error('expected a refusal');
};

describe('a map of another format version', () => {
  it('is refused with the version, in English and Polish, and a way out', () => {
    const text = message({ version: 99, fields: [] });
    expect(text).toContain('version 99');
    expect(text).toContain('reads only version 1');
    expect(text).toContain('Mapa danych ma inną wersję');
    expect(text).toContain('stonekeep scan');
  });

  it('is refused when it has no version at all', () => {
    const text = message({ fields: [] });
    expect(text).toContain('has no version');
    expect(text).toContain('nie ma wersji');
  });

  it('keeps the ordinary schema message for a map of version 1 that is damaged', () => {
    const text = message({ version: 1, fields: [{ id: 'x' }] });
    expect(text).toContain('Invalid datamap mapa.json');
    expect(text).not.toContain('reads only version 1');
  });

  it('still reads what this version wrote, and what 0.9.0 wrote (same format)', () => {
    const written = JSON.parse(serializeDataMap(createDataMap([]))) as unknown;
    expect(parseDataMap(written, 'x').version).toBe(1);
  });
});
