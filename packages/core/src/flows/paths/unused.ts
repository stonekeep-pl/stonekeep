/**
 * Functions that nothing in the project could reach: a function of a module that is neither exported nor
 * named, a private method whose name stands nowhere. What they send is no way that the program takes, and
 * still a way that the code holds, so it is reported apart and never dropped.
 *
 * The burden of proof is on this rule, because `pr` only asks about such a way where it would stop for the
 * same code in use. A method counts as unreached only when all of this holds:
 *
 * - its name stands nowhere in the project outside of itself and of other unreached functions: not as an
 *   identifier, not inside a text, not in a template, a file of settings (JSON, YAML, XML) or a test;
 * - nothing in the project calls by a name that it computes: `x[name]`, `Reflect`, descriptors of a
 *   prototype, `eval` in TypeScript and JavaScript; reflection, `Closure::bind`, `->call()` anywhere in PHP,
 *   and a computed call, a callable that is not a written name, `__call` in the file of the class, in a trait
 *   it uses or in a class that uses the trait;
 * - no decorator stands on its class and no object of the class is handed to code outside of the project:
 *   a framework that gets the class may call whatever is in it; in PHP no attribute and no annotation
 *   stands on the method;
 * - every file of the project could be read.
 *
 * Where one of them cannot be told, the method is in use.
 */
import type ts from 'typescript';
import type { TypeScript } from '../internal.js';
import { tokenize } from './php/lexer.js';
import type { PhpClass, PhpClassMember, PhpFile, PhpStmt } from './php/ast.js';

/** What the files that are not followed say: templates, settings, tests. */
export interface Aside {
  /** Every word in them, as written and in small letters. */
  words: ReadonlySet<string>;
  /** A file that may hold code could not be read: nothing can be said of the project as a whole. */
  blind: boolean;
}
export const NO_ASIDE = (): Aside => ({ words: new Set(), blind: false });
const WORD = /[A-Za-z_$][\w$]*/g;
/** The words of a text, for `Aside.words`. */
export function wordsOf(text: string, into: Set<string>): void {
  for (const [w] of text.matchAll(WORD)) {
    into.add(w);
    into.add(w.toLowerCase());
  }
}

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
/** Functions of `Object` that give the members of a prototype without a name for any of them. */
const LISTS_MEMBERS =
  /^(?:getOwnPropertyNames|getOwnPropertyDescriptors?|getPrototypeOf|setPrototypeOf)$/;

/**
 * Function-like nodes of the files of TypeScript and JavaScript that nothing could reach. A function of a
 * module is reached by its name in its own file only; a method that TypeScript calls private is an
 * ordinary method when the program runs, so any file may name it and any computed call may mean it; a
 * `#private` one is closed by the language. Only in modules: the functions of a plain script belong to the
 * page, and any other script may call them.
 */
