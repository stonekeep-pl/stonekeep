/**
 * Does a call only work out its result? A fix may take such a call away together with the field. Any
 * other call may send, store or wait for something, and then it has to stay.
 */
import { PHP_ESCAPE } from './apis.js';
import type { Expr, Fn, Program, Stmt } from './ir.js';

const KNOWN = new Set(
  [
    // JavaScript: texts, lists and numbers
    'slice substring substr replace replaceAll trim trimStart trimEnd toLowerCase toUpperCase',
    'toString padStart padEnd split join at charAt concat repeat normalize String Number parseInt',
    'parseFloat encodeURIComponent stringify toFixed map filter reverse flat values keys entries from',
    'isArray createHash createHmac update digest max min round floor',
    // PHP
    'strtolower strtoupper mb_strtolower mb_strtoupper trim ltrim rtrim substr mb_substr str_replace',
    'preg_replace substr_replace str_repeat str_pad strrev ucfirst ucwords strval intval implode',
    'explode sprintf number_format json_encode wp_json_encode serialize hash md5 sha1 crc32 hash_hmac',
    'array_values array_filter array_map array_column array_unique array_slice array_merge count',
    'strlen mb_strlen print_r var_export htmlspecialchars strip_tags addslashes nl2br wp_unslash',
    'wc_clean sanitize_text_field sanitize_email esc_html esc_attr wp_hash array_diff_key',
  ]
    .join(' ')
    .split(' '),
);
const CONSTRUCTORS = new Set(['Date', 'Set', 'Map', 'RegExp', 'URL', 'URLSearchParams']);
/** `get_billing_phone()`, `getEmail()` of an object that is not from this project. */
const GETTER = /^get(?:_|[A-Z])/;

function lastName(e: Expr): string | undefined {
  if (e.k === 'var' || e.k === 'global') return e.name.replace(/^\$/, '').split('\\').pop();
  if (e.k === 'prop') return e.name ?? undefined;
  if (e.k === 'ns' || e.k === 'import') return e.local;
  return undefined;
}

/** `isPure('maskPhone')`: all functions of the project with this name, or else a known one. */
export function pureNames(program: Program): (name: string) => boolean {
  const byName = new Map<string, Fn[]>();
  for (const fn of program.fns.values()) {
    if (fn.module === true) continue;
    const name = fn.name.split(/[.:\\]+/).pop() ?? fn.name;
    const list = byName.get(name);
    if (list) list.push(fn);
    else byName.set(name, [fn]);
  }
  const judged = new Map<string, boolean>();
  const isPure = (name: string): boolean => {
    const own = byName.get(name);
    if (!own) return KNOWN.has(name) || PHP_ESCAPE.has(name.toLowerCase()) || GETTER.test(name);
    const old = judged.get(name);
    if (old !== undefined) return old;
    // a function that calls itself does nothing new by it
    judged.set(name, true);
    const is = own.every((fn) => fn.body.length > 0 && list(fn.body, fn));
    judged.set(name, is);
    return is;
  };

  const all = (exprs: readonly Expr[], fn: Fn): boolean => exprs.every((e) => expr(e, fn));
  const list = (body: readonly Stmt[], fn: Fn): boolean => body.every((s) => stmt(s, fn));

  /** A variable of the function, or an object made in it: what a parameter points to is the caller's. */
  const isLocal = (e: Expr, fn: Fn): boolean => {
    let root = e;
    while (root.k === 'prop') root = root.obj;
    if (root.k !== 'var' || !fn.locals.has(root.sym)) return false;
    const { sym } = root;
    return e.k === 'var' || !fn.params.some((p) => p.pattern.k === 'bind' && p.pattern.sym === sym);
  };

  const expr = (e: Expr, fn: Fn): boolean => {
    switch (e.k) {
      case 'lit':
      case 'var':
      case 'global':
      case 'import':
      case 'this':
      case 'class':
      case 'ns':
        return true;
      case 'tmpl':
      case 'bool':
      case 'arith':
        return all(e.parts, fn);
      case 'prop':
        return expr(e.obj, fn) && (!e.key || expr(e.key, fn));
      case 'obj':
        return e.props.every((p) => expr(p.value, fn) && (!p.keyExpr || expr(p.keyExpr, fn)));
      case 'arr':
        return e.items.every((x) => expr(x.e, fn));
      case 'alt':
        return all(e.options, fn) && all(e.evaluated ?? [], fn);
      case 'seq':
        return all(e.exprs, fn);
      case 'typed':
        return expr(e.e, fn);
      case 'let_expr':
        return expr(e.value, fn);
      case 'assign':
        return isLocal(e.target, fn) && expr(e.value, fn);
      case 'fn': {
        const inner = program.fns.get(e.fn);
        return inner !== undefined && list(inner.body, inner);
      }
      case 'new': {
        const name = lastName(e.callee);
        return name !== undefined && CONSTRUCTORS.has(name) && e.args.every((a) => expr(a.e, fn));
      }
      case 'call': {
        const name = lastName(e.callee);
        if (name === undefined || !isPure(name)) return false;
        if (e.callee.k === 'prop' && !expr(e.callee.obj, fn)) return false;
        return e.args.every((a) => expr(a.e, fn));
      }
      case 'super':
      case 'await':
      case 'yield':
      case 'unknown':
        return false;
    }
  };

  const stmt = (s: Stmt, fn: Fn): boolean => {
    switch (s.k) {
      case 'let':
        return !s.value || expr(s.value, fn);
      case 'expr':
        return expr(s.e, fn);
      case 'ret':
        return !s.e || expr(s.e, fn);
      case 'del':
        return isLocal(s.target, fn);
      case 'if':
        return expr(s.test, fn) && list(s.then, fn) && list(s.else, fn);
      case 'loop':
        return all(s.head, fn) && (!s.each || expr(s.each.of, fn)) && list(s.body, fn);
      case 'block':
        return list(s.body, fn);
      case 'try':
        return list(s.body, fn) && list(s.handler ?? [], fn) && list(s.fin, fn);
      case 'jump':
        return true;
      case 'gap':
        return false;
    }
  };
  return isPure;
}
