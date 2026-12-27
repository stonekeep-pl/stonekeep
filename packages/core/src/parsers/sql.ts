import {
  LineIndex,
  findMatching,
  maskSql,
  naturalCompare,
  splitTopLevel,
  type Segment,
} from '../text.js';
import { TimeUp, tick } from '../time-limit.js';
import { withComment, type NotChecked, type SchemaField } from '../types.js';
import {
  describeDefinitions,
  followsDirectly,
  isSame,
  mayBeSame,
  placeOf,
  type Place,
  type Scope,
} from './history.js';
import { parts, readSelect, type Selected } from './select.js';
import {
  angleType,
  extendedProperty,
  hasPathsInBackticks,
  NOT_A_TYPE,
  OTHER_NO_COLUMNS,
  OTHER_TERMINATOR,
  quotedTable,
  SET_DESCRIPTION,
  splitItems,
  structFields,
} from './sql-other.js';

/**
 * Set only in the build of the page `podglad.html` (packages/site/podglad/buduj.mjs), which has no room for the
 * SQL of servers other than PostgreSQL, MySQL and MariaDB (`sql-other.ts`). The program reads all of it.
 */
declare const STONEKEEP_PAGE: true | undefined;

export interface SourceFile {
  /** POSIX path relative to the scan root. */
  path: string;
  content: string;
  /** Where the file stands in the order of the run, when that is not where its path would put it. */
  order?: string;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\x60[^\x60]+\x60|\[[^\]]+\]|#{0,2}[\p{L}_][\p{L}\p{N}_$#]*)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;