export function unusedInProject(
  ts: TypeScript,
  files: readonly { file: string; source: ts.SourceFile }[],
  checker: ts.TypeChecker,
  aside: () => Aside,
): Set<ts.Node> {
  const candidates: Candidate<ts.Node>[] = [];
  const mentions: Mention[] = [];
  /** Soft-private methods and their classes: in use as soon as anything computes a name. */
  const soft = new Map<ts.Node, ts.Node>();
  /**
   * Classes whose objects go to code that is not of the project, or whose members are asked for by a
   * computed name. With them every class above and below them: an object of one is an object of the other.
   */
  const handedOut = new Set<ts.Node>();
  const parents = new Map<ts.Node, ts.Node>();
  /** A computed name on something that may be any object. */
  let isOpen = false;
  /** Without what only the compiler reads: brackets, `as`, `!`. */
  const bare = (node: ts.Expression): ts.Expression => {
    let at = node;
    while (
      ts.isParenthesizedExpression(at) ||
      ts.isAsExpression(at) ||
      ts.isNonNullExpression(at) ||
      ts.isTypeAssertionExpression(at) ||
      ts.isSatisfiesExpression(at)
    )
      at = at.expression;
    return at;
  };
  const classOf = (node: ts.Expression): ts.Node | undefined => {
    try {
      const type = checker.getTypeAtLocation(node);
      // `typeof Sklep`, the class itself, is found by its symbol as well
      const decl = (type.getSymbol() ?? checker.getSymbolAtLocation(node))?.valueDeclaration;
      return decl && ts.isClassLike(decl) ? decl : undefined;
    } catch {
      return undefined;
    }
  };
  /** Stands where a value is read, and not as the name of a member or of a declaration. */
  const isValue = (node: ts.Identifier): boolean => {
    const p = node.parent;
    if (ts.isPropertyAccessExpression(p)) return p.expression === node;
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) return p.expression !== node;
    return (
      ts.isAsExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isParenthesizedExpression(p) ||
      ts.isReturnStatement(p) ||
      ts.isArrayLiteralExpression(p) ||
      ts.isSpreadElement(p) ||
      ts.isSpreadAssignment(p) ||
      ts.isShorthandPropertyAssignment(p) ||
      ts.isArrowFunction(p) ||
      (ts.isPropertyAssignment(p) && p.initializer === node) ||
      (ts.isVariableDeclaration(p) && p.initializer === node) ||
      (ts.isBinaryExpression(p) && p.right === node) ||
      ts.isExportAssignment(p)
    );
  };
  /**
   * Is this object of a class read as something that is no class: cast, or put where an interface, an
   * object of any shape or nothing at all is expected?
   */
  const seenAsOther = (node: ts.Expression): boolean => {
    const p = node.parent;
    if (ts.isPropertyAccessExpression(p) && p.expression === node) return false;
    const isClass = (type: ts.Type | undefined): boolean => {
      const decl = type?.getSymbol()?.valueDeclaration;
      return decl !== undefined && ts.isClassLike(decl);
    };
    try {
      if (ts.isAsExpression(p) || ts.isTypeAssertionExpression(p))
        return !isClass(checker.getTypeFromTypeNode(p.type));
      if (ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) return false;
      if (ts.isShorthandPropertyAssignment(p) || ts.isArrayLiteralExpression(p)) return false;
      const wanted = checker.getContextualType(node);
      return wanted !== undefined && !isClass(wanted);
    } catch {
      return true;
    }
  };
  /** Is the function that is called written in this project, with its parameters? */
  const isOwnCall = (node: ts.CallExpression | ts.NewExpression): boolean => {
    try {
      const decl = checker.getResolvedSignature(node)?.getDeclaration();
      return decl !== undefined && !decl.getSourceFile().isDeclarationFile;
    } catch {
      return false;
    }
  };
  /** An object of which only its own keys can be asked for: a literal, a list, a record. */
  const PLAIN_TYPE =
    /^(?:Readonly<)?(?:Record|Map|Array|ReadonlyArray|Partial<Record|NodeJS\.ProcessEnv)\b|\[\]$|^\{|^\[/;
  const isPlain = (node: ts.Expression): boolean => {
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return true;
    if (/^(?:process\.env|import\.meta\.env)$/.test(node.getText())) return true;
    try {
      const type = checker.getTypeAtLocation(node);
      if (type.flags & ts.TypeFlags.StringLike) return true;
      const symbol = checker.getSymbolAtLocation(node);
      const decl = symbol?.valueDeclaration;
      if (
        decl &&
        (ts.isVariableDeclaration(decl) || ts.isParameter(decl) || ts.isPropertyDeclaration(decl))
      ) {
        if (decl.type) return PLAIN_TYPE.test(decl.type.getText());
        const from = decl.initializer;
        if (from && (ts.isObjectLiteralExpression(from) || ts.isArrayLiteralExpression(from)))
          return true;
      }
    } catch {
      return false;
    }
    return false;
  };
  const has = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
    ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === kind) === true;
  const decorated = (node: ts.Node): boolean =>
    ts.canHaveDecorators(node) && (ts.getDecorators(node)?.length ?? 0) > 0;
  /**
   * `@Injectable()` of NestJS and of Angular alone: both call a service by the names of its lifecycle and
   * by decorators on its methods, and by nothing else.
   */
  const isOnlyInjectable = (cls: ts.Node, text: string): boolean =>
    /import\s*(?:type\s*)?\{[^}]*\bInjectable\b[^}]*\}\s*from\s*['"]@(?:nestjs\/common|angular\/core)['"]/.test(
      text,
    ) &&
    ts.canHaveDecorators(cls) &&
    (ts.getDecorators(cls) ?? []).every((d) =>
      /^@Injectable\(\s*(?:\{[^}]*\})?\s*\)$/.test(d.getText()),
    );
  const isNumber = (node: ts.Expression): boolean => {
    if (ts.isNumericLiteral(node)) return true;
    try {
      return (checker.getTypeAtLocation(node).flags & ts.TypeFlags.NumberLike) !== 0;
    } catch {
      return false;
    }
  };
  const hasSoft = files.some((f) => /\bprivate\s+(?:\w+\s+)*[\w$]+\s*[(<]/.test(f.source.text));
  for (const { file, source } of files) {
    const text = source.text;
    // code made of a text may name anything
    if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(text)) return new Set();
    const isModule =
      CODE_FILE.test(file) &&
      (ts.isExternalModule(source) ||
        /\bmodule\.exports\b|\bexports\.\w|\brequire\s*\(/.test(text));
    const own = new Set<ts.Node>();
    const add = (node: ts.Node, name: ts.Node, word: string, wide: boolean, span = node): void => {
      candidates.push({
        node,
        name: word,
        file,
        from: span.getStart(source),
        to: span.getEnd(),
        isShared: wide,
      });
      own.add(name);
    };
    if (isModule)
      for (const s of source.statements) {
        if (has(s, ts.SyntaxKind.ExportKeyword)) continue;
        if (ts.isFunctionDeclaration(s) && s.name && s.body) add(s, s.name, s.name.text, false);
        if (ts.isVariableStatement(s))
          for (const d of s.declarationList.declarations)
            if (
              ts.isIdentifier(d.name) &&
              d.initializer &&
              (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
            )
              add(d.initializer, d.name, d.name.text, false, d);
      }
    const visit = (node: ts.Node, cls: ts.Node | undefined): void => {
      let inside = cls;
      if (ts.isClassLike(node)) {
        inside = node;
        for (const clause of node.heritageClauses ?? [])
          for (const t of clause.types) {
            let base: ts.Node | undefined;
            try {
              let symbol = checker.getSymbolAtLocation(t.expression);
              if (symbol && symbol.flags & ts.SymbolFlags.Alias)
                symbol = checker.getAliasedSymbol(symbol);
              base = symbol?.valueDeclaration;
            } catch {
              base = undefined;
            }
            if (base && ts.isClassLike(base)) parents.set(node, base);
            // a class made by a call (`extends Mixin(Base)`) or one that is not in the project
            else if (clause.token === ts.SyntaxKind.ExtendsKeyword) {
              handedOut.add(node);
              const named = (x: ts.Node): void => {
                const of = ts.isIdentifier(x) ? classOf(x) : undefined;
                if (of) handedOut.add(of);
                ts.forEachChild(x, named);
              };
              named(t.expression);
            }
          }
      }
      if (isModule && ts.isMethodDeclaration(node) && node.body && cls) {
        const isHard = ts.isPrivateIdentifier(node.name);
        const isPrivate = isHard || has(node, ts.SyntaxKind.PrivateKeyword);
        const isCalled =
          decorated(node) ||
          // a framework that is handed the class may call whatever it finds in it
          (!isHard && decorated(cls) && !isOnlyInjectable(cls, text)) ||
          (!isHard && ts.isIdentifier(node.name) && LIFECYCLE.test(node.name.text));
        if (
          isPrivate &&
          !isCalled &&
          (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name))
        ) {
          add(node, node.name, node.name.text, !isHard);
          if (!isHard) soft.set(node, cls);
        }
      }
      if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && !own.has(node))
        mentions.push({ name: node.text, file, at: node.getStart(source) });
      // a text may be a template or a name for a call: every word of it counts
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node))
        for (const [word] of node.text.matchAll(WORD))
          mentions.push({ name: word, file, at: node.getStart(source) });
      if (
        ts.isElementAccessExpression(node) &&
        !ts.isStringLiteralLike(node.argumentExpression) &&
        !isNumber(node.argumentExpression) &&
        !isPlain(bare(node.expression))
      ) {
        const on = bare(node.expression);
        const of = on.kind === ts.SyntaxKind.ThisKeyword ? cls : classOf(on);
        if (of) handedOut.add(of);
        else isOpen = true;
      }
      // an object given to a package: what the package does with it is not written here
      if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && !isOwnCall(node))
        for (const arg of node.arguments ?? []) {
          const one = bare(ts.isSpreadElement(arg) ? arg.expression : arg);
          const given = one.kind === ts.SyntaxKind.ThisKeyword ? cls : classOf(one);
          if (given) handedOut.add(given);
        }
      // an object of a class where the compiler is told to see something else: `as any`, a parameter
      // of an interface or of no type. What is done with it there, no type says any more.
      if (
        hasSoft &&
        cls !== node &&
        (ts.isNewExpression(node) ||
          node.kind === ts.SyntaxKind.ThisKeyword ||
          (ts.isIdentifier(node) && !own.has(node) && isValue(node)))
      ) {
        const one = node as ts.Expression;
        const of = node.kind === ts.SyntaxKind.ThisKeyword ? cls : classOf(one);
        if (of && seenAsOther(one)) handedOut.add(of);
      }
      // `const { [name]: f } = object`
      if (ts.isComputedPropertyName(node) && !ts.isStringLiteralLike(node.expression))
        isOpen = true;
      if (ts.isIdentifier(node) && node.text === 'Reflect') isOpen = true;
      if (
        ts.isPropertyAccessExpression(node) &&
        ((ts.isIdentifier(node.expression) &&
          node.expression.text === 'Object' &&
          LISTS_MEMBERS.test(node.name.text)) ||
          node.name.text === '__proto__' ||
          node.name.text === 'prototype')
      )
        isOpen = true;
      ts.forEachChild(node, (child) => visit(child, inside));
    };
    visit(source, undefined);
  }
  const top = (cls: ts.Node): ts.Node => {
    let at = cls;
    for (let i = 0; i < 50 && parents.has(at); i++) at = parents.get(at) ?? at;
    return at;
  };
  const families = new Set([...handedOut].map(top));
  const left = unnamed(
    candidates.filter((c) => {
      const cls = soft.get(c.node);
      return cls === undefined || !(isOpen || families.has(top(cls)));
    }),
    mentions,
  );
  if (left.size === 0) return left;
  const { words, blind } = aside();
  if (blind) return new Set();
  const names = new Map(candidates.map((c) => [c.node, c.name]));
  return new Set([...left].filter((node) => !words.has(names.get(node) ?? '')));
}

