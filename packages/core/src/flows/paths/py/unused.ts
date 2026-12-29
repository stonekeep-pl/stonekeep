/**
 * Functions of Python that nothing in the project could reach. Python has no `private` and no `export`:
 * every function of a module can be imported, so only a name that begins with an underscore (`_wyslij`,
 * `__policz`) says "nobody outside calls this", and only such functions and methods are judged. A name with
 * two underscores at both ends (`__init__`, `__str__`) is called by Python itself and is always in use.
 *
 * The underscore is a habit and closes nothing, so the burden of proof is on this rule, as in `../unused.ts`.
 * A function counts as unreached only when all of this holds:
 *
 * - its name stands nowhere in the project: not in a Python file (an identifier, a text, a comment), not in
 *   a template, a file of settings or a test;
 * - no file of the project reaches names by a text made at run time (`getattr`, `dir`, `vars`,
 *   `globals()`, `__dict__`, `methodcaller`, `inspect`, `sys.modules`, `eval`): no type says which object
 *   such a call is made on;
 * - it has no decorator, and a method stands in a class without a decorator, without a metaclass and with
 *   bases of the project only, each of them as closed: a base from a package calls the hooks it knows;
 * - its module does not compute `__all__`;
 * - every file of the project could be read.
 */
import { NO_ASIDE, unnamed, type Aside, type Candidate, type Mention } from '../unused.js';
import type { PyClass, PyDef, PyFile, PyStmt } from './ast.js';

/** A name the code computes: no type says of which object, so every private name may be meant. */
const COMPUTED =
  /\b(?:getattr|setattr|hasattr|delattr|dir|globals|locals|vars|eval|exec|compile|methodcaller|attrgetter|__import__|import_module)\s*\(|__dict__|__getattr(?:ibute)?__|__class__|__mro__|__subclasses__|__dir__|__slots__|\binspect\b|\bimportlib\b|\bsys\.modules\b|\bpkgutil\b|\boperator\b|\bcopyreg\b/;
/** `__all__` that is more than a list of written names. */
const COMPUTED_ALL = /\b__all__\b(?!\s*=\s*[[(]\s*(?:(?:'\w*'|"\w*")\s*,?\s*)*[\])]\s*(?:#.*)?$)/m;
const PRIVATE = /^_(?!_\w*__$)\w+$/;
const WORD = /\b_\w+\b/g;

export function unusedPython(
  files: readonly { file: string; text: string; tree: PyFile }[],
  aside: () => Aside = NO_ASIDE,
): Set<PyDef> {
  if (files.some((f) => COMPUTED.test(f.text))) return new Set();
  const candidates: Candidate<PyDef>[] = [];
  const own = new Set<string>();
  /** Classes by name, and whether something outside of the project may call into them. */
  const classes = new Map<string, PyClass[]>();
  const classOf = new Map<PyDef, PyClass>();
  const openFiles = new Set<string>();
  for (const { file, text, tree } of files) {
    if (COMPUTED_ALL.test(text)) openFiles.add(file);
    const add = (node: PyDef, cls: PyClass | undefined): void => {
      if (!PRIVATE.test(node.name) || node.decorators.length > 0) return;
      candidates.push({
        node,
        name: node.name,
        file,
        from: node.start,
        to: node.end,
        isShared: true,
      });
      own.add(`${file}\u0000${node.nameSpan.start}`);
      if (cls) classOf.set(node, cls);
    };
    const visit = (body: readonly PyStmt[], cls: PyClass | undefined, depth: number): void => {
      if (depth > 40) return;
      for (const s of body) {
        if (s.kind === 'def') add(s, cls);
        else if (s.kind === 'class') {
          classes.set(s.name, [...(classes.get(s.name) ?? []), s]);
          visit(s.body, s, depth + 1);
        } else if (s.kind === 'if') {
          visit(s.body, cls, depth + 1);
          visit(s.orelse, cls, depth + 1);
        } else if (s.kind === 'try') {
          visit(s.body, cls, depth + 1);
          for (const h of s.handlers) visit(h.body, cls, depth + 1);
          visit(s.orelse, cls, depth + 1);
        }
      }
    };
    visit(tree.body, undefined, 0);
  }
  if (candidates.length === 0) return new Set();
  const names = new Set(candidates.map((c) => c.name));
  const mentions: Mention[] = [];
  for (const { file, text } of files)
    for (const m of text.matchAll(WORD)) {
      const [name] = m;
      // `self.__policz` is written as it is declared; Python's own longer name for it is never written
      if (names.has(name) && !own.has(`${file}\u0000${m.index}`))
        mentions.push({ name, file, at: m.index });
    }
  /** A class into which only code of the project calls: no decorator, no metaclass, no base of a package. */
  const closed = new Map<PyClass, boolean>();
  const isClosed = (cls: PyClass, depth = 0): boolean => {
    const known = closed.get(cls);
    if (known !== undefined) return known;
    closed.set(cls, false);
    const is =
      depth < 30 &&
      cls.decorators.length === 0 &&
      cls.bases.every((b) => {
        if (b.name !== undefined || b.star !== undefined) return false;
        if (b.value.kind !== 'name') return false;
        if (b.value.name === 'object') return true;
        const bases = classes.get(b.value.name) ?? [];
        return bases.length > 0 && bases.every((x) => isClosed(x, depth + 1));
      });
    closed.set(cls, is);
    return is;
  };
  const isOpen = (c: Candidate<PyDef>): boolean => {
    if (openFiles.has(c.file)) return true;
    const cls = classOf.get(c.node);
    return cls !== undefined && !isClosed(cls);
  };
  const left = unnamed(
    candidates.filter((c) => !isOpen(c)),
    mentions,
  );
  if (left.size === 0) return left;
  const { words, blind } = aside();
  if (blind) return new Set();
  return new Set([...left].filter((d) => !words.has(d.name)));
}
