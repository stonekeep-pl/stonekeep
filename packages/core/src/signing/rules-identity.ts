import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RULES_URL } from '../rules.js';
import { canonicalJson } from './canonical.js';

export interface RulesIdentity {
  source: 'default' | 'custom';
  version: number | null;
  sha256: string;
}

/**
 * Version and SHA-256 of the rules in force, for the manifest. Without arguments: the built-in
 * rules. With a rules file and/or extra rules: `custom`, and the hash covers all of it.
 */
export function rulesIdentity(
  options: { file?: string | URL; extraRules?: unknown } = {},
): RulesIdentity {
  const { file, extraRules } = options;
  const bytes = readFileSync(
    file === undefined
      ? fileURLToPath(DEFAULT_RULES_URL)
      : typeof file === 'string'
        ? file
        : fileURLToPath(file),
  );
  let version: number | null = null;
  try {
    const v = (JSON.parse(bytes.toString('utf8')) as { version?: unknown }).version;
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) version = v;
  } catch {
    // YAML rules files: the hash still says which rules
  }
  const hash = createHash('sha256').update(bytes);
  const extra = Array.isArray(extraRules) && extraRules.length > 0;
  if (extra) hash.update(canonicalJson(extraRules));
  return {
    source: file === undefined && !extra ? 'default' : 'custom',
    version,
    sha256: hash.digest('hex'),
  };
}