/** Ways to call what is private from outside of its class: nobody can say which class they mean. */
const REACHES_ANY_PHP =
  /\bReflection\w*\b|\bsetAccessible\b|\bClosure::bind\b|->\s*(?:bindTo|call)\s*\(|\beval\s*\(|\bcreate_function\b/i;
/**
 * A name that the code computes where a private method can be called: a computed call or member, a
 * callable that is not a written name, a function that takes a callable and is given something else,
 * `__call`, a variable class or variable.
 */
const COMPUTED_PHP =
  /->\s*\{|->\s*\$\w+|::\s*\{|::\s*\$\w+\s*\(|(?:\[|\barray\s*\()\s*(?:\$\w+|new\s+\w+(?:\(\))?|[\w\\]+::class|__CLASS__)\s*,(?!\s*['"]\w+['"]\s*[\])])|['"][^'"\n]*::\{?\$|::['"]\s*\.|\b(?:call_user_func(?:_array)?|is_callable|method_exists|get_class_methods|array_map|register_shutdown_function)\s*\((?!\s*(?:\[\s*\$this\s*,\s*['"]\w+['"]\s*\]|['"]\w+['"]\s*[,)]|function\b|fn\b|static\s+f))|\bfunction\s+__(?:call|callStatic|get|invoke)\b|\bClosure::fromCallable\b|\$\$|\bnew\s+\$|\bstatic::\$\w+\s*\(/i;

/** Before a method: an attribute, or a comment with an annotation that is more than documentation. */
const MARKED_PHP =
  /(?:#\[[^\n]*\]|\/\*\*(?:(?!\*\/)[\s\S])*@(?!(?:param|return|throws|var|see|since|deprecated|internal|todo|phpstan-\w+|psalm-\w+|template|inheritDoc|author|link|example|api|uses|used-by|suppress\w*|SuppressWarnings|codeCoverageIgnore\w*|noinspection)\b)[\w\\]+(?:(?!\*\/)[\s\S])*\*\/)\s*(?:(?:final|static|abstract|private)\s+)*$/;

/** Private methods of PHP that nothing in the project could reach. */
export function unusedPhpMethods(
  files: readonly { file: string; text: string; tree: PhpFile }[],
  aside: () => Aside = NO_ASIDE,
): Set<PhpClassMember> {
  if (files.some((f) => REACHES_ANY_PHP.test(f.text))) return new Set();
  const candidates: Candidate<PhpClassMember>[] = [];
  const mentions: Mention[] = [];
  /** Traits that each file declares. */
  const traitsOf = new Map<string, string[]>();
  for (const { file, text, tree } of files) {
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
    traitsOf.set(
      file,
      classes.filter((c) => c.classKind === 'trait').map((c) => c.name),
    );
    const own = new Set<number>();
    for (const cls of classes)
      for (const m of cls.members) {
        if (m.member !== 'method' || !m.body || m.visibility !== 'private') continue;
        if (m.name.startsWith('__')) continue;
        // an attribute or an annotation is read by reflection of a framework
        if (MARKED_PHP.test(text.slice(Math.max(0, m.start - 600), m.start))) continue;
        candidates.push({
          node: m,
          name: m.name.toLowerCase(),
          file,
          from: m.start,
          to: m.end,
          // a trait of the class, or the class that uses the trait, names it from another file
          isShared: true,
        });
        // the name in the declaration is the first identifier of this name in the method
        const at = text.slice(m.start, m.end).search(new RegExp(`\\b${m.name}\\b`));
        own.add(m.start + Math.max(at, 0));
      }
    let tokens: ReturnType<typeof tokenize>;
    try {
      tokens = tokenize(text);
    } catch {
      return new Set();
    }
    for (const t of tokens) {
      if (t.k === 'id' && !own.has(t.s)) mentions.push({ name: t.lc, file, at: t.s });
      if (t.k !== 'str') continue;
      for (const [word] of text.slice(t.s, t.e).matchAll(WORD))
        mentions.push({ name: word.toLowerCase(), file, at: t.s });
    }
  }
  // a computed name opens its file; with a trait in the play also the files on the other side of `use`
  const open = new Set(files.filter((f) => COMPUTED_PHP.test(f.text)).map((f) => f.file));
  const names = (file: string): boolean =>
    files.some(
      (f) =>
        open.has(f.file) &&
        f.file !== file &&
        ((traitsOf.get(file) ?? []).some((t) => new RegExp(`\\b${t}\\b`, 'i').test(f.text)) ||
          (traitsOf.get(f.file) ?? []).some((t) =>
            new RegExp(`\\b${t}\\b`, 'i').test(files.find((x) => x.file === file)?.text ?? ''),
          )),
    );
  for (let changed = true; changed;) {
    changed = false;
    for (const f of files)
      if (!open.has(f.file) && names(f.file)) {
        open.add(f.file);
        changed = true;
      }
  }
  const left = unnamed(
    candidates.filter((c) => !open.has(c.file)),
    mentions,
  );
  if (left.size === 0) return left;
  const { words, blind } = aside();
  if (blind) return new Set();
  return new Set([...left].filter((m) => !words.has(m.name.toLowerCase())));
}
