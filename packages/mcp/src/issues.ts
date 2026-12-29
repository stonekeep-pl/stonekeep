/**
 * Validation errors for the client. The core quotes unknown keys and received values, which is right
 * in a terminal. Here the file may be any file of the workspace, so only facts about our own schema
 * are named: where the problem is and what was expected.
 */
import { StonekeepError } from '@stonekeep/core';
import type { z } from 'zod';

/** Schema keys whose children are named by the file, not by the schema. */
const FREE_KEYS = new Set(['tables', 'columns', 'overrides', 'reference', 'typeAdjustments']);

function describePath(path: readonly (string | number)[]): string {
  let free = false;
  const shown = path.map((segment) => {
    const hide = free;
    free = !hide && typeof segment === 'string' && FREE_KEYS.has(segment);
    return hide ? '*' : String(segment);
  });
  return shown.join('.') || '(root)';
}

function describeIssue(issue: z.ZodIssue): string {
  switch (issue.code) {
    case 'unrecognized_keys':
      return `${issue.keys.length} unknown key(s)`;
    case 'invalid_type':
      return issue.received === 'undefined'
        ? 'is missing'
        : `expected ${issue.expected}, received ${issue.received}`;
    case 'invalid_enum_value':
      return `must be one of: ${issue.options.join(', ')}`;
    case 'invalid_literal':
      return `must be ${JSON.stringify(issue.expected)}`;
    // The text of these comes from the schema alone.
    case 'invalid_string':
    case 'too_small':
    case 'too_big':
    case 'custom':
      return issue.message;
    default:
      return 'is not valid';
  }
}

/** Throw when `value` does not fit `schema`. `label` names the file or the entry. */
export function assertValid(schema: z.ZodTypeAny, value: unknown, label: string): void {
  const result = schema.safeParse(value);
  if (result.success) return;
  const issues = result.error.issues;
  const shown = issues.slice(0, 10).map((i) => `${describePath(i.path)}: ${describeIssue(i)}`);
  if (issues.length > shown.length) shown.push(`and ${issues.length - shown.length} more`);
  throw new StonekeepError('CONFIG', `${label} is not valid: ${shown.join('; ')}`);
}
