/** Shared text cleaning and escaping for both report pages. */

// C0/C1 controls, line/paragraph separators, bidi embedding/override/isolate marks, zero-width
// and BOM characters: none belongs in a printed report and some reorder the text on screen.
/* eslint-disable no-control-regex */
const INVISIBLE = new RegExp(
  '[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff\\ufff9-\\ufffb]',
  'g',
);
const LONE_SURROGATE = new RegExp(
  /* eslint-enable no-control-regex */
  '[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]',
  'g',
);

export function clean(value: unknown): string {
  const s = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  return s
    .replace(/[\t\n\r]+/g, ' ')
    .replace(INVISIBLE, '')
    .replace(LONE_SURROGATE, '�')
    .trim();
}

export function esc(value: unknown): string {
  return clean(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/** For a CSS string literal (page-margin boxes): no way out of the quotes. */
export function cssString(value: unknown): string {
  const v = clean(value);
  const cut = v.length > 48 ? `${v.slice(0, 47)}…` : v;
  return cut.replace(/[\\"'<>&]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
}

const MONTHS =
  'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia'.split(
    ' ',
  );
/** `2026-12-14` -> `14 grudnia 2026`. Not `Intl`: the page must be the same on every computer. */
export function dayPl(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  const month = MONTHS[Number(m?.[2]) - 1];
  return m && month ? `${Number(m[3])} ${month} ${m[1] ?? ''}` : 'brak daty';
}
