/**
 * Which name of a Python file means what: a function, a class or a variable of this or of another file of
 * the project, or something of a package. Decided from the text of the imports alone; nothing is run and no
 * installed package is looked at.
 */
import type { PyClass, PyDef, PyExpr, PyStmt } from './ast.js';

/** Prefix of a Python package in the values of the engine, so that `requests` is never the one of npm. */
export const PY = 'py:';

export type Top =
  | { k: 'def'; node: PyDef }
  | { k: 'class'; id: string; node: PyClass }
  | { k: 'var'; value?: PyExpr | undefined; count: number }
  /** `import a.b` binds `a` (no `name`), `from a.b import c` binds `c`. */
  | { k: 'import'; level: number; module: string; name?: string | undefined };

export type Ref =
  | { k: 'mod'; file: string }
  /** A folder of modules without a file of its own. */
  | { k: 'pkg'; dir: string }
  | { k: 'sym'; file: string; name: string }
  | { k: 'cls'; id: string }
  | { k: 'ext'; module: string; path: string[] };

export interface ModuleNames {
  file: string;
  top: Map<string, Top>;
  stars: { level: number; module: string }[];
}

/** Names that are never a file of the project, whatever lies beside the importing file. */
const NOT_OWN = new Set(
  [
    'os sys re json csv io logging datetime time math random typing collections itertools functools',
    'pathlib subprocess shutil tempfile email smtplib ssl socket http urllib uuid hashlib hmac base64',
    'secrets decimal dataclasses enum abc contextlib asyncio threading multiprocessing queue copy pickle',
    'sqlite3 argparse traceback warnings unittest string textwrap struct zipfile gzip tarfile glob',
    'fnmatch html xml configparser getpass platform signal types operator statistics locale gettext',
    'calendar pprint inspect importlib builtins zoneinfo concurrent imaplib poplib ftplib mimetypes',
    'django rest_framework flask fastapi starlette pydantic sqlalchemy sqlmodel alembic requests httpx',
    'aiohttp urllib3 boto3 botocore openai anthropic celery redis psycopg psycopg2 pymysql MySQLdb mysql',
    'asyncpg aiomysql aiosqlite pandas numpy jinja2 stripe twilio sendgrid sentry_sdk loguru structlog',
    'yaml dotenv decouple marshmallow wtforms flask_sqlalchemy flask_wtf flask_mail flask_login jwt',
    'passlib bcrypt cryptography pytest google mistralai cohere groq ollama langchain langchain_openai',
    'langchain_anthropic langchain_community langchain_core litellm posthog mixpanel segment',
  ]
    .join(' ')
    .split(' '),
);

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const join = (dir: string, rest: string): string => (dir === '' ? rest : `${dir}/${rest}`);

export class PyProject {
  private readonly modules = new Map<string, ModuleNames>();
  private readonly dirs = new Set<string>();
  private readonly resolved = new Map<string, Ref | null>();

  /** `all`: every Python file of the project, also one that could not be read. */
  constructor(private readonly all: ReadonlySet<string>) {
    for (const file of all)
      for (let dir = folderOf(file); dir !== ''; dir = folderOf(dir)) this.dirs.add(dir);
  }

  add(names: ModuleNames): void {
    this.modules.set(names.file, names);
  }

  names(file: string): ModuleNames | undefined {
    return this.modules.get(file);
  }

  private at(path: string): Ref | undefined {
    if (this.all.has(`${path}.py`)) return { k: 'mod', file: `${path}.py` };
    if (this.all.has(`${path}/__init__.py`)) return { k: 'mod', file: `${path}/__init__.py` };
    return this.dirs.has(path) ? { k: 'pkg', dir: path } : undefined;
  }

  /** The module that a file means by this name. `ext`: a package; nothing: a file that is not here. */
  module(from: string, level: number, dotted: string): Ref | 'ext' | undefined {
    const parts = dotted === '' ? [] : dotted.split('.');
    if (level > 0) {
      let dir = folderOf(from);
      for (let i = 1; i < level; i++) dir = folderOf(dir);
      if (parts.length === 0) return this.at(dir) ?? { k: 'pkg', dir };
      return this.at(join(dir, parts.join('/')));
    }
    if (parts.length === 0 || NOT_OWN.has(parts[0] ?? '')) return 'ext';
    const path = parts.join('/');
    for (let dir = folderOf(from); ; dir = folderOf(dir)) {
      const found = this.at(join(dir, path));
      if (found) return found;
      if (dir === '') return 'ext';
    }
  }

