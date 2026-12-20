/**
 * Does a function build SQL at run time, so that nobody can read here what it will do? The common audit
 * trigger does not: `EXECUTE format('INSERT INTO %I VALUES (…)', name)` is a constant text in which only
 * names and quoted values are filled in. `%s`, a concatenation and a variable can become anything.
 */

type Token =
  { kind: 'text'; value: string; plain: boolean } | { kind: 'word' | 'sign'; value: string };

/** Words, signs and texts of a function body; comments are gone. */
export function tokensOf(body: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < body.length) {
    const rest = body.slice(i);
    const gap = /^(?:\s+|--[^\n]*)/.exec(rest);
    if (gap) {
      i += gap[0].length;
      continue;
    }
    if (rest.startsWith('/*')) {
      // Comments of PostgreSQL may hold others.
      let depth = 1;
      i += 2;
      while (i < body.length && depth > 0) {
        if (body.startsWith('/*', i)) depth++;
        else if (body.startsWith('*/', i)) depth--;
        else {
          i++;
          continue;
        }
        i += 2;
      }
      continue;
    }
    const dollar = /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u.exec(rest)?.[0];
    if (dollar !== undefined) {
      const end = body.indexOf(dollar, i + dollar.length);
      const stop = end === -1 ? body.length : end;
      out.push({ kind: 'text', value: body.slice(i + dollar.length, stop), plain: true });
      i = stop + dollar.length;
      continue;
    }
    const quoted = /^(?:(E|B|X|N|U&)?'((?:[^']|'')*)')/i.exec(rest);
    if (quoted) {
      let length = quoted[0].length;
      let value = (quoted[2] ?? '').replaceAll("''", "'");
      let plain = quoted[1] === undefined;
      if (/^E$/i.test(quoted[1] ?? '')) {
        // `\'` does not end such a text.
        const whole = /^E'(?:[^'\\]|\\[\s\S]|'')*'/i.exec(rest)?.[0] ?? rest;
        length = whole.length;
        value = whole.slice(2, -1);
        plain = !value.includes('\\');
      }
      out.push({ kind: 'text', value, plain });
      i += length;
      continue;
    }
    const word = /^(?:U&"(?:[^"]|"")*"|"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_$]*)/iu.exec(rest)?.[0];
    if (word !== undefined) {
      out.push({
        kind: 'word',
        value: word.startsWith('"') ? word.slice(1, -1).replaceAll('""', '"') : word.toLowerCase(),
      });
      i += word.length;
      continue;
    }
    out.push({ kind: 'sign', value: rest[0] ?? '' });
    i++;
  }
  return out;
}

/** Functions that run the text they are given. */
const RUNS =
  /^(?:query_to_xml\w*|table_to_xml\w*|cursor_to_xml\w*|ts_stat|ts_rewrite|crosstab\w*|connectby|spi_exec\w*)$/;
/** Statements on rows and tables. What they touch is seen by the checks before COMMIT. */
const STATEMENT =
  /^\s*(?:insert|update|delete|select|with|merge|truncate|lock|analyze|refresh|create\s+(?:unlogged\s+|temp(?:orary)?\s+)?table|create\s+(?:unique\s+)?index|alter\s+table|drop\s+(?:table|index))\b/i;
const WRITES = /\b(?:insert|update|delete|merge|truncate|create|alter|drop)\b/i;

/** A text that stays what it is, whatever the names and values in it are. */
export function isConstant(text: string, format: boolean, remoteTables: boolean): boolean {
  if (!STATEMENT.test(text) || /;\s*\S/.test(text) || /\b(?:execute|operator)\b/i.test(text))
    return false;
  if (!format) return true;
  const left = text.replace(/%%|%(?:\d+\$)?[IL]/g, '');
  if (left.includes('%')) return false;
  // A name that is called: the hook that a settings table gives. `INSERT INTO %I (a, b)` is none.
  if (/(?<!\binto\s+(?:%(?:\d+\$)?I\s*\.\s*)?)%(?:\d+\$)?I\s*\(/i.test(text)) return false;
  // The name may be that of a table on another server.
  return !(remoteTables && /%(?:\d+\$)?I/.test(text) && WRITES.test(text));
}

const ENDS = new Set(['into', 'using', 'loop', 'strict']);

/** Is there a text in this body that is run and that nobody can read here? */
export function buildsText(body: string, remoteTables: boolean): boolean {
  if (/\bU&["']/i.test(body)) return true;
  const tokens = tokensOf(body);
  const is = (i: number, kind: Token['kind'], value?: string): boolean =>
    tokens[i]?.kind === kind && (value === undefined || tokens[i].value === value);
  const ended = (i: number): boolean => {
    const t = tokens[i];
    return (
      t === undefined ||
      (t.kind === 'sign' ? t.value === ';' : t.kind === 'word' && ENDS.has(t.value))
    );
  };
  /** The sign that closes the bracket opened at `i`. */
  const closes = (i: number): number => {
    let depth = 0;
    for (let k = i; k < tokens.length; k++) {
      if (is(k, 'sign', '(')) depth++;
      if (is(k, 'sign', ')') && --depth === 0) return k;
    }
    return tokens.length;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t?.kind !== 'word') continue;
    if (RUNS.test(t.value) && is(i + 1, 'sign', '(')) {
      const text = tokens[i + 2];
      const alone = is(i + 3, 'sign', ',') || is(i + 3, 'sign', ')');
      if (
        text?.kind === 'text' &&
        text.plain &&
        alone &&
        isConstant(text.value, false, remoteTables)
      )
        continue;
      return true;
    }
    if (t.value !== 'execute') continue;
    // `CREATE TRIGGER … EXECUTE FUNCTION f()`
    if (is(i + 1, 'word', 'function') || is(i + 1, 'word', 'procedure')) continue;
    const first = tokens[i + 1];
    if (first?.kind === 'text') {
      if (first.plain && ended(i + 2) && isConstant(first.value, false, remoteTables)) continue;
      return true;
    }
    const text = tokens[i + 3];
    if (
      is(i + 1, 'word', 'format') &&
      is(i + 2, 'sign', '(') &&
      text?.kind === 'text' &&
      text.plain &&
      (is(i + 4, 'sign', ',') || is(i + 4, 'sign', ')')) &&
      ended(closes(i + 2) + 1) &&
      isConstant(text.value, true, remoteTables)
    )
      continue;
    return true;
  }
  return false;
}

/** `COPY … TO PROGRAM` or to a file, also inside a text that is run. */
export function copiesOut(body: string): boolean {
  const tokens = tokensOf(body);
  return tokens.some((t, i) => {
    if (t.kind === 'text') return /\bcopy\b/i.test(t.value) && copiesOut(t.value);
    if (t.kind !== 'word' || t.value !== 'copy') return false;
    for (let k = i + 1; k < tokens.length; k++) {
      const x = tokens[k];
      if (x?.kind === 'sign' && x.value === ';') return false;
      const next = tokens[k + 1];
      if (x?.kind === 'word' && x.value === 'to')
        return next?.kind === 'text' || (next?.kind === 'word' && next.value === 'program');
    }
    return false;
  });
}

/** The body without comments: what is only said in a comment calls nothing. */
export const readable = (body: string): string =>
  tokensOf(body)
    .map((t) => (t.kind === 'text' ? ` ${t.value} ` : t.value))
    .join(' ');
