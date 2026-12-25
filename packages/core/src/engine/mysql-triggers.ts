/**
 * What a trigger on MySQL and MariaDB can do besides changing its own row. The server counts the rows
 * of InnoDB for a transaction and nothing else, so a write into MyISAM, a file or another server shows
 * nowhere, and a rollback does not take it back. A trigger may therefore run only when everything in it
 * is understood: each table with its storage engine, each view down to the functions in it, each call
 * looked up among the stored functions first. Anything else is a way out, and a person may accept it by
 * its name (`trigger-function:<name>`).
 */
import type pg from 'pg';
import { digest } from './fingerprint.js';

/** A stored function of MySQL or MariaDB as its mark needs it. */
interface Definition {
  /** `schema.name` */
  key: string;
  /** Everything that decides what it does, for all functions with this name. */
  parts: string[];
  /** Words of the text: names it may call. */
  words: ReadonlySet<string>;
  /** It runs code that no name in the text gives away. */
  blind: boolean;
}

/** The mark of one function with everything it calls by name, and whether something stays hidden. */
function markOf(
  key: string,
  all: ReadonlyMap<string, Definition>,
  /** Functions by their bare name in small letters: a text may leave out the schema. */
  named: ReadonlyMap<string, readonly Definition[]>,
): { mark: string; blind: boolean } {
  const seen = new Map<string, Definition>();
  const follow = (d: Definition | undefined): void => {
    if (d === undefined || seen.has(d.key)) return;
    seen.set(d.key, d);
    for (const word of d.words) for (const next of named.get(word) ?? []) follow(next);
  };
  follow(all.get(key));
  const list = [...seen.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  return {
    mark: digest(list.map((d) => [d.key, [...d.parts].sort()])),
    blind: list.some((d) => d.blind),
  };
}

export interface Code {
  schema: string;
  name: string;
  /** Empty: this login may not read it. */
  body: string;
  /** `sql_mode` of the moment it was made: it decides what is a text and what a call. */
  mode: string;
  /** For a trigger: the table it fires on. */
  table?: string;
  /** Another one has the same name in a database that differs only by case. */
  clash?: boolean;
  /** Names a SET may change besides the declared ones. */
  params?: readonly string[];
  /** Its text is hidden and it was changed within the last two seconds. */
  fresh?: boolean;
  /** What else decides what it does: language, arguments, who it runs as. */
  facts?: readonly unknown[];
}
/** Everything a name in a trigger can mean. Keys are `schema.name` in small letters. */
export interface World {
  engines: ReadonlyMap<string, string>;
  views: ReadonlyMap<string, Code>;
  routines: ReadonlyMap<string, Code>;
  /** By the table they fire on. */
  triggers: ReadonlyMap<string, readonly Code[]>;
  /** Functions from a library, by name. Empty also when this login may not read that list. */
  udfs?: ReadonlyMap<string, Code>;
}
export interface Effects {
  /** What is not understood or cannot be taken back, by the name a person can accept. */
  ways: string[];
  /** InnoDB tables that get rows or lose them, as `schema.name`. */
  writes: string[];
  /**
   * Written into, and nobody can see what happens there to the end: a view, a table without transactions, or
   * something this login does not see. Accepting a trigger or a function never covers these.
   */
  beyond: string[];
  sequences: string[];
}

export const keyOf = (schema: string, name: string): string => `${schema}.${name}`.toLowerCase();

interface Token {
  kind: 'word' | 'name' | 'text' | 'variable' | 'sign';
  value: string;
  /** White space or a comment stands before it. */
  gap: boolean;
}

/** Undefined: the text cannot be read for sure. */
export function tokens(text: string, mode: string): Token[] | undefined {
  const ansi = /(?:^|,)(?:ANSI_QUOTES|ANSI|ORACLE|DB2|MSSQL|POSTGRESQL|MAXDB)(?:,|$)/.test(mode);
  const escapes = !mode.includes('NO_BACKSLASH_ESCAPES');
  const out: Token[] = [];
  let gap = false;
  let i = 0;
  const closing = (quote: string, escape: boolean): string | undefined => {
    let value = '';
    for (let at = i + 1; at < text.length; at += 1) {
      const c = text[at] ?? '';
      if (escape && c === '\\') {
        value += text[(at += 1)] ?? '';
      } else if (c !== quote) value += c;
      else if (text[at + 1] === quote) value += text[(at += 1)] ?? '';
      else {
        i = at + 1;
        return value;
      }
    }
    return undefined;
  };
  while (i < text.length) {
    const rest = text.slice(i);
    const c = text[i] ?? '';
    const skipped = /^(?:\s+|#[^\n]*|--(?=[\s]|$)[^\n]*|\/\*(?!M?!)[\s\S]*?\*\/)/.exec(rest)?.[0];
    if (skipped !== undefined) {
      gap = true;
      i += skipped.length;
      continue;
    }
    // Code that only some versions run.
    if (rest.startsWith('/*')) return undefined;
    if (c === "'" || c === '"' || c === '`') {
      const name = c === '`' || (c === '"' && ansi);
      const value = closing(c, !name && escapes);
      if (value === undefined) return undefined;
      out.push({ kind: name ? 'name' : 'text', value, gap });
    } else if (c === '@') {
      const value = /^@@?[\w$.]*/.exec(rest)?.[0] ?? '@';
      i += value.length;
      const quote = text[i] ?? '';
      if (value === '@' && /['"`]/.test(quote) && closing(quote, false) === undefined)
        return undefined;
      out.push({ kind: 'variable', value, gap });
    } else {
      const word = /^[\p{L}\p{N}_$]+/u.exec(rest)?.[0];
      out.push({ kind: word === undefined ? 'sign' : 'word', value: word ?? c, gap });
      i += (word ?? c).length;
    }
    gap = false;
  }
  return out;
}

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '));
/** Functions of the servers that only calculate. */
export const CALCULATE = words(
  'abs acos adddate addtime ascii asin atan atan2 avg bin bit_and bit_count bit_length bit_or bit_xor cast ceil ceiling char ' +
    'char_length character_length coalesce collation concat concat_ws connection_id conv convert convert_tz cos cot count crc32 ' +
    'curdate current_date current_time current_timestamp current_user curtime database date date_add date_format date_sub ' +
    'datediff day dayname dayofmonth dayofweek dayofyear degrees elt exp export_set extract field find_in_set floor format ' +
    'from_days from_unixtime greatest group_concat hex hour if ifnull inet_aton inet_ntoa insert instr interval isnull ' +
    'json_array json_array_append json_contains json_extract json_insert json_keys json_length json_merge_patch json_object ' +
    'json_quote json_remove json_replace json_search json_set json_type json_unquote json_valid last_day last_insert_id lcase ' +
    'least left length ln localtime localtimestamp locate log log10 log2 lower lpad ltrim make_set makedate maketime max md5 ' +
    'microsecond mid min minute mod month monthname now nullif oct octet_length ord period_add period_diff pi position pow ' +
    'power quarter quote radians rand regexp_instr regexp_replace regexp_substr repeat replace reverse right round row_count ' +
    'rpad rtrim schema sec_to_time second session_user sha sha1 sha2 sign sin soundex space sqrt std stddev stddev_pop ' +
    'stddev_samp str_to_date strcmp subdate substr substring substring_index subtime sum sysdate system_user tan time ' +
    'time_format time_to_sec timediff timestamp timestampadd timestampdiff to_base64 to_days to_seconds trim truncate ucase ' +
    'unhex unix_timestamp upper user utc_date utc_time utc_timestamp uuid uuid_short var_pop var_samp variance version week ' +
    'weekday weekofyear year yearweek',
);
/** With a space before the bracket these are names of stored functions, unless IGNORE_SPACE was on. */
export const SPACE_MATTERS = words(
  'adddate bit_and bit_or bit_xor cast count curdate curtime date_add date_sub extract group_concat json_arrayagg ' +
    'json_objectagg max mid min now position session_user std stddev stddev_pop stddev_samp subdate substr substring sum ' +
    'sysdate system_user trim var_pop var_samp variance',
);
/**
 * Words of the language that can stand before a bracket. Reserved ones only: any other, such as `offset`
 * or `value`, can be the name of a stored function that this login does not even see.
 */
const BEFORE_BRACKET = words(
  'all and as between by case cross distinct div else elseif exists from having if in inner into join key like limit not on ' +
    'or order outer regexp return rlike select set then union using values when where while xor ' +
    // types, in DECLARE and CAST
    'binary bigint blob dec decimal double float int integer mediumint numeric real smallint tinyint varbinary varchar',
);
/** Statements that leave the transaction, change the session, or do what nobody can read here. */
const NEVER = words(
  'alter analyze backup binlog change checksum commit create deallocate drop dumpfile execute flush grant handler install ' +
    'kill load lock optimize outfile prepare purge rename repair reset restart revoke rollback savepoint shutdown truncate ' +
    'uninstall unlock xa',
);
const STARTS = words(
  'begin call case close declare delete do else elseif end fetch for get if insert iterate leave loop open repeat replace ' +
    'resignal return select set signal until update values when while with',
);
/** FROM inside of these is no list of tables. */
const OWN_FROM = words('extract mid substr substring trim');
/** `FOR UPDATE`, `ON DUPLICATE KEY UPDATE`. */
const NOT_AN_UPDATE = words('for key on');
const MODIFIERS = words('delayed high_priority ignore into low_priority quick');

/** What this trigger can do, with everything it reaches. */
export function effectsOf(trigger: Code, world: World): Effects {
  const ways = new Set<string>();
  const writes = new Set<string>();
  const beyond = new Set<string>();
  const sequences = new Set<string>();
  const seen = new Set<string>();

  const once = (what: string, code: Code): void => {
    const id = `${what} ${code.schema}.${code.name}`;
    if (seen.has(id)) return;
    seen.add(id);
    read(code);
  };
  const read = (code: Code): void => {
    const home = `${trigger.schema}.`;
    const out = (name = code.name): void => {
      ways.add(name.startsWith(home) ? name.slice(home.length) : name);
    };
    const all = code.body.trim() === '' ? undefined : tokens(code.body, code.mode);
    if (all === undefined) {
      out();
      return;
    }
    const bare = (at: number): string => {
      const t = all[at];
      return t?.kind === 'word' ? t.value.toLowerCase() : '';
    };
    const sign = (at: number, value: string): boolean => {
      const t = all[at];
      return t?.kind === 'sign' && t.value === value;
    };
    /** `a`, `a.b` or `a.b.c` from here, and where it ends. */
    const path = (at: number): { parts: string[]; end: number } => {
      const parts: string[] = [];
      let end = at;
      while (all[end]?.kind === 'word' || all[end]?.kind === 'name') {
        parts.push(all[end]?.value ?? '');
        end += 1;
        const more = all[end + 1]?.kind;
        if (!sign(end, '.') || (more !== 'word' && more !== 'name')) break;
        end += 1;
      }
      return { parts, end };
    };
    const keyFor = ([a = '', b]: readonly string[]): string =>
      b === undefined ? keyOf(code.schema, a) : keyOf(a, b);

    const declared = new Set((code.params ?? []).map((p) => p.toLowerCase()));
    all.forEach((_, at) => {
      if (bare(at) !== 'declare') return;
      for (let i = at + 1; all[i]?.kind === 'word' || all[i]?.kind === 'name'; i += 2) {
        declared.add((all[i]?.value ?? '').toLowerCase());
        if (!sign(i + 1, ',')) break;
      }
    });

    /** A table that is only read. False: nobody knows what this is. */
    const reads = (parts: readonly string[]): boolean => {
      const key = keyFor(parts);
      const view = world.views.get(key);
      if (view) {
        once('view', view);
        return true;
      }
      const engine = world.engines.get(key);
      return engine !== undefined && isLocal(engine);
    };
    const writesTo = (parts: readonly string[]): void => {
      const key = keyFor(parts);
      if (world.engines.get(key)?.toLowerCase() !== 'innodb') {
        // Not the name of the trigger: accepting that would also accept what happens behind this name.
        const name = parts.length > 1 ? parts.join('.') : `${code.schema}.${parts[0] ?? ''}`;
        beyond.add(name.startsWith(home) ? name.slice(home.length) : name);
        return;
      }
      writes.add(key);
      for (const t of world.triggers.get(key) ?? []) once('trigger', t);
    };

    /** Open brackets: the word before each, and whether it lists tables, as in `FROM (a JOIN b)`. */
    const brackets: { word: string; tables: boolean }[] = [];
    /** The names of a list of tables from here. */
    const readsFrom = (from: number): void => {
      for (let i = from; !sign(i, '(') && bare(i) !== 'select'; i += 1) {
        const { parts, end } = path(i);
        if (parts.join('.').toLowerCase() !== 'dual' && (parts.length === 0 || !reads(parts)))
          out();
        i = end;
        if (bare(i) === 'as') i += 1;
        if (all[i]?.kind === 'name' || (all[i]?.kind === 'word' && sign(i + 1, ','))) i += 1;
        if (!sign(i, ',')) break;
      }
    };
    /** Does this SET belong to a statement that names columns or the parts of an error? */
    const setOfStatement = (set: number): boolean => {
      for (let i = set - 1; i >= 0 && !sign(i, ';'); i -= 1) {
        const word = bare(i);
        // Another statement begins behind these.
        if (/^(?:then|else|begin|do|loop|repeat)$/.test(word)) return false;
        if (/^(?:signal|resignal|insert|replace)$/.test(word)) return !sign(i + 1, '(');
        if (word === 'update' && !NOT_AN_UPDATE.has(bare(i - 1))) return true;
      }
      return false;
    };
    for (let at = 0; at < all.length; at += 1) {
      const token = all[at];
      if (token === undefined) break;
      if (sign(at, '(')) {
        const before = bare(at - 1);
        const tables =
          ['from', 'join', 'straight_join'].includes(before) ||
          (sign(at - 1, '(') && brackets.at(-1)?.tables === true);
        if (tables) readsFrom(at + 1);
        brackets.push({ word: before, tables });
        continue;
      }
      if (sign(at, ')')) {
        brackets.pop();
        continue;
      }
      if (token.kind !== 'word' && token.kind !== 'name') continue;
      if (sign(at - 1, '.')) continue;
      const word = bare(at);
      const call = sign(at + 1, '(');

      if ((at === 0 || sign(at - 1, ';')) && !STARTS.has(word)) {
        // `label: LOOP`
        if (!sign(at + 1, ':')) out();
      }
      const handler = word === 'handler' && /^(?:exit|continue|undo)$/.test(bare(at - 1));
      if (NEVER.has(word) && !handler && !(call && CALCULATE.has(word))) {
        out();
        continue;
      }
      if (word === 'set' && !call && bare(at - 1) !== 'character' && !setOfStatement(at)) {
        // Not a variable of the session: that would outlive the trigger.
        let depth = 0;
        let target = true;
        for (let i = at + 1; i < all.length && !sign(i, ';'); i += 1) {
          if (sign(i, '(')) depth += 1;
          if (sign(i, ')')) depth -= 1;
          if (target && depth === 0) {
            const t = all[i];
            const own = (t?.value ?? '').toLowerCase();
            const fine =
              (t?.kind === 'variable' && !t.value.startsWith('@@')) ||
              (own === 'new' && sign(i + 1, '.')) ||
              declared.has(own);
            if (!fine) out();
          }
          target = depth === 0 && sign(i, ',');
        }
      }
      if ((word === 'insert' || word === 'replace') && !call) {
        let i = at + 1;
        while (MODIFIERS.has(bare(i))) i += 1;
        const { parts, end } = path(i);
        writesTo(parts);
        at = end - 1;
        continue;
      }
      if ((word === 'update' && !NOT_AN_UPDATE.has(bare(at - 1))) || word === 'delete') {
        const until = word === 'update' ? 'set' : 'where';
        let i = at + 1;
        while (MODIFIERS.has(bare(i)) || bare(i) === 'from') i += 1;
        writesTo(path(i).parts);
        // With several tables any of them can be meant.
        for (; i < all.length && !sign(i, ';') && bare(i) !== until; i += 1) {
          if (sign(i - 1, '.')) continue;
          const { parts } = path(i);
          if (parts.length > 0 && world.engines.has(keyFor(parts))) writesTo(parts);
        }
      }
      if (word === 'call') {
        const { parts, end } = path(at + 1);
        const routine = world.routines.get(keyFor(parts));
        if (routine) once('routine', routine);
        else out(parts.join('.'));
        at = end - 1;
        continue;
      }
      if (bare(at + 1) === 'value' && bare(at + 2) === 'for' && /^(?:next|previous)$/.test(word)) {
        const { parts, end } = path(at + 3);
        sequences.add(parts.join('.'));
        at = end - 1;
        continue;
      }
      if (
        (word === 'from' && !OWN_FROM.has(brackets.at(-1)?.word ?? '')) ||
        word === 'join' ||
        word === 'straight_join'
      ) {
        readsFrom(at + 1);
        continue;
      }

      const { parts, end } = path(at);
      if (!sign(end, '(')) {
        if (word === 'old' || word === 'new') continue;
        // A view can be named anywhere a table can.
        const view = world.views.get(keyFor(parts));
        if (view) once('view', view);
        continue;
      }
      const name = parts.join('.');
      const routine = world.routines.get(keyFor(parts));
      if (routine) once('routine', routine);
      else if (/^(?:nextval|setval|lastval)$/i.test(name))
        sequences.add(path(end + 1).parts.join('.'));
      else if (token.kind === 'name' || parts.length > 1) out(name);
      else if (BEFORE_BRACKET.has(word) || (word === 'until' && sign(at - 1, ';'))) continue;
      else if (!CALCULATE.has(word)) out(name);
      else if (
        SPACE_MATTERS.has(word) &&
        all[end]?.gap === true &&
        !code.mode.includes('IGNORE_SPACE')
      )
        out(name);
    }
  };
  read(trigger);
  return {
    ways: [...ways].sort(),
    writes: [...writes].sort(),
    beyond: [...beyond].sort(),
    sequences: [...sequences].sort(),
  };
}

/** Would a change of this be noticed between the plan and the run? Nobody can accept what he cannot see. */
export function isSeen(way: string, schema: string, world: World): boolean {
  const key = way.includes('.') ? way.toLowerCase() : keyOf(schema, way);
  return (
    (world.routines.get(key) ?? { clash: true }).clash !== true ||
    world.udfs?.has(way.toLowerCase()) === true ||
    // A view has no time of its last change, so only its text can tell.
    (world.views.get(key)?.body ?? '') !== '' ||
    [...world.triggers.values()].some((list) => list.some((t) => t.name === way))
  );
}

/**
 * The mark of what a person accepts, with everything it reaches by name. The name of the own database is in
 * no part of it: a dump restored under another name has the same marks.
 */
export function markIn(
  way: string,
  schema: string,
  world: World,
): { mark: string; blind: boolean } {
  const own = schema.toLowerCase();
  const bare = (c: Code): string =>
    c.schema.toLowerCase() === own || c.schema === '' ? c.name : `${c.schema}.${c.name}`;
  // The server writes `shop`.`orders` into the text of a view.
  const plain = (c: Code): string => c.body.replaceAll(`\`${schema.replaceAll('`', '``')}\`.`, '');
  const all = new Map<string, Definition>();
  const named = new Map<string, Definition[]>();
  const add = (kind: string, c: Code): void => {
    const key = `${kind} ${bare(c).toLowerCase()}`;
    const read = tokens(c.body, c.mode);
    const list =
      read ??
      [...c.body.matchAll(/[\p{L}_][\p{L}\p{N}_$]*/gu)].map((m) => ({ kind: 'word', value: m[0] }));
    const isName = (t: { kind: string } | undefined): boolean =>
      t?.kind === 'word' || t?.kind === 'name';
    // A name means the thing in the database of this text, or in the one written in front of it. Another
    // database of the server can have a function called the same, and that one decides nothing here.
    const words = new Set<string>();
    list.forEach((t, i) => {
      if (!isName(t)) return;
      const front =
        list[i - 1]?.value === '.' && isName(list[i - 2]) ? list[i - 2]?.value : undefined;
      words.add(keyOf(front ?? c.schema, t.value));
      // A function from a library stands in no database.
      if (front === undefined) words.add(keyOf('', t.value));
    });
    const definition: Definition = {
      key,
      parts: [JSON.stringify([c.mode, plain(c), c.facts ?? []])],
      words,
      blind: c.body === '' || read === undefined,
    };
    all.set(key, definition);
    if (kind !== 'trigger') {
      const name = keyOf(c.schema, c.name);
      named.set(name, [...(named.get(name) ?? []), definition]);
    }
  };
  for (const c of world.routines.values()) add('routine', c);
  for (const c of world.views.values()) add('view', c);
  for (const c of world.udfs?.values() ?? []) add('library', c);
  for (const list of world.triggers.values()) for (const c of list) add('trigger', c);
  const wanted = way.toLowerCase();
  const key = ['routine', 'view', 'library', 'trigger']
    .map((kind) => `${kind} ${wanted}`)
    .find((k) => all.has(k));
  return markOf(key ?? '', all, named);
}

/** This login may start it, and may not read what it does. */
export function isUnread(way: string, schema: string, world: World): boolean {
  const key = way.includes('.') ? way.toLowerCase() : keyOf(schema, way);
  const code = world.routines.get(key) ?? world.views.get(key);
  return code !== undefined && code.body === '';
}

/**
 * Without the right to read its text only the time tells that a function was changed, and the server keeps
 * that in whole seconds: two changes within one second look like none. So the last one has to be older.
 */
export function isFresh(way: string, schema: string, world: World): boolean {
  const key = way.includes('.') ? way.toLowerCase() : keyOf(schema, way);
  return world.routines.get(key)?.fresh === true;
}

/** Tables that live on this server. A question to any other engine can travel to another one. */
const LOCAL = words(
  'innodb myisam aria memory heap csv archive mrg_myisam blackhole sequence rocksdb',
);
export const isLocal = (engine: string): boolean => LOCAL.has(engine.toLowerCase());

const users = (column: string): string =>
  `CAST(${column} AS BINARY) NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')`;

/** Reads the texts of every trigger, view and routine this login may see. */
export async function readWorld(client: pg.Client): Promise<World> {
  const rows = async <K extends string>(text: string): Promise<Record<K, string | null>[]> =>
    (await client.query<Record<K, string | null>>(text)).rows;
  const tables = await rows<'s' | 'n' | 'e'>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS n, ENGINE AS e FROM information_schema.TABLES
      WHERE TABLE_TYPE <> 'VIEW' AND ${users('TABLE_SCHEMA')}`,
  );
  const views = await rows<'s' | 'n' | 'b' | 'd' | 'y'>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS n, VIEW_DEFINITION AS b, DEFINER AS d, SECURITY_TYPE AS y FROM information_schema.VIEWS WHERE ${users('TABLE_SCHEMA')}`,
  );
  const routines = await rows<
    's' | 'n' | 'b' | 'm' | 'f' | 'k' | 'l' | 'r' | 'd' | 'y' | 'x' | 'w' | 'a'
  >(
    `SELECT ROUTINE_SCHEMA AS s, ROUTINE_NAME AS n, ROUTINE_DEFINITION AS b, SQL_MODE AS m,
            LAST_ALTERED > NOW() - INTERVAL 2 SECOND AS f, ROUTINE_TYPE AS k, ROUTINE_BODY AS l, DTD_IDENTIFIER AS r,
            DEFINER AS d, SECURITY_TYPE AS y, IS_DETERMINISTIC AS x, SQL_DATA_ACCESS AS w, LAST_ALTERED AS a
       FROM information_schema.ROUTINES WHERE ${users('ROUTINE_SCHEMA')}`,
  );
  const params = await rows<'s' | 'n' | 'p' | 'o' | 'q' | 't'>(
    `SELECT SPECIFIC_SCHEMA AS s, SPECIFIC_NAME AS n, PARAMETER_NAME AS p, ORDINAL_POSITION AS o, PARAMETER_MODE AS q, DTD_IDENTIFIER AS t
       FROM information_schema.PARAMETERS WHERE PARAMETER_NAME IS NOT NULL AND ${users('SPECIFIC_SCHEMA')}`,
  );
  const triggers = await rows<'s' | 'n' | 't' | 'b' | 'm' | 'd' | 'w' | 'e'>(
    `SELECT EVENT_OBJECT_SCHEMA AS s, TRIGGER_NAME AS n, EVENT_OBJECT_TABLE AS t, ACTION_STATEMENT AS b, SQL_MODE AS m, DEFINER AS d,
            ACTION_TIMING AS w, EVENT_MANIPULATION AS e
       FROM information_schema.TRIGGERS WHERE ${users('EVENT_OBJECT_SCHEMA')} ORDER BY TRIGGER_NAME`,
  );
  // Only an administrator may read this list. Without it such a function stays unknown, and is refused.
  const udfs = await rows<'n' | 'd' | 'r' | 't'>(
    'SELECT name AS n, dl AS d, ret AS r, type AS t FROM mysql.func',
  ).catch(() => []);
  const engines = new Map<string, string>();
  for (const { s, n, e } of tables) {
    const key = keyOf(s ?? '', n ?? '');
    // Two names that differ only by case: the one that can do more harm counts.
    if (engines.get(key)?.toLowerCase() !== undefined && e?.toLowerCase() === 'innodb') continue;
    engines.set(key, e ?? '');
  }
  const named = (s: string | null, n: string | null, b: string | null, mode: string): Code => ({
    ...{ schema: s ?? '', name: n ?? '', body: b ?? '', mode },
  });
  const on = new Map<string, Code[]>();
  for (const { s, n, t, b, m, d, w, e } of triggers) {
    const key = keyOf(s ?? '', t ?? '');
    on.set(key, [
      ...(on.get(key) ?? []),
      { ...named(s, n, b, m ?? ''), table: t ?? '', facts: [t, w, e, d] },
    ]);
  }
  /** Two databases that differ only by case have one key here. Then neither text counts as known. */
  const apart = (list: readonly (readonly [string, Code])[]): Map<string, Code> => {
    const out = new Map<string, Code>();
    for (const [key, code] of list) {
      const other = out.get(key);
      out.set(
        key,
        other && other.schema !== code.schema ? { ...code, body: '', clash: true } : code,
      );
    }
    return out;
  };
  return {
    engines,
    // The server writes the text of a view anew, with names in backticks and no space before a bracket.
    views: apart(
      views.map((v) => [
        keyOf(v.s ?? '', v.n ?? ''),
        { ...named(v.s, v.n, v.b, ''), facts: [v.d, v.y] },
      ]),
    ),
    routines: apart(
      routines.map((r) => [
        keyOf(r.s ?? '', r.n ?? ''),
        {
          ...named(r.s, r.n, r.b, r.m ?? ''),
          fresh: r.b === null && r.f !== '0',
          facts: [
            ...[r.k, r.l, r.r, r.d, r.y, r.x, r.w],
            // Nothing else tells that a hidden text was changed.
            ...(r.b === null ? [r.a] : []),
            params
              .filter((p) => p.s === r.s && p.n === r.n)
              .map((p) => [Number(p.o), p.q, p.p, p.t])
              .sort((a, b) => Number(a[0]) - Number(b[0])),
          ],
          params: params.flatMap((p) => (p.s === r.s && p.n === r.n && p.p !== null ? [p.p] : [])),
        },
      ]),
    ),
    triggers: on,
    udfs: new Map(
      udfs.map((u) => [
        (u.n ?? '').toLowerCase(),
        // The name of the library as the server has it: not the folder, not what is inside.
        {
          ...named('', u.n, '', ''),
          facts: ['library', (u.d ?? '').replace(/^.*[\\/]/, ''), u.r, u.t],
        },
      ]),
    ),
  };
}
