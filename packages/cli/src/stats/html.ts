/** The few words every part of the page of `stonekeep statystyki` shares: escaping, a day, a command. */
import { dayPl } from './words.js';

/* eslint-disable no-control-regex */
const INVISIBLE =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
/* eslint-enable no-control-regex */
export function esc(value: unknown): string {
  const s = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  return s
    .replace(/[\t\n\r]+/g, ' ')
    .replace(INVISIBLE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}
/** A day in words that does not break in the middle. */
export const nb = (iso: string): string => esc(dayPl(iso)).replace(/ /g, '&nbsp;');
/**
 * A command to type. It breaks only between its parts: an option stays whole and keeps its value
 * (`--base 1a2b3c`) beside it. The text itself is untouched, so a copy of it runs as it stands.
 */
/** From one day to another; one day is said once. */
export const span = (from: string, to: string): string =>
  from === to ? nb(from) : `${nb(from)} – ${nb(to)}`;
export const cmd = (command: string | undefined): string =>
  command === undefined
    ? ''
    : `<code class="cmd">${(command.match(/--?[^\s]+ [^-\s][^\s]*|[^\s]+/g) ?? [])
        .map((part) => `<span>${esc(part)}</span>`)
        .join(' ')}</code>`;