  /** What a name at the top of a file is. */
  top(file: string, name: string, depth = 0): Ref | undefined {
    const key = `${file}\u0000${name}`;
    const known = this.resolved.get(key);
    if (known !== undefined) return known ?? undefined;
    if (depth > 12) return undefined;
    const found = this.findTop(file, name, depth);
    this.resolved.set(key, found ?? null);
    return found;
  }

  private findTop(file: string, name: string, depth: number): Ref | undefined {
    const names = this.modules.get(file);
    if (!names) return undefined;
    const top = names.top.get(name);
    if (top) {
      if (top.k === 'def' || top.k === 'var') return { k: 'sym', file, name };
      if (top.k === 'class') return { k: 'cls', id: top.id };
      return this.imported(file, top, depth);
    }
    for (const star of names.stars) {
      const from = this.module(file, star.level, star.module);
      if (from === 'ext' || from?.k !== 'mod') continue;
      const found = this.top(from.file, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  imported(file: string, imp: Extract<Top, { k: 'import' }>, depth = 0): Ref | undefined {
    const from = this.module(file, imp.level, imp.module);
    if (imp.name === undefined)
      return from === 'ext' ? { k: 'ext', module: PY + imp.module, path: [] } : from;
    if (from === 'ext') return { k: 'ext', module: PY + imp.module, path: [imp.name] };
    if (from === undefined) return undefined;
    return this.member(from, imp.name, depth + 1);
  }

  /** `module.name`: what the module declares under it, or the module below it. */
  member(of: Ref, name: string, depth = 0): Ref | undefined {
    if (of.k === 'ext') return { k: 'ext', module: of.module, path: [...of.path, name] };
    if (of.k === 'pkg') return this.at(join(of.dir, name));
    if (of.k !== 'mod') return undefined;
    const own = this.top(of.file, name, depth);
    if (own) return own;
    if (of.file.endsWith('/__init__.py') || of.file === '__init__.py') {
      const below = this.at(join(folderOf(of.file), name));
      if (below) return below;
    }
    return { k: 'sym', file: of.file, name };
  }

  /** The star imports of a file that lead to packages: a name nobody declares may come from the first. */
  starPackage(file: string): string | undefined {
    for (const star of this.modules.get(file)?.stars ?? [])
      if (this.module(file, star.level, star.module) === 'ext') return PY + star.module;
    return undefined;
  }
}

/** The names that the top level of a file declares, also inside `if` and `try`. */
export function topNames(file: string, body: readonly PyStmt[]): ModuleNames {
  const top = new Map<string, Top>();
  const stars: ModuleNames['stars'] = [];
  const variable = (name: string, value?: PyExpr): void => {
    const old = top.get(name);
    if (old === undefined) top.set(name, { k: 'var', value, count: 1 });
    else if (old.k === 'var') {
      old.count++;
      old.value = undefined;
    }
  };
  const targets = (e: PyExpr, value?: PyExpr): void => {
    if (e.kind === 'name') variable(e.name, value);
    else if (e.kind === 'tuple' || e.kind === 'list') for (const x of e.items) targets(x);
    else if (e.kind === 'starred') targets(e.expr);
  };
  const visit = (stmts: readonly PyStmt[]): void => {
    for (const s of stmts)
      switch (s.kind) {
        case 'def':
          top.set(s.name, { k: 'def', node: s });
          break;
        case 'class':
          top.set(s.name, { k: 'class', id: `${file}#class${s.start}`, node: s });
          break;
        case 'assign':
          for (const t of s.targets)
            targets(t, s.targets.length === 1 ? (s.value ?? undefined) : undefined);
          break;
        case 'augassign':
          targets(s.target);
          break;
        case 'import':
          for (const n of s.names) {
            const bound = n.alias ?? n.module.split('.')[0] ?? n.module;
            const module = n.alias === null ? bound : n.module;
            if (top.get(bound)?.k !== 'import') top.set(bound, { k: 'import', level: 0, module });
          }
          break;
        case 'from':
          if (s.names === '*') stars.push({ level: s.level, module: s.module });
          else
            for (const n of s.names) {
              const bound = n.alias ?? n.name;
              if (top.get(bound)?.k !== 'import')
                top.set(bound, { k: 'import', level: s.level, module: s.module, name: n.name });
            }
          break;
        case 'if':
        case 'while':
          visit(s.body);
          visit(s.orelse);
          break;
        case 'for':
          targets(s.target);
          visit(s.body);
          visit(s.orelse);
          break;
        case 'with':
          for (const item of s.items) if (item.target) targets(item.target);
          visit(s.body);
          break;
        case 'try':
          visit(s.body);
          for (const h of s.handlers) visit(h.body);
          visit(s.orelse);
          visit(s.finalbody);
          break;
        default:
          break;
      }
  };
  visit(body);
  return { file, top, stars };
}
