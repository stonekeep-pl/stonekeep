// A small HTML parser shared by the static checks and the inventory (no dependencies, no network).

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const RAW = new Set(['script', 'style']);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(cp);
    }
    return ENT[e] ?? m;
  });
export const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** Removes what `re` matches until nothing is left to match, so a piece that closes up after one pass (`<<!-- -->!-- -->`) goes too. */
export function dopokad(s, re, zamiast = '') {
  for (let poprzedni = null; poprzedni !== s; ) {
    poprzedni = s;
    s = s.replace(re, zamiast);
  }
  return s;
}
export const bezKomentarzy = (s) => dopokad(s, /<!--[\s\S]*?-->/g);
export const bezZnacznikow = (s) => dopokad(s, /<[^>]*>/g);
/** A whole block of the given tags (script, style), whatever the case of the name and the form of its end tag. */
export const bezBloku = (s, tagi) => dopokad(s, new RegExp(`<(${tagi.join('|')})\\b[^>]*>[\\s\\S]*?</\\1\\s*>`, 'gi'));
/** The text of a piece of HTML: no tags, entities read once (so `&amp;lt;` stays `&lt;`), white space as one space. */
export const tekst = (s) => norm(decode(bezZnacznikow(s)));

export function parse(html) {
  const src = bezKomentarzy(html.replace(/<!doctype[^>]*>/i, ''));
  const root = { type: 'el', tag: '#root', attrs: {}, kids: [], parent: null };
  let cur = root;
  let pos = 0;
  const tagRe =
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
  const pushText = (t) => {
    if (t) cur.kids.push({ type: 'text', value: decode(t), parent: cur });
  };
  let m;
  while ((m = tagRe.exec(src))) {
    pushText(src.slice(pos, m.index));
    pos = tagRe.lastIndex;
    const [, closing, name, attrStr, selfClosing] = m;
    const tag = name.toLowerCase();
    if (closing) {
      for (let n = cur; n && n.tag !== '#root'; n = n.parent) {
        if (n.tag === tag) {
          cur = n.parent;
          break;
        }
      }
      continue;
    }
    const attrs = {};
    for (const a of attrStr.matchAll(
      /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
    )) {
      attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    }
    const el = { type: 'el', tag, attrs, kids: [], parent: cur };
    cur.kids.push(el);
    if (RAW.has(tag)) {
      // script and style content is raw text up to the closing tag
      const end = src.toLowerCase().indexOf(`</${tag}`, tagRe.lastIndex);
      const stop = end < 0 ? src.length : end;
      el.kids.push({
        type: 'text',
        value: src.slice(tagRe.lastIndex, stop),
        parent: el,
        raw: true,
      });
      tagRe.lastIndex = stop;
      pos = stop;
      continue;
    }
    if (!VOID.has(tag) && !selfClosing) cur = el;
  }
  pushText(src.slice(pos));
  return root;
}

export function* elements(node) {
  if (node.type !== 'el') return;
  yield node;
  for (const k of node.kids) yield* elements(k);
}
export const allEls = (root) => [...elements(root)];
// Text without script and style; aria-hidden subtrees are left out when skipHidden is set.
export function textOf(node, skipHidden = false) {
  if (node.type === 'text') return node.raw ? '' : node.value;
  if (node.tag === 'script' || node.tag === 'style') return '';
  if (skipHidden && node.attrs['aria-hidden'] === 'true') return '';
  return node.kids.map((k) => textOf(k, skipHidden)).join('');
}
export const rawText = (el) => el.kids.map((k) => k.value).join('');
export const classes = (el) => (el.attrs.class ?? '').split(/\s+/).filter(Boolean);
