/**
 * Functions that nothing in the project calls: a function of a module that is neither exported nor named
 * anywhere, a private method that its class never names. What they send is no way that the program takes,
 * and still a way that the code holds, so it is reported apart and never dropped.
 *
 * The test is the name, not the call: a function is in use as soon as its name stands anywhere outside of a
 * function that is itself not in use, as an identifier or as a text (`'Klasa::metoda'`, `[$this, 'metoda']`,
 * `add_action('init', 'funkcja')`). A name that is computed at run time (`this[x]()`, `$this->$x()`,
 * `call_user_func($x)`, reflection, `__call`) keeps every method it could mean in use.
 */
import type ts from 'typescript';
import type { TypeScript } from '../internal.js';
import { tokenize } from './php/lexer.js';
import type { PhpClass, PhpClassMember, PhpFile, PhpStmt } from './php/ast.js';

export interface Candidate<T> {
  node: T;
  name: string;
  file: string;
  from: number;
  to: number;
  /** A private method of a trait: the class that uses it may name it in another file. */
  isShared?: boolean;
}
export interface Mention {
  name: string;
  file: string;
  at: number;
}

/** Those whose name stands nowhere but in themselves and in each other. */
export function unnamed<T>(
  candidates: readonly Candidate<T>[],
  mentions: readonly Mention[],
): Set<T> {
  const unused = new Set(candidates);
  const byName = new Map<string, Mention[]>();
  for (const m of mentions) {
    const list = byName.get(m.name);
    if (list) list.push(m);
    else byName.set(m.name, [m]);
  }
  const isInside = (m: Mention): boolean => {
    for (const c of unused) if (c.file === m.file && m.at >= c.from && m.at < c.to) return true;
    return false;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const c of [...unused]) {
      const named = (byName.get(c.name) ?? []).some(
        (m) => (c.isShared === true || m.file === c.file) && !isInside(m),
      );
      if (!named) continue;
      unused.delete(c);
      changed = true;
    }
  }
  return new Set([...unused].map((c) => c.node));
}

/** Names by which a framework calls a method, whatever TypeScript says of its visibility. */
const LIFECYCLE =
  /^(?:ng(?:On|Do|After)[A-Z]\w*|on(?:Module|Application)[A-Z]\w*|beforeApplicationShutdown|component(?:Did|Will)[A-Z]\w*|UNSAFE_\w+|getSnapshotBeforeUpdate|shouldComponentUpdate|render|(?:dis)?connectedCallback|attributeChangedCallback|adoptedCallback|handleEvent|toJSON|toString|valueOf|then)$/;
const CODE_FILE = /\.[cm]?[jt]sx?$/;

/**
 * Function-like nodes of one file of TypeScript or JavaScript that nothing names. Only in a module: the
 * functions of a plain script belong to the page, and any other script may call them.
 */
export function unusedInSource(ts: TypeScript, source: ts.SourceFile, file: string): Set<ts.Node> {
  const text = source.text;
  const isModule =
    ts.isExternalModule(source) || /\bmodule\.exports\b|\bexports\.\w|\brequire\s*\(/.test(text);
  if (!isModule || !CODE_FILE.test(file) || /\beval\s*\(|\bnew\s+Function\s*\(/.test(text))
    return new Set();
  const candidates: Candidate<ts.Node>[] = [];
  const own = new Set<ts.Node>();
  const add = (node: ts.Node, name: ts.Node, text: string, span: ts.Node = node): void => {
    candidates.push({
      node,
      name: text,
      file,
      from: span.getStart(source),
      to: span.getEnd(),
    });
    own.add(name);
  };
  const has = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
    ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === kind) === true;
  for (const s of source.statements) {
    if (has(s, ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(s) && s.name && s.body) add(s, s.name, s.name.text);
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        )
          add(d.initializer, d.name, d.name.text, d);
  }
  /** Classes with `this[x]`: every method that TypeScript alone calls private may be meant. */
  const open = new Set<ts.Node>();
  const methods: { node: ts.MethodDeclaration; cls: ts.Node; isHard: boolean }[] = [];
  const mentions: Mention[] = [];
  const visit = (node: ts.Node, cls: ts.Node | undefined): void => {
    let inside = cls;
    if (ts.isClassLike(node)) inside = node;
    if (ts.isMethodDeclaration(node) && node.body && cls) {
      const isHard = ts.isPrivateIdentifier(node.name);
      const isPrivate = isHard || has(node, ts.SyntaxKind.PrivateKeyword);
      const isCalled =
        (ts.canHaveDecorators(node) && (ts.getDecorators(node)?.length ?? 0) > 0) ||
        (!isHard && ts.isIdentifier(node.name) && LIFECYCLE.test(node.name.text));
      if (
        isPrivate &&
        !isCalled &&
        (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name))
      ) {
        add(node, node.name, node.name.text);
        methods.push({ node, cls, isHard });
      }
    }
    if (
      (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node)) &&
      !own.has(node)
    )
      mentions.push({ name: node.text, file, at: node.getStart(source) });
    if (
      ts.isElementAccessExpression(node) &&
      cls &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword &&
      !ts.isStringLiteralLike(node.argumentExpression) &&
      !ts.isNumericLiteral(node.argumentExpression)
    )
      open.add(cls);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, undefined);
  const kept = new Set(methods.filter((m) => !m.isHard && open.has(m.cls)).map((m) => m.node));
  return unnamed(
    candidates.filter((c) => !kept.has(c.node as ts.MethodDeclaration)),
    mentions,
  );
}

