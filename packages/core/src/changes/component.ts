/**
 * Vue, Svelte and Astro keep TypeScript, markup and styles in one file. The script is read like any other
 * TypeScript: everything around it becomes spaces, so that each line and column stays where it is. The
 * markup is not read, also where it calls a function, so a change of it has to be named.
 */
const COMPONENT = /\.(?:vue|svelte|astro)$/i;
export const isComponentFile = (path: string): boolean => COMPONENT.test(path);

/** A comment or a tag. What is quoted in a tag opens nothing. */
const OPENS = /<(!--|[a-z][\w:.-]*)/gi;
const ATTRIBUTES = /(?:"[^"]*"|'[^']*'|[^"'>])*/y;
const TYPED = /(?:^|\s)lang\s*=\s*(["']?)(?:ts|typescript)\1(?=\s|$)/i;
/** Astro reads every script as TypeScript, except one that goes to the browser as it is. */
const AS_IT_IS = /(?:^|\s)(?:is:inline|type)\b/i;
const FRONTMATTER = /^(\s*---[^\S\n]*\n)([\s\S]*?)\n---/;

export interface ComponentParts {
  /** The scripts in TypeScript, each in its place. Undefined when there is none. */
  code: string | undefined;
  /** What nobody reads: the markup and other scripts. Without styles, and without the spaces around. */
  rest: string;
}

export function partsOf(path: string, text: string): ComponentParts {
  const astro = /\.astro$/i.test(path);
  const read: [from: number, to: number][] = [];
  const left: string[] = [];
  let at = 0;
  const take = (from: number, start: number, end: number, until: number): void => {
    left.push(text.slice(at, from));
    at = until;
    read.push([start, end]);
  };
  const front = astro ? FRONTMATTER.exec(text) : null;
  if (front) take(0, front[1]?.length ?? 0, front[0].length - 3, front[0].length);
  // One way through the text: where something never ends, the remainder is markup that nobody reads.
  OPENS.lastIndex = at;
  for (let m = OPENS.exec(text); m !== null; m = OPENS.exec(text)) {
    const tag = (m[1] ?? '').toLowerCase();
    if (tag === '!--') {
      const end = text.indexOf('-->', OPENS.lastIndex);
      if (end < 0) break;
      OPENS.lastIndex = end;
      continue;
    }
    ATTRIBUTES.lastIndex = OPENS.lastIndex;
    const attributes = ATTRIBUTES.exec(text)?.[0] ?? '';
    const start = OPENS.lastIndex + attributes.length + 1;
    if (start > text.length) break;
    OPENS.lastIndex = start;
    if ((tag !== 'script' && tag !== 'style') || attributes.endsWith('/')) continue;
    const ends = tag === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
    ends.lastIndex = start;
    const end = ends.exec(text);
    if (end === null) break;
    const until = end.index + end[0].length;
    if (tag === 'style') {
      left.push(text.slice(at, m.index));
      at = until;
    } else if (astro ? !AS_IT_IS.test(attributes) : TYPED.test(attributes)) {
      // the code of `src` is in a file of its own, and which one it is belongs to the markup
      if (/(?:^|\s)src\s*=/i.test(attributes)) left.push(attributes);
      take(m.index, start, end.index, until);
    }
    OPENS.lastIndex = until;
  }
  left.push(text.slice(at));
  let code = '';
  let end = 0;
  for (const [from, to] of read) {
    code += blank(text.slice(end, from)) + text.slice(from, to);
    end = to;
  }
  return {
    code: read.length > 0 ? code + blank(text.slice(end)) : undefined,
    rest: left.join(' ').replace(/\s+/g, ' ').trim(),
  };
}

const blank = (text: string): string => text.replace(/[^\r\n]/g, ' ');

const BOUND =
  /\s(?::|v-bind:)(src|srcset|href|action|formaction|poster|value)(?:\.[a-z]+)*\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/**
 * What the template of a Vue component puts into addresses, as code in its place: `:src="x + y"` becomes
 * `;()=>(x + y)`. Everything else of the markup stays blank, so it is still named as not read. `forms`
 * holds the places of values that a form sends to another company.
 */
export function boundAddresses(
  path: string,
  text: string,
  formAt: (at: number) => string | undefined,
): { code: string; forms: Map<number, string> } | undefined {
  if (!/\.vue$/i.test(path)) return undefined;
  const markup = text.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, blank);
  const forms = new Map<number, string>();
  let code = '';
  let at = 0;
  for (const m of markup.matchAll(BOUND)) {
    const value = m[2] ?? m[3] ?? '';
    const from = m.index + m[0].length - value.length - 1;
    const host = m[1]?.toLowerCase() === 'value' ? formAt(from) : undefined;
    if (value.trim() === '' || (m[1]?.toLowerCase() === 'value' && host === undefined)) continue;
    if (host !== undefined) forms.set(from - 1, host);
    code += blank(text.slice(at, from - 6)) + ';()=>(' + value + ')';
    at = from + value.length + 1;
  }
  return at === 0 ? undefined : { code: code + blank(text.slice(at)), forms };
}

/** The TypeScript in a file; undefined for a component without any. */
export const typeScriptIn = (path: string, text: string): string | undefined =>
  isComponentFile(path) ? partsOf(path, text).code : text;