/** Everything behind the name is read by `createTable`. */
const CREATE_TABLE = new RegExp(
  String.raw`^create\s+(?:or\s+replace\s+)?((?:(?:global|local|temporary|temp|unlogged|external|foreign|transient|column|virtual)\s+)*)table\s+(if\s+not\s+exists\s+)?(${QNAME})\s*([\s\S]*)$`,
  'iu',
);
/** Any other statement that should have created a table. */
const CREATES_TABLE = /^create\s+(?:\w+\s+){0,4}table\b(?!\s*space)/i;
const CREATE_VIEW = new RegExp(
  String.raw`^create\s+(?:or\s+(?:replace|alter)\s+)?(?:(?:algorithm|definer|security|sql|temp|temporary|recursive|force|secure|invoker)\b[^(]{0,200}?)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?(${QNAME})\s*([\s\S]*)$`,
  'iu',
);
const CREATE_TYPE = new RegExp(
  String.raw`^create\s+(?:or\s+replace\s+)?type\s+(${QNAME})\s+(?:as|is)\s*(?:object\s*|table\s*)?\(`,
  'iu',
);
const COMMENT_ON_COLUMN = new RegExp(
  String.raw`^comment\s+on\s+column\s+(${IDENT}(?:\s*\.\s*${IDENT}){1,3})\s+is\s+[en]?'`,
  'iu',
);
const RENAME_TABLES = /^rename\s+tables?\s+([\s\S]+)$/i;
const RENAME_PAIR = new RegExp(String.raw`^(${QNAME})\s+to\s+(${QNAME})$`, 'iu');
const SP_RENAME =
  /\bsp_rename\s+(?:@objname\s*=\s*)?n?'([^']+)'\s*,\s*(?:@newname\s*=\s*)?n?'([^']+)'(?:\s*,\s*(?:@objtype\s*=\s*)?n?'(\w+)')?/i;
const DROP_VIEW =
  /^drop\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?\s*$/i;
const PARTITION_OF = new RegExp(String.raw`^partition\s+of\s+(${QNAME})`, 'iu');
/** `LIKE a`, `CLONE a`, `OF type`, `AS TABLE a`: all columns come from one place. */
const SAME_AS = new RegExp(String.raw`^(?:like|clone|of|as\s+table)\s+(${QNAME})`, 'iu');
const LEADING_IDENT = new RegExp(String.raw`^${IDENT}`, 'u');
/** `INHERITS (parent)` behind the column list. */
const INHERITS = /^\s*inherits\s*\(([^)]*)\)/i;
const IS_QUERY = /^(?:as\s+)?\(*\s*(?:with|select)\b/i;
/** Statements that define no column. Anything else is counted as not understood. */
const NO_COLUMNS =
  /^(?:insert|update|delete|replace|merge|select|with|values|set|reset|show|explain|grant|revoke|deny|begin|commit|rollback|start|savepoint|release|end|if|elsif|else|while|return|raise|perform|call|exec|execute|do|declare|prepare|deallocate|print|use|lock|unlock|copy|load|truncate|analyze|vacuum|optimize|cluster|reindex|refresh|notify|listen|comment|security|language|pragma|attach|detach|flush|checkpoint|discard|import|purge|spool|prompt|exit|quit|whenever|define|when|alter\s+(?!table)|drop\s+(?!table|view|materialized)|create\s+(?:or\s+(?:replace|alter)\s+)?(?!(?:\w+\s+){0,3}(?:table|view)\b)(?:\S+\s+){0,3}?(?:index|sequence|trigger|function|procedure|proc|extension|schema|database|role|user|login|policy|publication|subscription|server|foreign|aggregate|operator|cast|collation|conversion|language|rule|statistics|tablespace|text|event|synonym|package|access|group|resource|queue|type|domain|assembly|certificate|partition|xml|credential|profile))\b|^[^\p{L}]*$/iu;
/** Actions of ALTER TABLE that change no column. */
const NO_COLUMN_CHANGE =
  /^(?:add\s+(?:constraint|primary|foreign|unique|check|index|key|fulltext|spatial|partition|period|exclude|clustered)|drop\s+(?:constraint|primary|foreign|index|key|check|partition|period|default)|rename\s+(?:constraint|index|key|partition)|alter\s+(?:constraint|index|partition)|alter\s+(?:column\s+)?\S+\s+(?:set|drop|restart|add|reset)|with\s+(?:no)?check|(?:no)?check|owner|enable|disable|force|no|set|reset|cluster|validate|attach|detach|replica|engine|auto_increment|convert|default|character|charset|collate|row_format|comment|order|algorithm|lock|not\s+of|rebuild|switch|discard|import|tablespace|stats_\w+|avg_row_length|checksum|pack_keys|key_block_size|max_rows|min_rows|partition|reorganize|truncate|coalesce|exchange|remove|read|parallel|logging|nologging|move|shrink|insert_method|union|delay_key_write|with|without|depends|access)\b/i;
const CHANGE_TYPE = new RegExp(
  String.raw`^(?:alter\s+(?:column\s+)?(${IDENT})\s+(?:set\s+data\s+)?type\s+|alter\s+column\s+(${IDENT})\s+|modify\s+(?:column\s+)?(${IDENT})\s+)([\s\S]+)$`,
  'iu',
);
const INHERIT = new RegExp(String.raw`^inherit\s+(${QNAME})$`, 'iu');
/** `LIKE original [INCLUDING ...]` inside a column list (PostgreSQL). */
const LIKE_ITEM = new RegExp(String.raw`^like\s+(${QNAME})`, 'iu');
/** `ADD [COLUMN] (a int, b text)`: several columns in one action (MySQL, Oracle). */
const ADD_GROUP = /^add\s*(?:column\s*)?\(/i;
/** Where a new DDL statement starts, used to split statements that have no `;` between them. */
const STATEMENT_START =
  /(?:create\s+(?:or\s+replace\s+)?(?:(?:global|local|temporary|temp|unlogged|external|foreign|virtual|materialized)\s+)*(?:table|view|type)|alter\s+table|drop\s+(?:table|view)|rename\s+table|exec\s+sp_rename|comment\s+on)\s/iy;
/** T-SQL batch separator on a line of its own. */
const GO_LINE = /^[ \t]*go[ \t]*\r?$/i;
const ALTER_TABLE = new RegExp(
  String.raw`^alter\s+(?:foreign\s+|external\s+)?table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QNAME})(?:\s*\*)?\s+([\s\S]*)$`,
  'iu',
);
const DROP_TABLE = /^drop\s+table\s+(if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?\s*$/i;
const ADD_COLUMN = new RegExp(
  String.raw`^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(${IDENT})(?:\s+([\s\S]*))?$`,
  'iu',
);
const DROP_COLUMN = new RegExp(
  String.raw`^drop\s+(?:column\s+)?(?:if\s+exists\s+)?(${IDENT})`,
  'iu',
);
const RENAME_COLUMN = new RegExp(
  String.raw`^rename\s+(?:column\s+)?(${IDENT})\s+to\s+(${IDENT})`,
  'iu',
);
const CHANGE_COLUMN = new RegExp(
  String.raw`^change\s+(?:column\s+)?(${IDENT})\s+(${IDENT})(?:\s+([\s\S]*))?$`,
  'iu',
);
const RENAME_TABLE = new RegExp(String.raw`^rename\s+to\s+(${QNAME})`, 'iu');
const COLUMN_DEF = new RegExp(String.raw`^(${IDENT})(?:\s+([\s\S]*))?$`, 'u');

const REFERENCES = new RegExp(String.raw`\breferences\s+(${QNAME})`, 'iu');
const KEY_COLUMNS = /\b((?:primary|foreign)\s+key)\b[^()]*\(([^()]*)\)/i;
/** Reserved words: unquoted at the start of a line they always begin a table constraint. */
const CONSTRAINT_WORDS = new Set(['constraint', 'primary', 'foreign', 'unique', 'check', 'like']);
/** Words that begin an index or a constraint, and are also legal column names (PostgreSQL, SQLite). */
const INDEX_WORDS = new Set(['key', 'index', 'fulltext', 'spatial', 'exclude']);
/**
 * What follows such a word when it begins an index: an optional name and a list of columns.
 * `varchar(10)`, `varchar(max)`, `enum('a')` and `geometry(Point)` look like one and are types.
 */
const INDEX_REST = new RegExp(
  String.raw`^(?:(?:key|index)\b\s*)?(?!(?:geometry|geography|nullable|lowcardinality|array)\s*\()(?:${IDENT}(?:\s+|(?=\()))?(?:(?:using\s+\w+|unique|clustered|nonclustered|columnstore)\s*)*\(\s*(?!\d|'|max\s*\))`,
  'iu',
);
/** Is this line of a table an index or a constraint, not a column? `name` as written, `rest` behind it. */
function isConstraint(name: string, rest = ''): boolean {
  if (isQuoted(name)) return false;
  const word = name.toLowerCase();
  if (word === 'period') return /^for\b/i.test(rest);
  return CONSTRAINT_WORDS.has(word) || (INDEX_WORDS.has(word) && INDEX_REST.test(rest));
}
/** `DROP KEY k` names an index. `DROP COLUMN key` and `DROP key` name a column. */
function dropsConstraint(name: string, action: string): boolean {
  if (isQuoted(name) || /^drop\s+column\b/i.test(action)) return false;
  const word = name.toLowerCase();
  const rest = action.slice(action.toLowerCase().indexOf(word) + word.length).trim();
  return (
    CONSTRAINT_WORDS.has(word) ||
    ((INDEX_WORDS.has(word) || word === 'period') && !/^(?:cascade|restrict)?$/i.test(rest))
  );
}

/** The word after blanks that ends the type of a column. Sticky: tried at one place only. */
const TYPE_TERMINATOR =
  /(?:not\b|null\b|default\b|primary\b|references\b|unique\b|check\b|constraint\b|collate\b|generated\b|auto_increment\b|autoincrement\b|comment\b|on\b|identity\b|as\b|invisible\b|encoding\b|masked\b|encrypted\b|sparse\b|virtual\b|stored\b|after\b|first\b)/iy;

/**
 * Where the type ends: at the first run of blanks that one of the words above follows. One pass over
 * the runs of blanks. `rest.split(/\s+(?:word)/)` gave the same cut and tried every blank of a run as a
 * start, which took minutes on a megabyte of blanks (the place of a long comment in the masked text).
 */
function typeEnd(rest: string): number {
  const blanks = /\s+/g;
  for (let run = blanks.exec(rest); run; run = blanks.exec(rest)) {
    TYPE_TERMINATOR.lastIndex = blanks.lastIndex;
    if (TYPE_TERMINATOR.test(rest)) return run.index;
    if (typeof STONEKEEP_PAGE === 'undefined') {
      OTHER_TERMINATOR.lastIndex = blanks.lastIndex;
      if (OTHER_TERMINATOR.test(rest)) return run.index;
    }
  }
  return rest.length;
}

function unquote(ident: string): string {
  const first = ident[0];
  if (first === '"') return ident.slice(1, -1).replace(/""/g, '"');
  if (first === '`' || first === '[') return ident.slice(1, -1);
  return ident;
}

function isQuoted(ident: string): boolean {
  return ident[0] === '"' || ident[0] === '`' || ident[0] === '[';
}

/** `USE shop`, and the line `\\connect shop` of a psql script. */
const USE_DATABASE = new RegExp(String.raw`^(?:use|\\c(?:onnect)?)\s+(${IDENT})`, 'iu');
const SEARCH_PATH = new RegExp(
  String.raw`^set\s+(?:session\s+|local\s+)?search_path\s*(?:=|to)\s*(${IDENT})`,
  'iu',
);
const OR_REPLACE = /^create\s+or\s+replace\b/i;

/** The file has paths of BigQuery inside backticks (`sql-other.ts`): `\`project.dataset.table\``. */
let pathsInBackticks = false;
/** On the page `podglad.html` this is `parts` itself: nothing of the paths of BigQuery is carried there. */
const pathOf: (qname: string) => string[] =
  typeof STONEKEEP_PAGE === 'undefined'
    ? (qname) =>
        pathsInBackticks && qname.includes('`')
          ? (qname.match(new RegExp(IDENT, 'gu')) ?? [qname]).flatMap((ident) =>
              ident.startsWith('`') ? ident.slice(1, -1).split('.') : parts(ident),
            )
          : parts(qname)
    : parts;

/** `shop.public."Users"` after `USE other` -> database `shop`, schema `public` */
function scopeOf(qname: string, current: Scope): Scope {
  const before = pathOf(qname)
    .slice(0, -1)
    .map((p) => p.toLowerCase());
  const schema = before.at(-1) ?? current.schema;
  const database = before.length > 1 ? before[0] : current.database;
  return { database, schema };
}

/** `public."Users"` -> `Users` */
function tableName(qname: string): string {
  return pathOf(qname).at(-1) ?? qname;
}

const quoted = (path: readonly string[]): string => path.map((p) => `"${p}"`).join('.');

/** MySQL and Snowflake: `name text COMMENT '...'`. */
const COMMENT = /\bcomment\s*=?\s*'( *)'/i;
/** BigQuery: `name STRING OPTIONS(description='...')`. */
const DESCRIPTION = /\boptions\s*\([^()']*?\bdescription\s*=\s*'( *)'/i;

function columnType(rest: string | undefined): string | undefined {
  if (rest === undefined) return undefined;
  // `wiek AS (...)`: a computed column has no type of its own
  if (/^(?:generated|as)\b/i.test(rest)) return undefined;
  const type = rest.slice(0, typeEnd(rest)).trim();
  return type.length === 0 ? undefined : type;
}

/**
 * Split masked SQL into statements. Besides `;`, a statement also ends where a new
 * CREATE/ALTER/DROP TABLE starts at the beginning of a line outside brackets, or at a T-SQL `GO`
 * line. Without this, a script that has no semicolons would yield only its first table.
 */
function splitStatements(masked: string): Segment[] {
  const out: Segment[] = [];
  for (const stmt of splitTopLevel(masked, ';')) {
    const text = stmt.text;
    const cuts: number[] = [];
    let depth = 0;
    let lineStart = true;
    let i = 0;
    while (i < text.length) {
      const ch = text.charAt(i);
      if (lineStart && depth === 0 && ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
        const eol = text.indexOf('\n', i);
        const line = text.slice(i, eol === -1 ? text.length : eol);
        if (GO_LINE.test(line)) {
          // blank the separator out of both neighbours by cutting on each side of it
          cuts.push(i, i + line.length);
          i += line.length;
          continue;
        }
        STATEMENT_START.lastIndex = i;
        if (i > 0 && STATEMENT_START.test(text)) cuts.push(i);
      }
      if (ch === '\n') lineStart = true;
      else if (ch !== ' ' && ch !== '\t' && ch !== '\r') lineStart = false;
      if (ch === '"' || ch === "'" || ch === '`') {
        const close = text.indexOf(ch, i + 1);
        i = close === -1 ? text.length : close + 1;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      i++;
    }
    let from = 0;
    for (const cut of [...cuts, text.length]) {
      const raw = text.slice(from, cut);
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed.length > 0 && !GO_LINE.test(trimmed))
        out.push({ text: trimmed, offset: stmt.offset + from + lead });
      from = cut;
    }
  }
  return out;
}

interface ColumnState {
  name: string;
  /** The column this field is a part of: `adres` for `adres.ulica` of a STRUCT. */
  under?: string;
  rawType: string | undefined;
  file: string;
  line: number;
  comment?: string | undefined;
  references?: string | undefined;
  primaryKey?: true | undefined;
  /** A view only repeats this column of a table that was read. */
  repeated?: true;
}

interface TableState {
  name: string;
  kind: 'table' | 'view' | 'type';
  columns: Map<string, ColumnState>;
  place: Place;
  scope: Scope;
  /** Only ALTER statements were seen so far. */
  notCreated?: true;
  /** Some column is a STRUCT with its fields listed below it. Without it nothing is looked for below a column. */
  structs?: true;
}

/**
 * Replay SQL DDL across migration files (natural path order) and return the
 * resulting columns. Supports CREATE TABLE with a column list, LIKE, INHERITS, OF, AS SELECT and
 * PARTITION OF; ALTER TABLE ADD/DROP/RENAME/CHANGE/MODIFY; RENAME and DROP TABLE; views, composite
 * types and column comments. DML is ignored and string literal contents are masked before parsing.
 *
 * One name may stand for several tables: two projects in one repository, or a snapshot next to the
 * migrations. `history.ts` holds the rule that tells them from the next step of one database. All
 * definitions are returned, and `note` says where a person should look. A note is no failure:
 * nothing was lost.
 *
 * `report` receives problems that mean part of a file could not be read (the message holds the
 * file path and line only). A file that fails is reported and the other files are still replayed.
 *
 * `skipped` receives what was seen and not read, where no column is known to be missing: code that
 * runs later, views over unknown tables, statements in a dialect nobody knows here.
 */
/** `numeric(10, 2)` and `numeric(10,2)` are one type. */
const plainType = (type: string): string =>
  type
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s*\)/g, ')')
    .trim();

/** `public."Plec_t"` and `plec_t` are one name. */
const bareName = (type: string): string =>
  (type.split('.').pop() ?? type)
    .replace(/["`[\]]/g, '')
    .trim()
    .toLowerCase();

/**
 * Enums and domains of PostgreSQL, by name: what a column of such a type holds. The last definition counts,
 * as in the files of a migration. Comments and strings are masked first.
 */
function typesOfProject(files: readonly SourceFile[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const file of files) {
    const text = maskSql(file.content);
    for (const m of text.matchAll(/\bcreate\s+type\s+([\w."]+)\s+as\s+enum\b/gi))
      out.set(bareName(m[1] ?? ''), 'enum');
    // A type is short, and the limit keeps a long comment (blanks by now) from costing its square.
    // the type runs to the first constraint: `character varying(11) CHECK (...)`, `timestamp with time zone NOT NULL`
    for (const m of text.matchAll(
      /\bcreate\s+domain\s+([\w."]+)\s+(?:as\s+)?(?=\S)([^;]{1,200}?)(?=\s+(?:check|not|null|default|collate|constraint)\b|\s*;|\s*$)/gi,
    ))
      out.set(bareName(m[1] ?? ''), plainType(m[2] ?? ''));
  }
  return out;
}

export function parseSql(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => {},
  note: (question: string) => void = () => {},
  skipped: (what: NotChecked) => void = () => {},
): SchemaField[] {
  // the first statement of the function: only there does the build of the page take it for a constant
  const WHOLE = typeof STONEKEEP_PAGE === 'undefined';
  const userTypes = typesOfProject(files);
  /** All definitions of a name, in the order of their creation. */
  const tables = new Map<string, TableState[]>();
  const all = (name: string): readonly TableState[] => tables.get(name.toLowerCase()) ?? [];
  const define = (table: TableState): void => {
    tables.set(table.name.toLowerCase(), [...all(table.name), table]);
  };
  const remove = (gone: TableState): void => {
    const left = all(gone.name).filter((t) => t !== gone);
    if (left.length > 0) tables.set(gone.name.toLowerCase(), left);
    else tables.delete(gone.name.toLowerCase());
  };

  /**
   * The definitions a statement means: of its file, else of its sequence, else of its project. A name
   * without a schema that fits tables of several schemas means none of them for sure.
   */
  const meant = (name: string, at: Place, scope: Scope): readonly TableState[] => {
    const fits = all(name).filter((t) => {
      tick();
      return t.place.project === at.project && mayBeSame(t.scope, scope);
    });
    const same = fits.filter((t) => isSame(t.scope, scope));
    const sure =
      same.length > 0
        ? same
        : fits.every((t) => (tick(), fits.every((u) => mayBeSame(t.scope, u.scope))))
          ? fits
          : [];
    for (const near of [
      (t: TableState) => t.place.file === at.file,
      (t: TableState) => t.place.history === at.history,
    ]) {
      const found = sure.filter(near);
      if (found.length > 0) return found;
    }
    return sure;
  };
  /** Of several definitions in one sequence a step changes all, otherwise the last one. */
  const changed = (name: string, at: Place, scope: Scope): readonly TableState[] => {
    const found = meant(name, at, scope);
    return found.filter((t, i) => i === found.length - 1 || followsDirectly(t.place, at));
  };

  /**
   * A file that alters a table may sort before the file that creates it (other folder, other naming).
   * The table is then known only from ALTER: CREATE adds to it instead of skipping it. An earlier
   * CREATE stays beside the new one: only DROP TABLE and CREATE OR REPLACE remove a definition.
   */
  const create = (table: TableState, replace = false): void => {
    for (const early of all(table.name)) {
      if (early.place.project !== table.place.project || !mayBeSame(early.scope, table.scope))
        continue;
      if (early.notCreated) {
        if (WHOLE && early.structs) table.structs = true;
        for (const [key, col] of early.columns)
          if (!table.columns.has(key)) table.columns.set(key, col);
        remove(early);
      } else if (replace && followsDirectly(early.place, table.place)) remove(early);
    }
    define(table);
  };
  /** `IF NOT EXISTS` after a step that created the table. */
  const isCreated = (name: string, at: Place, scope: Scope): boolean =>
    all(name).some(
      (t) => !t.notCreated && mayBeSame(t.scope, scope) && followsDirectly(t.place, at),
    );

  /** Partitions hold rows of their parent, so they are no tables of their own. */
  const partitions = new Set<string>();

  const asked = new Set<string>();
  /** The statement names a table that only another project defines. */
  const leaveAlone = (name: string, at: Place, scope: Scope): void => {
    const other = all(name).find((t) => !t.notCreated && t.place.project !== at.project);
    if (!other || meant(name, at, scope).some((t) => !t.notCreated)) return;
    const key = `${at.file}\n${name.toLowerCase()}`;
    if (asked.has(key)) return;
    asked.add(key);
    note(
      `${at.file} removes or renames something in table "${name}", which is created only in ${other.place.file}. ` +
        'The paths look like two projects, so its fields were kept. If it is one project, set "ignore": true for the old fields under "overrides"',
    );
  };

  const ordered = [...files].sort((a, b) => naturalCompare(a.order ?? a.path, b.order ?? b.path));
  for (const [i, file] of ordered.entries()) {
    const place = placeOf(file.path);
    const lines = new LineIndex(file.content);
    const at = (offset: number): string => `${file.path} near line ${lines.lineAt(offset)}`;
    const skip = (offset: number, kind: NotChecked['kind'], what: string, name?: string): void =>
      skipped({
        file: file.path,
        line: lines.lineAt(offset),
        kind,
        ...(name !== undefined ? { name } : {}),
        what,
      });
    const doBlocks: [number, number][] = [];
    const masked = maskSql(file.content, {
      unclosed: (o) =>
        report(
          `A quote, comment or block opened in ${at(o)} is never closed: what follows it was not read`,
        ),
      hiddenDdl: (o) =>
        skip(
          o,
          'later',
          'SQL that a function or a string would run later; its tables were not read',
        ),
      doBlock: (from, to) => doBlocks.push([from, to]),
    });
    if (WHOLE) pathsInBackticks = hasPathsInBackticks(masked);
    let current: Scope = {};
    const latest = (qname: string): TableState | undefined =>
      meant(tableName(qname), place, scopeOf(qname, current)).at(-1);
    const addColumn = (
      table: TableState,
      ident: string,
      rest: string | undefined,
      offset: number,
    ): void => {
      const name = unquote(ident);
      // the fields of a STRUCT that this column was before
      if (WHOLE && table.structs)
        for (const [key, col] of table.columns)
          if (col.under === name.toLowerCase()) table.columns.delete(key);
      const comment = inlineComment(rest, offset + ident.length);
      if (WHOLE) {
        const nested = rest === undefined ? undefined : angleType(rest);
        const below = nested === undefined ? undefined : structFields(nested, { unquote, typeEnd });
        if (below) {
          table.structs = true;
          table.columns.delete(name.toLowerCase());
          for (const part of below)
            table.columns.set(`${name}${part.path}`.toLowerCase(), {
              name: `${name}${part.path}`,
              under: name.toLowerCase(),
              rawType: part.type,
              file: file.path,
              line: lines.lineAt(offset),
              comment,
            });
          return;
        }
      }
      table.columns.set(name.toLowerCase(), {
        name,
        rawType: columnType(rest),
        file: file.path,
        line: lines.lineAt(offset),
        comment,
        references: referred(rest),
        ...(/\bprimary\s+key\b/i.test(rest ?? '') && { primaryKey: true as const }),
      });
    };
    /** The column and, of a STRUCT, the fields below it. */
    const dropColumn = (table: TableState, key: string): void => {
      table.columns.delete(key);
      if (WHOLE && table.structs)
        for (const [k, col] of table.columns) if (col.under === key) table.columns.delete(k);
    };
    const referred = (text: string | undefined): string | undefined => {
      const target = REFERENCES.exec(text ?? '')?.[1];
      return target === undefined ? undefined : tableName(target);
    };
    /** `PRIMARY KEY (a, b)` and `FOREIGN KEY (a) REFERENCES t`, in the table or added later. */
    const declareKeys = (table: TableState, constraint: string): void => {
      const key = KEY_COLUMNS.exec(constraint);
      if (!key?.[1] || key[2] === undefined) return;
      const target = referred(constraint);
      for (const name of key[2].split(',')) {
        const column = table.columns.get(unquote(name.trim()).toLowerCase());
        if (!column) continue;
        if (/^primary/i.test(key[1])) column.primaryKey = true;
        else if (target !== undefined) column.references = target;
      }
    };
    /** MySQL: `name text COMMENT '...'`. The text comes from the source, the masked copy is empty. */
    const inlineComment = (rest: string | undefined, from: number): string | undefined => {
      // BigQuery: `OPTIONS(description="...")`; a text in double quotes is not masked
      const described =
        WHOLE && rest !== undefined
          ? /\boptions\s*\([^()]*?\bdescription\s*=\s*"([^"]*)"/i.exec(rest)
          : null;
      if (WHOLE && described?.[1] !== undefined) return described[1];
      const found =
        rest === undefined ? null : (COMMENT.exec(rest) ?? (WHOLE ? DESCRIPTION.exec(rest) : null));
      const start = rest === undefined || !found ? -1 : masked.indexOf(rest, from);
      if (!found || start === -1) return undefined;
      const open = start + found.index + found[0].indexOf("'") + 1;
      return file.content.slice(open, open + (found[1]?.length ?? 0));
    };
    const columnsOf = (qname: string): readonly string[] | undefined => {
      const t = latest(qname);
      return t && [...t.columns.values()].map((c) => c.name);
    };
    /** Columns of a query, with the type and the comment of the column they come from. */
    const addSelected = (table: TableState, selected: Selected, offset: number): void => {
      for (const { name, from } of selected.columns) {
        const origin = from && latest(from.table)?.columns.get(from.column.toLowerCase());
        const repeats = table.kind === 'view' && origin?.name.toLowerCase() === name.toLowerCase();
        table.columns.set(name.toLowerCase(), {
          name,
          rawType: origin?.rawType,
          file: file.path,
          line: lines.lineAt(offset),
          comment: origin?.comment,
          ...(repeats ? { repeated: true } : {}),
        });
      }
    };

    const copyColumns = (table: TableState, fromQname: string, offset: number): void => {
      const source = latest(fromQname) ?? all(tableName(fromQname)).at(-1);
      if (source === table) return;
      if (!source) {
        report(
          `Table "${table.name}" in ${at(offset)} takes its columns from "${tableName(fromQname)}", which no file defines: they were not read`,
        );
        return;
      }
      if (WHOLE && source.structs) table.structs = true;
      for (const col of source.columns.values()) {
        table.columns.set(col.name.toLowerCase(), {
          ...col,
          file: file.path,
          line: lines.lineAt(offset),
        });
      }
    };
    const addColumnList = (table: TableState, body: string, bodyOffset: number): void => {
      const constraints: string[] = [];
      for (const item of WHOLE
        ? splitItems(body, bodyOffset)
        : splitTopLevel(body, ',', bodyOffset)) {
        const like = LIKE_ITEM.exec(item.text);
        if (like?.[1] !== undefined) {
          copyColumns(table, like[1], item.offset);
          continue;
        }
        const def = COLUMN_DEF.exec(item.text);
        if (!def?.[1]) {
          skip(
            item.offset,
            'line',
            `a line of table "${table.name}" that is no column definition`,
            table.name,
          );
          continue;
        }
        if (isConstraint(def[1], def[2])) {
          constraints.push(item.text);
          continue;
        }
        addColumn(table, def[1], def[2], item.offset);
      }
      for (const text of constraints) declareKeys(table, text);
    };

    const newTable = (qname: string, kind: TableState['kind']): TableState => ({
      name: tableName(qname),
      scope: scopeOf(qname, current),
      kind,
      columns: new Map(),
      place,
    });

    /** `rest` is everything behind the name. */
    const createTable = (qname: string, words: string, rest: string, stmt: Segment): void => {
      const table = newTable(qname, 'table');
      const restAt = stmt.offset + stmt.text.length - rest.length;
      const notUnderstood = (): void =>
        report(
          `A CREATE TABLE in ${at(stmt.offset)} was not understood: the columns of "${table.name}" were not read`,
        );

      const parent = PARTITION_OF.exec(rest)?.[1];
      if (parent !== undefined) {
        partitions.add(table.name.toLowerCase());
        if (all(tableName(parent)).length === 0)
          report(
            `Table "${table.name}" in ${at(stmt.offset)} is a partition of "${tableName(parent)}", which no file defines: its columns were not read`,
          );
        return;
      }
      const source = SAME_AS.exec(rest)?.[1];
      if (source !== undefined) {
        copyColumns(table, source, stmt.offset);
        create(table);
        return;
      }
      const module = /^using\s+\w+\s*\(/i.exec(rest);
      if (/virtual/i.test(words) && module) {
        const open = module[0].length - 1;
        const close = findMatching(rest, open);
        for (const item of splitTopLevel(rest.slice(open + 1, close), ',', restAt + open + 1)) {
          const ident = LEADING_IDENT.exec(item.text)?.[0];
          if (ident !== undefined && !item.text.includes('='))
            addColumn(table, ident, undefined, item.offset);
        }
        create(table);
        return;
      }
      let query = IS_QUERY.test(rest) ? rest : undefined;
      if (query === undefined) {
        if (!rest.startsWith('(')) {
          notUnderstood();
          return;
        }
        const close = findMatching(rest, 0);
        if (close === -1) {
          report(
            `Unbalanced brackets in CREATE TABLE in ${at(stmt.offset)}: its columns were not read`,
          );
          return;
        }
        addColumnList(table, rest.slice(1, close), restAt + 1);
        const tail = rest.slice(close + 1);
        const own = new Map(table.columns);
        for (const from of (INHERITS.exec(tail)?.[1] ?? '').split(','))
          if (from.trim().length > 0) copyColumns(table, from.trim(), stmt.offset);
        for (const [key, col] of own) table.columns.set(key, col);
        // `(...) ENGINE=InnoDB AS SELECT ...`
        query = /\bas\s+\(*\s*(?:with|select)\b[\s\S]*$/i.exec(tail)?.[0];
      }
      if (query !== undefined) {
        const selected = readSelect(query, columnsOf);
        if (selected) addSelected(table, selected, stmt.offset);
        if (selected?.complete !== true)
          report(
            `Table "${table.name}" in ${at(stmt.offset)} is made by a query whose columns cannot all be told from the files: it was not read completely`,
          );
      }
      create(table, OR_REPLACE.test(stmt.text));
    };

    const createView = (stmt: Segment): boolean => {
      const m = CREATE_VIEW.exec(stmt.text);
      if (m?.[2] === undefined) return false;
      // a materialized view keeps a copy of the data
      const view = newTable(m[2], m[1] === undefined ? 'view' : 'table');
      let rest = m[3] ?? '';
      let names: string[] | undefined;
      const close = rest.startsWith('(') ? findMatching(rest, 0) : -1;
      if (close !== -1) {
        names = splitTopLevel(rest.slice(1, close), ',').map((i) => parts(i.text)[0] ?? i.text);
        rest = rest.slice(close + 1);
      }
      const selected = readSelect(rest, columnsOf);
      const aligned = names?.length === selected?.columns.length;
      const columns = names
        ? names.map((name, i) => ({ ...(aligned ? selected?.columns[i] : undefined), name }))
        : (selected?.columns ?? []);
      addSelected(view, { columns, complete: true }, stmt.offset);
      if (!names && selected?.complete !== true)
        skip(
          stmt.offset,
          'view',
          `view "${view.name}": some of its columns cannot be told from the files`,
          view.name,
        );
      for (const old of meant(view.name, place, view.scope)) if (old.kind === 'view') remove(old);
      create(view);
      return true;
    };

    const createType = (stmt: Segment): boolean => {
      const m = CREATE_TYPE.exec(stmt.text);
      const close = m ? findMatching(stmt.text, m[0].length - 1) : -1;
      if (m?.[1] === undefined || close === -1) return false;
      const type = newTable(m[1], 'type');
      const open = m[0].length;
      addColumnList(type, stmt.text.slice(open, close), stmt.offset + open);
      create(type);
      return true;
    };

    /** From here on the table is what this file made of it. */
    const renameTable = (table: TableState, qname: string): void => {
      remove(table);
      table.name = tableName(qname);
      table.place = place;
      if (table.notCreated) define(table);
      else create(table);
    };
    const renameColumn = (table: TableState, from: string, to: string, offset: number): void => {
      const old = table.columns.get(from.toLowerCase());
      table.columns.delete(from.toLowerCase());
      if (WHOLE && table.structs) {
        for (const [key, part] of [...table.columns]) {
          if (part.under !== from.toLowerCase()) continue;
          table.columns.delete(key);
          const name = to + part.name.slice(from.length);
          table.columns.set(name.toLowerCase(), { ...part, name, under: to.toLowerCase() });
        }
        if (!old && [...table.columns.values()].some((c) => c.under === to.toLowerCase())) return;
      }
      table.columns.set(to.toLowerCase(), {
        name: to,
        rawType: old?.rawType,
        file: file.path,
        line: lines.lineAt(offset),
        comment: old?.comment,
      });
    };
    /** MySQL `RENAME TABLE a TO b, c TO d` and T-SQL `sp_rename`. */
    const renameTables = (stmt: Segment): boolean => {
      const list = RENAME_TABLES.exec(stmt.text);
      if (list?.[1] !== undefined) {
        for (const pair of splitTopLevel(list[1], ',')) {
          const m = RENAME_PAIR.exec(pair.text);
          if (m?.[1] === undefined || m[2] === undefined) continue;
          const scope = scopeOf(m[1], current);
          leaveAlone(tableName(m[1]), place, scope);
          for (const table of changed(tableName(m[1]), place, scope)) renameTable(table, m[2]);
        }
        return true;
      }
      if (!/\bsp_rename\b/i.test(stmt.text)) return false;
      const m = SP_RENAME.exec(file.content.slice(stmt.offset, stmt.offset + stmt.text.length));
      if (m?.[1] === undefined || m[2] === undefined) {
        skip(stmt.offset, 'statement', 'a call of sp_rename that was not understood');
        return true;
      }
      const path = parts(m[1]);
      const isColumn = /^column$/i.test(m[3] ?? '');
      const table = latest(quoted(isColumn ? path.slice(0, -1) : path));
      if (table && isColumn) renameColumn(table, path.at(-1) ?? '', m[2], stmt.offset);
      else if (table && m[3] === undefined) renameTable(table, quoted([m[2]]));
      return true;
    };

    /** The comment of a column of SQL Server: `sp_addextendedproperty 'MS_Description', ...`. */
    const describe = (stmt: Segment): boolean => {
      const found = WHOLE
        ? extendedProperty(
            stmt.text,
            file.content.slice(stmt.offset, stmt.offset + stmt.text.length),
          )
        : undefined;
      if (!WHOLE || found === undefined) return false;
      if (found === null) return true;
      const qname = quoted(found.owner);
      for (const t of changed(tableName(qname), place, scopeOf(qname, current))) {
        const col = t.columns.get(found.column.toLowerCase());
        if (col) col.comment = found.text;
      }
      return true;
    };

    const applyStatement = (stmt: Segment): void => {
      const use = USE_DATABASE.exec(stmt.text)?.[1];
      const path = SEARCH_PATH.exec(stmt.text)?.[1];
      if (use !== undefined) current = { database: unquote(use).toLowerCase() };
      if (path !== undefined) current = { ...current, schema: unquote(path).toLowerCase() };
      if (use !== undefined || path !== undefined) return;
      if (WHOLE) {
        const inQuotes = quotedTable(
          stmt.text,
          file.content.slice(stmt.offset, stmt.offset + stmt.text.length),
        );
        if (inQuotes) {
          const qname = `"${inQuotes.name.replace(/"/g, '""')}"`;
          if (inQuotes.name.trim().length === 0) {
            report(
              `A CREATE TABLE in ${at(stmt.offset)} was not understood: its columns were not read`,
            );
            return;
          }
          if (inQuotes.ifNotExists && isCreated(inQuotes.name, place, scopeOf(qname, current)))
            return;
          createTable(qname, inQuotes.words, inQuotes.rest, stmt);
          return;
        }
      }
      const created = CREATE_TABLE.exec(stmt.text);
      if (created?.[3] !== undefined) {
        if (
          created[2] !== undefined &&
          isCreated(tableName(created[3]), place, scopeOf(created[3], current))
        )
          return;
        createTable(created[3], created[1] ?? '', created[4] ?? '', stmt);
        return;
      }
      if (CREATES_TABLE.test(stmt.text)) {
        report(
          `A CREATE TABLE in ${at(stmt.offset)} was not understood: its columns were not read`,
        );
        return;
      }
      if (createView(stmt) || createType(stmt) || renameTables(stmt)) return;
      if (WHOLE && describe(stmt)) return;
      const commented = COMMENT_ON_COLUMN.exec(stmt.text);
      if (commented?.[1] !== undefined) {
        const path = parts(commented[1]);
        const owner = quoted(path.slice(0, -1));
        const open = stmt.offset + commented[0].length;
        const text = file.content.slice(open, masked.indexOf("'", open));
        for (const t of changed(tableName(owner), place, scopeOf(owner, current))) {
          const col = t.columns.get((path.at(-1) ?? '').toLowerCase());
          if (col) col.comment = text;
        }
        return;
      }

      const alter = ALTER_TABLE.exec(stmt.text);
      if (alter?.[1] !== undefined && alter[2] !== undefined) {
        let name = tableName(alter[1]);
        const scope = scopeOf(alter[1], current);
        const actionsStart = stmt.offset + stmt.text.length - alter[2].length;
        if (partitions.has(name.toLowerCase()) && all(name).length === 0) return;
        /** T-SQL goes on after a comma without its verb: `ADD a int, b int`. */
        let verb: 'add' | 'drop' | undefined;
        for (const action of WHOLE
          ? splitItems(alter[2], actionsStart)
          : splitTopLevel(alter[2], ',', actionsStart)) {
          const targets = changed(name, place, scope);
          // `pg_dump` adds every key this way
          if (/^add\b/i.test(action.text))
            for (const table of targets) declareKeys(table, action.text);
          /** Where a new column goes. A table nobody created yet is known from here on. */
          const receiver = (): TableState => {
            const known = targets.at(-1);
            if (known) return known;
            const table: TableState = {
              name,
              kind: 'table',
              columns: new Map(),
              place,
              scope,
              notCreated: true,
            };
            define(table);
            return table;
          };
          const group = ADD_GROUP.exec(action.text);
          if (group) {
            const open = group[0].length - 1;
            const close = findMatching(action.text, open);
            if (close !== -1)
              addColumnList(
                receiver(),
                action.text.slice(open + 1, close),
                action.offset + open + 1,
              );
            continue;
          }
          const bare = COLUMN_DEF.exec(action.text);
          const ident = bare?.[1];
          const goesOn =
            ident !== undefined &&
            (isQuoted(ident) ||
              (!NO_COLUMN_CHANGE.test(action.text) &&
                !/^(?:add|alter|drop|rename|change|modify|inherit)\b/i.test(action.text)));
          if (goesOn && verb === 'add' && bare?.[2] !== undefined) {
            addColumn(receiver(), ident, bare[2], action.offset);
            continue;
          }
          if (goesOn && verb === 'drop' && bare?.[2] === undefined) {
            for (const table of targets) dropColumn(table, unquote(ident).toLowerCase());
            continue;
          }
          verb = undefined;
          if (WHOLE) {
            const described = SET_DESCRIPTION.exec(action.text);
            if (described?.[1] !== undefined) {
              const text = inlineComment(described[2], action.offset);
              const column = unquote(described[1]).toLowerCase();
              for (const table of targets)
                for (const [key, col] of table.columns)
                  if (text !== undefined && (key === column || col.under === column))
                    col.comment = text;
              continue;
            }
          }
          const typed = CHANGE_TYPE.exec(action.text);
          const retyped = typed?.[1] ?? typed?.[2] ?? typed?.[3];
          // Snowflake: `ALTER COLUMN imie COMMENT '...'`, `... UNSET MASKING POLICY`: no new type
          if (
            WHOLE &&
            typed?.[4] !== undefined &&
            retyped !== undefined &&
            NOT_A_TYPE.test(typed[4])
          ) {
            const text = inlineComment(typed[4], action.offset);
            const column = targets.map((t) => t.columns.get(unquote(retyped).toLowerCase()));
            for (const col of column) if (col && text !== undefined) col.comment = text;
            continue;
          }
          if (
            typed?.[4] !== undefined &&
            retyped !== undefined &&
            !/^(?:set|drop|restart|add|reset)\b/i.test(typed[4])
          ) {
            const key = unquote(retyped).toLowerCase();
            const holders = targets.filter((t) => t.columns.has(key));
            for (const table of holders) {
              const old = table.columns.get(key);
              if (!old) continue;
              old.rawType = columnType(typed[4]) ?? old.rawType;
              old.comment = inlineComment(typed[4], action.offset) ?? old.comment;
            }
            // a table that no file creates: the column exists all the same
            if (holders.length === 0 && targets.every((t) => t.notCreated))
              addColumn(receiver(), retyped, typed[4], action.offset);
            continue;
          }
          const inherited = INHERIT.exec(action.text)?.[1];
          if (inherited !== undefined) {
            copyColumns(receiver(), inherited, action.offset);
            continue;
          }
          const add = ADD_COLUMN.exec(action.text);
          if (add?.[1] !== undefined) {
            if (isConstraint(add[1], add[2])) continue;
            verb = 'add';
            addColumn(receiver(), add[1], add[2], action.offset);
            continue;
          }
          const newName = RENAME_TABLE.exec(action.text)?.[1];
          if (newName !== undefined) {
            leaveAlone(name, place, scope);
            name = tableName(newName);
            for (const table of targets) renameTable(table, newName);
            continue;
          }
          const rename = RENAME_COLUMN.exec(action.text);
          if (rename?.[1] !== undefined && rename[2] !== undefined) {
            leaveAlone(name, place, scope);
            const key = unquote(rename[1]).toLowerCase();
            const holders = targets.filter((t) => t.columns.has(key));
            for (const table of holders.length > 0 ? holders : [receiver()])
              renameColumn(table, key, unquote(rename[2]), action.offset);
            continue;
          }
          const change = CHANGE_COLUMN.exec(action.text);
          if (change?.[1] !== undefined && change[2] !== undefined) {
            leaveAlone(name, place, scope);
            const key = unquote(change[1]).toLowerCase();
            const holders = targets.filter((t) => t.columns.has(key));
            for (const table of holders.length > 0 ? holders : [receiver()]) {
              dropColumn(table, key);
              addColumn(table, change[2], change[3], action.offset);
            }
            continue;
          }
          const drop = DROP_COLUMN.exec(action.text);
          if (drop?.[1] !== undefined) {
            if (dropsConstraint(drop[1], action.text)) continue;
            leaveAlone(name, place, scope);
            verb = 'drop';
            for (const table of targets) dropColumn(table, unquote(drop[1]).toLowerCase());
            continue;
          }
          if (!NO_COLUMN_CHANGE.test(action.text))
            skip(
              action.offset,
              'change',
              `a change of table "${name}" that was not understood`,
              name,
            );
        }
        return;
      }

      const dropTable = DROP_TABLE.exec(stmt.text);
      if (dropTable?.[2] !== undefined) {
        for (const t of splitTopLevel(dropTable[2], ',')) {
          const name = tableName(t.text);
          const scope = scopeOf(t.text, current);
          if (!createdHere.has(name.toLowerCase())) leaveAlone(name, place, scope);
          // A dump starts with DROP TABLE IF EXISTS and creates the table itself. That says nothing
          // about a table of the same name in another file, unless the files are numbered steps.
          const ownOnly =
            createdHere.has(name.toLowerCase()) && (dropTable[1] !== undefined || !place.step);
          for (const gone of meant(name, place, scope))
            if (!ownOnly || followsDirectly(gone.place, place)) remove(gone);
        }
        return;
      }
      const dropView = DROP_VIEW.exec(stmt.text);
      if (dropView?.[1] !== undefined) {
        for (const v of splitTopLevel(dropView[1], ','))
          for (const gone of meant(tableName(v.text), place, scopeOf(v.text, current)))
            remove(gone);
        return;
      }
      const query = /^(?:with|select)\b/i.test(stmt.text) && /\binto\b/i.test(stmt.text);
      // inside a block `SELECT ... INTO` fills a variable
      if (query && !doBlocks.some(([from, to]) => stmt.offset >= from && stmt.offset < to)) {
        const into = readSelect(stmt.text, columnsOf)?.into;
        if (into !== undefined) createTable(into, '', stmt.text, stmt);
        return;
      }
      if (!NO_COLUMNS.test(stmt.text) && !(WHOLE && OTHER_NO_COLUMNS.test(stmt.text)))
        skip(stmt.offset, 'statement', 'a statement that was not understood');
    };

    let statements: Segment[];
    try {
      statements = splitStatements(masked);
    } catch {
      report(`Could not parse ${file.path}`);
      continue;
    }
    const createdHere = new Set(
      statements.flatMap(({ text }) => {
        const name = CREATE_TABLE.exec(text)?.[3];
        return name === undefined ? [] : [tableName(name).toLowerCase()];
      }),
    );
    for (const stmt of statements) {
      try {
        tick();
        applyStatement(stmt);
      } catch (error) {
        if (error instanceof TimeUp) {
          // what was read stays, and the rest is named
          report(
            `${at(stmt.offset)}: the time for reading was up, so the rest of the file was not read`,
          );
          for (const { path } of ordered.slice(i + 1))
            report(`Skipped ${path}: the time for reading was up`);
          return result();
        }
        report(
          `Could not parse a statement in ${file.path} near line ${lines.lineAt(stmt.offset)}`,
        );
      }
    }
  }

  // below, so that it can be asked for before the last file
  function result(): SchemaField[] {
    /**
     * `USE a` and `USE b` keep two tables apart as two schemas do. One database is not named: its
     * name belongs to the server, not to the schema, and would change every id.
     */
    const schemaOf = ({ name, scope }: TableState): string | undefined => {
      const same = all(name).filter((t) => t.scope.schema === scope.schema);
      const databases = new Set(same.map((t) => t.scope.database).filter((d) => d !== undefined));
      if (databases.size < 2 || scope.database === undefined) return scope.schema;
      return [scope.database, scope.schema].filter((s) => s !== undefined).join('.');
    };

    const fields: SchemaField[] = [];
    for (const definitions of tables.values()) {
      const question = describeDefinitions(
        definitions.filter((t) => !t.notCreated && t.kind === 'table'),
      );
      if (question !== undefined) note(question);
    }
    for (const table of [...tables.values()].flat()) {
      const schema = schemaOf(table);
      for (const col of table.columns.values()) {
        if (col.repeated) continue;
        const field: SchemaField = {
          entity: table.name,
          field: col.name,
          source: 'sql',
          location: { file: col.file, line: col.line },
        };
        if (col.rawType !== undefined) field.rawType = col.rawType;
        const own = col.rawType === undefined ? undefined : userTypes.get(bareName(col.rawType));
        if (own !== undefined) field.fullType = own;
        if (schema !== undefined) field.schema = schema;
        if (col.references !== undefined) field.references = col.references;
        if (col.primaryKey) field.primaryKey = true;
        fields.push(withComment(field, col.comment));
      }
    }
    return fields;
  }
  return result();
}
