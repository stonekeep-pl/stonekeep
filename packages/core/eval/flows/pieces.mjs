// Compares a file before and after a fix, from the text alone: the analysis that made the fix is not
// asked. What is gone has to be one value, with the label it had: `tel: $order->get_phone()`. Where the
// value is a variable, everything put into it in this file has to be one value too, so a text or a list
// with other things in it does not pass.

const OMITTED = '[pominięto]';
const tokens = (text) => text.match(/\[pominięto\]|[\p{L}_$][\p{L}\p{N}_$]*|\d+|\s+|./gsu) ?? [];
const isWord = (t) => /^[\p{L}_$\d]/u.test(t);

/** Pieces of `before` that are not in `after`. */
export function removed(before, after) {
  const a = tokens(before);
  const b = tokens(after);
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  let tail = 0;
  while (
    tail < a.length - from &&
    tail < b.length - from &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const x = a.slice(from, a.length - tail);
  const y = b.slice(from, b.length - tail);
  const len = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      len[i][j] = x[i] === y[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);

  const pieces = [];
  let piece = '';
  /** What stayed between two parts that are gone: only marks, so the parts belong together. */
  let between = '';
  let isReplaced = false;
  const close = () => {
    if (piece.trim() !== '') pieces.push(piece.trim());
    piece = between = '';
    isReplaced = false;
  };
  for (let i = 0, j = 0; i < x.length;) {
    if (j < y.length && x[i] === y[j]) {
      const isNext = isReplaced && !/['"]/.test(x[i]);
      if (isWord(x[i]) || x[i].includes('\n') || isNext) close();
      else if (piece !== '') between += x[i];
      i++;
      j++;
    } else if (j >= y.length || len[i + 1][j] >= len[i][j + 1]) {
      piece += between + x[i++];
      between = '';
    } else {
      // the text that stands for a piece: what comes after it is another piece
      if (y[j] === OMITTED) isReplaced = true;
      j++;
    }
  }
  close();
  return pieces;
}

/** A piece without its label, its comma, the braces of a text it stood in and half a pair of quotes. */
function valueOf(piece) {
  const value = piece
    .replace(/^[,\s]+|[,\s;]+$/g, '')
    .replace(/^(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^']*'|"[^"]*")\s*(?:=>|:(?!:))\s*/u, '')
    .replace(/^\$?\{([^{}]*)\}$/, '$1')
    .trim();
  const count = (q) => value.split(q).length - 1;
  for (const q of ["'", '"'])
    if (count(q) % 2 === 1)
      return value.startsWith(q) ? value.slice(1) : value.endsWith(q) ? value.slice(0, -1) : value;
  return value;
}

/** Variables an expression is made of; `undefined` when it puts several things together. */
function roots(code, isPhp, libraries) {
  let s = code
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n$]|\\.)*"/g, '0')
    .replace(/([(,]\s*)\/(?:[^/\\\n]|\\.)+\/[a-z]*/g, '$10')
    .replace(/(?:\?\?|\|\|)\s*(?:0|null|undefined)(?![\w$(.])/g, '')
    .replace(/\((?:string|int)\)/g, '')
    .replace(/!(?=[.)\]\s]|$)/g, '');
  if (isPhp && /\s\.\s|\.\$|\$[\w[\]>-]+\./.test(s)) return undefined;
  s = s.replace(/\?\.|->|::/g, '.');
  if (/[`"+*/%?:<>=&|{}]|(?<![(,\s])-/.test(s)) return undefined;
  const out = new Set();
  for (const m of s.matchAll(/(\.\s*)?([\p{L}_$][\p{L}\p{N}_$]*)(\s*\()?/gu)) {
    const isOther = m[1] || m[3] || libraries.has(m[2]);
    if (!isOther && !/^(?:await|new|true|false|null|undefined|[A-Z][A-Z0-9_]+)$/.test(m[2]))
      out.add(m[2]);
  }
  return out;
}

/** The expression that starts at `from`, up to the end of its statement. */
function expression(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (--depth < 0) return text.slice(from, i);
    } else if (depth === 0) {
      const isEnd = c === '\n' && !/^\s*[.?|&+-]/.test(text.slice(i, i + 80));
      if (c === ';' || c === ',' || isEnd) return text.slice(from, i);
    }
  }
  return text.slice(from);
}

const LIST_OF = /\.map\(\s*\(?\s*[\w$]+(?:\s*:\s*[\w$.]+)?\s*\)?\s*=>\s*([^{}]*)\)$/s;
/** Only leaves some of the list out, or puts it in order. */
const SELECTED = /(?:\.(?:filter|sort|slice|reverse)\([^()]*(?:\([^()]*\)[^()]*)*\))+$/s;
const LIBRARY = /import\s+(?:\*\s+as\s+)?([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*=\s*require\(/g;
const NOTHING_YET = /^(?:\[\s*\]|array\(\s*\)|new (?:Set|Map)\b.*|''|""|null|undefined)$/s;

/** Is it one value, and if it is a variable, is everything that the file puts into it one value? */
function isOneValue(code, text, isPhp, depth = 0) {
  if (depth > 5) return true;
  // `rows.map((r) => r.phone)`: a list of that one value
  const list = LIST_OF.exec(code.trim().replace(SELECTED, ''));
  if (list) return isOneValue(list[1], text, isPhp, depth + 1);
  const libraries = new Set([...text.matchAll(LIBRARY)].map((m) => m[1] ?? m[2]));
  const names = roots(code, isPhp, libraries);
  if (!names || names.size > 1) return false;
  const [name] = names;
  if (name === undefined) return true;
  const v = name.replace(/\$/g, '\\$');
  // `order.phone` names one field; `text.join()` is still all of the text
  if (
    new RegExp(`${v}!?\\s*(?:(?:\\.|->|\\?\\.)\\s*\\w+\\b(?!\\s*\\()|\\[\\s*['"\\w])`).test(code) ||
    new RegExp(`${v}\\s*->\\s*get_\\w+\\(`).test(code)
  )
    return true;
  const own = `(?<![\\w$.>])${v}`;
  const after = (re) =>
    [...text.matchAll(new RegExp(re, 'g'))].map((m) =>
      expression(text, m.index + m[0].length).trim(),
    );
  if (new RegExp(`${own}\\s*(?:\\.=|\\+=|=\\s*<<<)`).test(text)) return false;
  const filled = [
    ...after(`${own}(?:\\[[^\\]]*\\])+\\s*=(?![=>])\\s*`),
    ...after(`${own}\\.(?:push|add|unshift)\\(\\s*`),
  ];
  const set = after(`${own}\\s*(?::[^=;\\n()]+)?=(?![=>])\\s*`).filter((x) => !NOTHING_YET.test(x));
  // two different things in one list, or a list that was not empty: more than the field
  if (new Set(filled).size > 1 || (filled.length > 0 && set.length > 0)) return false;
  return [...filled, ...set].every((x) => isOneValue(x, text, isPhp, depth + 1));
}

const HEAD =
  /(?:function\s*\*?\s*([\w$]+)\s*|(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?|^\s*(?:(?:public|private|protected|static|async)\s+)*([\w$]+)\s*)\(([^()]*)\)\s*(?::\s*[^{=]+)?(?:=>|\{)/gm;

/**
 * A parameter stands for whatever the callers give. When the calls in the project give different things,
 * taking it away inside the function takes away the other things too.
 */
function isGivenByAll(name, piece, before, texts) {
  for (const m of before.matchAll(HEAD)) {
    const params = m[4].split(',').map((p) =>
      p
        .trim()
        .replace(/\s*[:=?].*$/s, '')
        .replace(/^.*\s(?=\$)/, ''),
    );
    const i = params.indexOf(name);
    const fn = m[1] ?? m[2] ?? m[3];
    if (i < 0 || /^(?:if|for|while|switch|catch)$/.test(fn)) continue;
    const start = m.index + m[0].length;
    if (!expression(before, m[0].endsWith('{') ? start - 1 : start).includes(piece)) continue;
    const given = new Set();
    for (const text of texts)
      for (const c of text.matchAll(new RegExp(`(?<!function\\s)(?<![\\w$])${fn}\\(`, 'g'))) {
        if (text === before && c.index >= m.index && c.index < start) continue;
        let at = c.index + c[0].length;
        for (let n = 0; n < i; n++) at += expression(text, at).length + 1;
        const arg = expression(text, at).trim();
        // `order.phone` and `o!.phone` give the same field
        given.add(/(?:\.|->)\s*(\w+)(?:\(\))?$/.exec(arg)?.[1] ?? arg);
      }
    if (given.size > 1) return false;
  }
  return true;
}

/** What a fix took away and should not have. `texts`: all files of the project. */
export function wrongPieces(before, after, file, texts = [before]) {
  const isPhp = /\.(?:php\d?|phtml|inc|module|install|theme|profile|engine)$/i.test(file);
  // a set keeps equal values once: with the same text for each of them its size is another one
  const sets = [...after.matchAll(/\.add\(\s*'\[pominięto\]'\s*\)/g)].map((m) => m[0]);
  const wrong = removed(before, after).filter((piece) => {
    const value = valueOf(piece);
    if (value === '' || value === OMITTED) return false;
    const isName = /^\$?[\p{L}_$][\p{L}\p{N}_$]*$/u.test(value);
    return (
      !isOneValue(value, before, isPhp) || (isName && !isGivenByAll(value, piece, before, texts))
    );
  });
  return [...wrong, ...sets];
}