/** A name that the code computes, or a way to call what is private from elsewhere. */
const COMPUTED_PHP =
  /->\s*\{?\s*\$\w+\s*\}?\s*\(|::\s*\{?\s*\$\w+\s*\}?\s*\(|\[\s*(?:\$this|\$\w+|self::class|static::class|__CLASS__)\s*,\s*\$\w+|\b(?:call_user_func(?:_array)?|is_callable|method_exists|get_class_methods)\s*\(\s*(?!\[\s*\$this\s*,\s*['"])|\bfunction\s+__call(?:Static)?\b|\bReflection\w*\b|\bsetAccessible\b|\bClosure::(?:bind|fromCallable)\b|->\s*(?:bindTo|call)\s*\(/i;
const NAME_IN_TEXT = /(?:^|::|@|->)([A-Za-z_]\w*)$/;

/** Private methods of PHP that neither their class nor, for a trait, any file of the project names. */
export function unusedPhpMethods(
  files: readonly { file: string; text: string; tree: PhpFile }[],
): Set<PhpClassMember> {
  const candidates: Candidate<PhpClassMember>[] = [];
  const mentions: Mention[] = [];
  /** Files with a computed name, and what they say: a trait they name is open as well. */
  const open: { file: string; text: string }[] = [];
  const traits = new Map<PhpClassMember, string>();
  for (const { file, text, tree } of files) {
    if (COMPUTED_PHP.test(text)) open.push({ file, text });
    const classes: PhpClass[] = [];
    const visit = (body: readonly PhpStmt[]): void => {
      for (const s of body) {
        if (s.kind === 'namespace' || s.kind === 'block') visit(s.body);
        else if (s.kind === 'if') {
          visit(s.then);
          visit(s.else ?? []);
        } else if (s.kind === 'class') classes.push(s);
      }
    };
    visit(tree.body);
    const own = new Set<number>();
    for (const cls of classes)
      for (const m of cls.members) {
        if (m.member !== 'method' || !m.body || m.visibility !== 'private') continue;
        if (m.name.startsWith('__')) continue;
        const isShared = cls.classKind === 'trait';
        if (isShared) traits.set(m, cls.name);
        candidates.push({
          node: m,
          name: m.name.toLowerCase(),
          file,
          from: m.start,
          to: m.end,
          isShared,
        });
        // the name in the declaration is the first identifier of this name in the method
        const at = text.slice(m.start, m.end).search(new RegExp(`\\b${m.name}\\b`));
        own.add(m.start + Math.max(at, 0));
      }
    let tokens: ReturnType<typeof tokenize>;
    try {
      tokens = tokenize(text);
    } catch {
      continue;
    }
    for (const t of tokens) {
      if (t.k === 'id' && !own.has(t.s)) mentions.push({ name: t.lc, file, at: t.s });
      if (t.k !== 'str') continue;
      const name = NAME_IN_TEXT.exec(text.slice(t.s + 1, t.e - 1))?.[1];
      if (name !== undefined) mentions.push({ name: name.toLowerCase(), file, at: t.s });
    }
  }
  const isOpen = (c: Candidate<PhpClassMember>): boolean => {
    const trait = traits.get(c.node);
    return open.some(
      (o) =>
        o.file === c.file ||
        (trait !== undefined && new RegExp(`\\b${trait}\\b`, 'i').test(o.text)),
    );
  };
  return unnamed(
    candidates.filter((c) => !isOpen(c)),
    mentions,
  );
}
