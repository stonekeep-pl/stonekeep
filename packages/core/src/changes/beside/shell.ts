/**
 * Shell scripts and the steps of a CI workflow. A script reads the database with `psql`, `mysql`, `pg_dump`
 * or `mysqldump`, and what it read goes on through a pipe, a file or a variable to `curl`, `wget`, a mail
 * program, `scp`, `rsync`, `ssh` or a tool of a cloud. Followed here is only that: what a read of the
 * database gives, and where it ends up.
 *
 * It is no shell. Conditions, loops and functions are read as if every line ran once, from top to bottom.
 * A value that comes from an argument (`$1`), from another script or from a file that the script did not
 * write itself is not followed, and nothing is said about it.
 */
import { LineCounter, isScalar, isSeq, parseDocument, visit } from 'yaml';
import { SQL_HOLE } from '../../flows/paths/sql-read.js';
import type { PathFindingV2 } from '../transfers.js';
import {
  Fields,
  MAIL,
  NOBODY_KNOWS,
  findingsOf,
  hostOfAddress,
  looksLikeHost,
  recipientOfHost,
  recipientOfVariable,
  unlisted,
  type BesideContext,
  type BesideFile,
  type Origin,
  type Recipient,
  type Rows,
} from './common.js';

const MAX_SIZE = 500_000;
const SHELL_FILE = /\.(?:sh|bash|zsh|ksh)$/i;
const CI_FILE =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.gitlab\/ci\/.+\.ya?ml|\.circleci\/config\.ya?ml|bitbucket-pipelines\.ya?ml)$/i;

export const isShellScript = (path: string, text?: string): boolean =>
  SHELL_FILE.test(path) || /^#!\s*\S*(?:\/|env\s+)(?:ba|z|k|da)?sh\b/.test(text ?? '');
export const isCiFile = (path: string): boolean => CI_FILE.test(path);

/** `$` inside of single quotes: no variable. */
const LITERAL_DOLLAR = '\u0001';

interface Data {
  origins: Origin[];
  /** Encrypted on the way. */
  hidden: boolean;
}
const NOTHING: Data = { origins: [], hidden: false };
const join = (list: readonly (Data | undefined)[]): Data => {
  const some = list.filter((d): d is Data => d !== undefined && d.origins.length > 0);
  return {
    origins: some.flatMap((d) => d.origins),
    hidden: some.length > 0 && some.every((d) => d.hidden),
  };
};

interface Statement {
  text: string;
  line: number;
  /** The text of a here-document that this line begins. */
  here?: string | undefined;
}

/** Lines as the shell reads them: joined after `\`, without comments, a here-document beside its line. */
function statements(text: string, firstLine = 1): Statement[] {
  const rows = text.split(/\r?\n/);
  const out: Statement[] = [];
  for (let i = 0; i < rows.length; i++) {
    const line = firstLine + i;
    let row = rows[i] ?? '';
    while (/(?:^|[^\\])\\$/.test(row) && i + 1 < rows.length)
      row = row.slice(0, -1) + (rows[++i] ?? '');
    // a quoted text that goes on in the next lines: an SQL query written in several lines
    while (isOpen(row) && i + 1 < rows.length) row += `\n${rows[++i] ?? ''}`;
    const here = /<<-?\s*(["']?)([A-Za-z_]\w*)\1/.exec(uncommented(row));
    let body: string | undefined;
    if (here?.[2] !== undefined && !/<<</.test(row)) {
      const lines: string[] = [];
      while (i + 1 < rows.length && (rows[i + 1] ?? '').trim() !== here[2])
        lines.push(rows[++i] ?? '');
      i++;
      body = here[1] === '' ? lines.join('\n') : lines.join('\n').replaceAll('$', LITERAL_DOLLAR);
      row = row.replace(here[0], ' ');
    }
    for (const part of split(uncommented(row), /^(?:;|&&|\|\||&(?!>)|\n)/))
      if (part.trim() !== '') out.push({ text: part.trim(), line, here: body });
  }
  return out;
}

/** Is a quote of this text still open at its end? */
function isOpen(text: string): boolean {
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (c === '\\' && quote !== "'") i++;
    else if (quote !== '') quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(text[i - 1] ?? ''))) return false;
  }
  return quote !== '';
}

function uncommented(row: string): string {
  let quote = '';
  for (let i = 0; i < row.length; i++) {
    const c = row[i] ?? '';
    if (c === '\\' && quote !== "'") i++;
    else if (quote !== '') quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(row[i - 1] ?? ''))) return row.slice(0, i);
  }
  return row;
}

/** Cuts at an operator that stands outside of quotes, `$( … )` and backticks. */
function split(text: string, operator: RegExp): string[] {
  const out: string[] = [];
  let [quote, depth, start] = ['', 0, 0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (c === '\\' && quote !== "'") i++;
    else if (quote === "'" || quote === '`') quote = c === quote ? '' : quote;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (quote === '"') quote = c === '"' && depth === 0 ? '' : quote;
    else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (depth === 0 && !(c === '&' && /[<>]/.test(text[i - 1] ?? ''))) {
      const m = operator.exec(text.slice(i, i + 2));
      if (m) {
        out.push(text.slice(start, i));
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  out.push(text.slice(start));
  return out;
}

interface Word {
  /** Without its quotes. A `$` of single quotes is `LITERAL_DOLLAR`. */
  text: string;
  /** `>`, `>>`, `<`, `<<<`: the next word is its file or its text. */
  op?: string | undefined;
}

function words(stage: string): Word[] {
  const out: Word[] = [];
  let [current, has, quote, depth] = ['', false, '', 0];
  const end = (): void => {
    if (has) out.push({ text: current });
    [current, has] = ['', false];
  };
  for (let i = 0; i < stage.length; i++) {
    const c = stage[i] ?? '';
    if (depth > 0) {
      current += c;
      if (c === '(') depth++;
      else if (c === ')') depth--;
      continue;
    }
    if (quote === "'") {
      if (c === "'") quote = '';
      else current += c === '$' ? LITERAL_DOLLAR : c;
    } else if (c === '\\' && i + 1 < stage.length) {
      const next = stage[++i] ?? '';
      current += next === '$' ? LITERAL_DOLLAR : next;
      has = true;
    } else if (c === '$' && stage[i + 1] === '(') {
      current += '$(';
      depth = 1;
      i++;
      has = true;
    } else if (quote === '"') {
      if (c === '"') quote = '';
      else current += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) end();
    else if (c === '>' || c === '<') {
      // `2>file`, `&>file`: the number or the `&` belongs to the operator
      if (/^(?:\d|&)$/.test(current)) [current, has] = ['', false];
      end();
      let op = c;
      while (stage[i + 1] === c) op += stage[++i];
      if (stage[i + 1] === '&') {
        // `2>&1`: no file
        i++;
        while (/[\d-]/.test(stage[i + 1] ?? '')) i++;
        continue;
      }
      out.push({ text: '', op });
    } else {
      current += c;
      has = true;
    }
  }
  end();
  return out;
}

const VARIABLE = /\$(?:\{([A-Za-z_]\w*)(?:[:#%/][^}]*)?\}|([A-Za-z_]\w*))/g;
const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Options of each program that take a value as the next word. Others are flags. */
const TAKES_VALUE: Readonly<Record<string, RegExp>> = {
  curl: /^(?:-[HuXoAebcKmwxErCYyzD]|--(?:header|user|request|output|user-agent|referer|cookie|cookie-jar|config|max-time|connect-timeout|retry|retry-delay|retry-max-time|write-out|cacert|cert|key|proxy|oauth2-bearer|limit-rate|range|resolve|interface|proxy-user|mail-from|mail-rcpt|aws-sigv4|netrc-file|trace|trace-ascii|stderr|dump-header|unix-socket|ciphers|pass|cert-type|key-type|max-filesize|speed-limit|speed-time|output-dir))$/,
  wget: /^(?:-[OoPtTUaiQe]|--(?:header|user|password|output-document|output-file|directory-prefix|tries|timeout|user-agent|method|input-file|ca-certificate|certificate|private-key|http-user|http-password))$/,
  scp: /^-[PiocFlSJ]$/,
  rsync:
    /^(?:-[eT]|--(?:rsh|exclude|include|exclude-from|include-from|files-from|log-file|password-file|port|bwlimit|timeout|temp-dir|partial-dir|chmod|chown|max-size|min-size|link-dest|compare-dest|backup-dir|suffix|out-format|rsync-path))$/,
  ssh: /^-[piolFJLRDEcmbeWwSQBI]$/,
  psql: /^(?:-[dhpUFRTPvLo]|--(?:dbname|host|port|username|field-separator|record-separator|table-attr|pset|set|variable|log-file|output))$/,
  mysql:
    /^(?:-[uhPSD]|--(?:user|host|port|socket|database|default-character-set|defaults-file|defaults-extra-file))$/,
  dump: /^(?:-[uhPSUpdnNEFjZ]|--(?:user|host|port|socket|username|dbname|schema|exclude-schema|encoding|format|jobs|compress|default-character-set|defaults-file|defaults-extra-file|where|exclude-table|exclude-table-data|role))$/,
  mail: /^-[sScbrSqfFhQ]$/,
  nc: /^-[pswiIOTXxq]$/,
};

class Script {
  private readonly out: PathFindingV2[] = [];
  private readonly fields: Fields;
  /** What a variable holds, what stands in a file, and the text of a variable that is written out. */
  private readonly vars = new Map<string, Data>();
  private readonly files = new Map<string, Data>();
  private readonly values = new Map<string, string>();

  constructor(
    private readonly path: string,
    private readonly ctx: BesideContext,
  ) {
    this.fields = new Fields(ctx);
  }

  get findings(): PathFindingV2[] {
    return this.out;
  }

  run(text: string, firstLine = 1): void {
    for (const s of statements(text, firstLine)) this.statement(s);
  }

  private statement(s: Statement): void {
    let text = s.text
      .replace(/^(?:(?:then|do|else|elif|if|while|until|time|sudo|exec|nohup|!|\{|\()\s+)+/, '')
      .replace(/^(?:export|local|declare(?:\s+-\w+)*|readonly|typeset)\s+/, '');
    // `NAME=value` and `NAME=$(…)`, alone or before a command
    for (;;) {
      const m =
        /^([A-Za-z_]\w*)=((?:"(?:[^"\\]|\\.)*"|'[^']*'|\$\((?:[^()]|\([^()]*\))*\)|`[^`]*`|[^\s"'`$]|\$(?!\())*)(?:\s+|$)/.exec(
          text,
        );
      if (!m?.[1]) break;
      this.assign(m[1], m[2] ?? '', s);
      text = text.slice(m[0].length);
    }
    if (text !== '') this.pipeline(text, s);
  }

  private assign(name: string, raw: string, s: Statement): void {
    const [word] = words(raw);
    const value = word?.text ?? '';
    const data = this.dataIn(value, s);
    if (data.origins.length > 0) this.vars.set(name, data);
    else this.vars.delete(name);
    if (/^\$\(|`/.test(value) && data.origins.length > 0) this.values.delete(name);
    else this.values.set(name, this.expand(value));
  }

  /** The text of a word with every variable that the script itself has set to a text. */
  private expand(text: string): string {
    return text.replace(VARIABLE, (all, a: string | undefined, b: string | undefined) => {
      const value = this.values.get(a ?? b ?? '');
      return value === undefined || value.length > 500 ? all : value;
    });
  }

  /** What a word brings along: the variables in it, and the commands in `$( … )`. */
  private dataIn(text: string, s: Statement): Data {
    const found: (Data | undefined)[] = [];
    for (const m of text.matchAll(VARIABLE)) found.push(this.vars.get(m[1] ?? m[2] ?? ''));
    for (const inner of commandsIn(text))
      found.push(this.pipeline(inner, { ...s, here: undefined }));
    return join(found);
  }

  private file(name: string): Data | undefined {
    const key = this.expand(name);
    const exact = this.files.get(key);
    if (exact) return exact;
    // a folder: every file that the script wrote into it
    const folder = key.replace(/\/?$/, '/');
    const inside = [...this.files].filter(([f]) => f.startsWith(folder)).map(([, d]) => d);
    return inside.length > 0 ? join(inside) : undefined;
  }

  private write(name: string, data: Data, isMore = false): void {
    const key = this.expand(name);
    if (key === '/dev/null' || key === '') return;
    const all = isMore ? join([this.files.get(key), data]) : data;
    if (all.origins.length > 0) this.files.set(key, all);
    else this.files.delete(key);
  }

  /** A pipe: what each program writes is what the next one reads. Gives back what the last one writes. */
  private pipeline(text: string, s: Statement): Data {
    let flowing: Data = NOTHING;
    for (const stage of split(text, /^\|(?!\|)&?/)) {
      const all = words(stage.trim());
      const args: string[] = [];
      let [input, typed] = [undefined as Data | undefined, s.here];
      const outputs: { file: string; isMore: boolean }[] = [];
      for (let i = 0; i < all.length; i++) {
        const w = all[i];
        if (w === undefined) continue;
        if (w.op === undefined) args.push(w.text);
        else {
          const target = all[++i]?.text ?? '';
          if (w.op === '>' || w.op === '>>') outputs.push({ file: target, isMore: w.op === '>>' });
          else if (w.op === '<') input = this.file(target);
          else if (w.op === '<<<') {
            typed = target;
            input = this.dataIn(target, s);
          }
        }
      }
      if (typed !== undefined && input === undefined) input = this.dataIn(typed, s);
      const stdin = join([flowing, input]);
      flowing = this.command(args, stdin, typed, s);
      for (const o of outputs) {
        this.write(o.file, flowing, o.isMore);
        flowing = NOTHING;
      }
    }
    return flowing;
  }

  private send(data: Data, recipient: Recipient, s: Statement): void {
    if (data.origins.length === 0) return;
    this.out.push(
      ...findingsOf(data.origins, recipient, { file: this.path, line: s.line }, data.hidden),
    );
  }

  /** The address of a program that sends: a host, a variable, or one that only the run knows. */
  private addressOf(word: string): Recipient {
    const text = this.expand(word);
    const variable = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(text);
    if (variable) return recipientOfVariable(variable[1] ?? variable[2] ?? '', this.ctx);
    const host =
      hostOfAddress(text.replace(/\$\{?\w+\}?|\$\([^)]*\)/g, '\ufffc')) ??
      (looksLikeHost(text.split(/[/:?]/)[0] ?? '')
        ? (text.split(/[/:?]/)[0] ?? '').toLowerCase()
        : undefined);
    return host === undefined ? NOBODY_KNOWS : recipientOfHost(host, this.ctx);
  }

  /** `user@host:/path` of scp and rsync, `user@host` of ssh. */
  private remoteOf(word: string, isBare = false): Recipient | undefined {
    const text = this.expand(word);
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return this.addressOf(text);
    const m = isBare
      ? /^(?:[^@:/\s]+@)?([^@:/\s]+)$/.exec(text)
      : /^(?:[^@:/\s]+@)?([^@:/\s]{2,}):/.exec(text);
    if (!m?.[1]) return undefined;
    const variable = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(m[1]);
    if (variable?.[1]) return recipientOfVariable(variable[1], this.ctx);
    return /^[a-z0-9.-]+$/i.test(m[1])
      ? recipientOfHost(m[1].toLowerCase(), this.ctx)
      : NOBODY_KNOWS;
  }

  /** The words that are no option and no value of one. `=`: `--name=value` is one word. */
  private plain(args: readonly string[], takes: RegExp | undefined): string[] {
    const out: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i] ?? '';
      if (a === '--') return [...out, ...args.slice(i + 1)];
      if (!a.startsWith('-') || a === '-') out.push(a);
      else if (takes?.test(a) === true) i++;
    }
    return out;
  }

  /** The value of an option: `-c X`, `--command X`, `--command=X`, `-cX`. */
  private option(args: readonly string[], short: string | undefined, long: string): string[] {
    const out: string[] = [];
    args.forEach((a, i) => {
      if (a === `--${long}` || (short !== undefined && a === `-${short}`))
        out.push(args[i + 1] ?? '');
      else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
      else if (
        short !== undefined &&
        a.startsWith(`-${short}`) &&
        !a.startsWith('--') &&
        a.length > 2
      )
        out.push(a.slice(2));
    });
    return out;
  }

  private sql(text: string, toStdout: Data[], s: Statement): void {
    const holes = text.replaceAll(LITERAL_DOLLAR, '$').replace(VARIABLE, SQL_HOLE);
    for (const part of holes.split(/;\s*(?=\S)|\n(?=\s*\\)/)) {
      const query = part.trim().replace(/;$/, '');
      const copy =
        /^\\?copy\s+(?:\(([\s\S]+)\)|((?:["`]?[\w$]+["`]?\.)*["`]?[\w$]+["`]?)(?:\s*\([^)]*\))?)\s+to\s+(?:'([^']*)'|"([^"]*)"|(stdout|pstdout|program)\b)?/i.exec(
          query,
        );
      if (copy) {
        const rows =
          copy[1] !== undefined
            ? this.fields.query(copy[1])
            : this.fields.rowsOf((copy[2] ?? '').replace(/["`]/g, ''));
        const data: Data = { origins: rows?.all() ?? [], hidden: false };
        const file = copy[3] ?? copy[4];
        if (file !== undefined) this.write(file, data);
        else toStdout.push(data);
        continue;
      }
      const rows: Rows | undefined = this.fields.query(query);
      if (!rows) continue;
      const data: Data = { origins: rows.all(), hidden: false };
      const outfile = /\binto\s+outfile\s+'([^']+)'/i.exec(query)?.[1];
      if (outfile !== undefined) this.write(outfile, data);
      else toStdout.push(data);
    }
  }

  private command(
    given: readonly string[],
    stdin: Data,
    typed: string | undefined,
    s: Statement,
  ): Data {
    let args = [...given];
    while (
      /^[A-Za-z_]\w*=/.test(args[0] ?? '') ||
      /^(?:sudo|exec|nohup|time|env|command|then|do|else)$/.test(args[0] ?? '')
    )
      args = args.slice(1);
    // inside of a container or over there: the program that is started is what counts
    if (/^(?:docker|docker-compose|podman|kubectl)$/.test(basename(args[0] ?? ''))) {
      const at = args.findIndex((a, i) => i > 0 && KNOWN.test(basename(a)));
      if (at < 0) return NOTHING;
      args = args.slice(at);
    }
    const name = basename(args[0] ?? '');
    const rest = args.slice(1);
    const inWords = (): Data => join(rest.map((a) => this.dataIn(a, s)));

    switch (name) {
      case 'psql':
      case 'mysql':
      case 'mariadb':
      case 'sqlite3':
      case 'sqlcmd': {
        const out: Data[] = [];
        const queries = [
          ...this.option(
            rest,
            name === 'psql' ? 'c' : name === 'sqlcmd' ? 'Q' : 'e',
            name === 'psql' ? 'command' : 'execute',
          ),
          ...(typed === undefined ? [] : [typed]),
          ...(name === 'sqlite3' ? rest.filter((a) => /^\s*select\b/i.test(a)) : []),
        ];
        for (const q of queries) this.sql(q, out, s);
        const all = join(out);
        const [file] = name === 'psql' ? this.option(rest, 'o', 'output') : [];
        if (file !== undefined) {
          this.write(file, all);
          return NOTHING;
        }
        return all;
      }
      case 'pg_dump':
      case 'pg_dumpall':
      case 'mysqldump':
      case 'mariadb-dump': {
        if (
          rest.some(
            (a) => /^(?:-s|--schema-only|--no-data)$/.test(a) || (name !== 'pg_dump' && a === '-d'),
          )
        )
          return NOTHING;
        const isPg = name.startsWith('pg_');
        const named = isPg
          ? this.option(rest, 't', 'table')
          : rest.some((a) => /^(?:-A|-B|--all-databases|--databases)$/.test(a))
            ? []
            : this.plain(rest, TAKES_VALUE.dump).slice(1);
        const tables = named.map((t) => t.replace(/["`]/g, '')).filter((t) => /^[\w.$]+$/.test(t));
        const origins =
          named.length === 0
            ? this.fields.everything()
            : tables.flatMap((t) => this.fields.table(t));
        const data: Data = { origins, hidden: false };
        const [file] = isPg
          ? this.option(rest, 'f', 'file')
          : this.option(rest, 'r', 'result-file');
        if (file !== undefined) {
          this.write(file, data);
          return NOTHING;
        }
        return data;
      }
      case 'mongoexport': {
        const [collection] = this.option(rest, 'c', 'collection');
        const data: Data = {
          origins: collection === undefined ? [] : this.fields.table(collection),
          hidden: false,
        };
        const [file] = this.option(rest, 'o', 'out');
        if (file === undefined) return data;
        this.write(file, data);
        return NOTHING;
      }

      // ---------------------------------------------------------------- what only passes on
      case 'cat':
      case 'zcat':
      case 'gzcat': {
        const named = this.plain(rest, undefined).filter((a) => a !== '-');
        return join([...named.map((f) => this.file(f)), named.length === 0 ? stdin : undefined]);
      }
      case 'tee': {
        for (const f of this.plain(rest, undefined)) this.write(f, stdin, rest.includes('-a'));
        return stdin;
      }
      case 'gzip':
      case 'bzip2':
      case 'xz':
      case 'zstd':
      case 'pigz': {
        const named = this.plain(rest, undefined);
        for (const f of named) {
          const data = this.file(f);
          const ext =
            name === 'bzip2' ? 'bz2' : name === 'zstd' ? 'zst' : name === 'xz' ? 'xz' : 'gz';
          if (data) this.write(`${this.expand(f)}.${ext}`, data);
        }
        return named.length === 0 || rest.some((a) => /^-\w*c|^--stdout$/.test(a))
          ? join([stdin, ...named.map((f) => this.file(f))])
          : NOTHING;
      }
      case 'cp':
      case 'mv': {
        const named = this.plain(rest, undefined);
        const to = named.pop();
        const data = join(named.map((f) => this.file(f)));
        if (to !== undefined && data.origins.length > 0)
          this.write(/\/$/.test(to) ? `${to}${basename(named[0] ?? '')}` : to, data);
        return NOTHING;
      }
      case 'tar':
      case 'zip':
      case '7z': {
        const named = this.plain(rest, name === 'tar' ? /^-C$/ : undefined);
        const tarFile =
          name === 'tar'
            ? (this.option(rest, 'f', 'file')[0] ??
              rest.find((a, i) => /^-?\w*f$/.test(rest[i - 1] ?? '')))
            : undefined;
        const archive = name === 'tar' ? tarFile : name === '7z' ? named[1] : named[0];
        const data = join(named.filter((f) => f !== archive).map((f) => this.file(f)));
        if (
          archive !== undefined &&
          archive !== '-' &&
          /^-?\w*c|^a$|^zip$/.test(name === 'zip' ? 'zip' : (rest[0] ?? ''))
        ) {
          this.write(archive, data);
          return NOTHING;
        }
        return archive === '-' || archive === undefined ? data : NOTHING;
      }
      case 'gpg':
      case 'age':
      case 'ccrypt':
      case 'openssl': {
        const isEncryption =
          name !== 'openssl' || rest[0] === 'enc' || rest[0] === 'smime' || rest[0] === 'cms';
        if (!isEncryption) return NOTHING;
        const named = this.plain(
          rest,
          /^(?:-[orRikp]|--(?:output|recipient|passphrase|passphrase-file|batch)|-in|-out|-k|-pass|-kfile|-recip)$/,
        );
        const data = join([
          stdin,
          ...named.map((f) => this.file(f)),
          ...this.option(rest, undefined, 'in').map((f) => this.file(f)),
        ]);
        const hidden: Data = {
          origins: data.origins,
          hidden: !rest.some((a) => /^(?:-d|--decrypt)$/.test(a)),
        };
        const [file] = [
          ...this.option(rest, 'o', 'output'),
          ...rest.flatMap((a, i) => (a === '-out' ? [rest[i + 1] ?? ''] : [])),
        ];
        if (file === undefined) return hidden;
        this.write(file, hidden);
        return NOTHING;
      }
      case 'sort':
      case 'uniq':
      case 'head':
      case 'tail':
      case 'grep':
      case 'egrep':
      case 'sed':
      case 'awk':
      case 'gawk':
      case 'cut':
      case 'tr':
      case 'jq':
      case 'base64':
      case 'iconv':
      case 'column':
      case 'pv':
      case 'csvcut':
      case 'gunzip':
      case 'tac':
      case 'paste':
      case 'xargs':
      case 'dos2unix': {
        const named = this.plain(rest, undefined).map((f) => this.file(f));
        return join([stdin, ...named]);
      }
      case 'echo':
      case 'printf':
        return inWords();

      // ---------------------------------------------------------------- what sends
      case 'curl': {
        const sent: (Data | undefined)[] = [];
        const value = (v: string): void => {
          const from = /^(?:[^=@<]*=)?[@<](.*)$/.exec(v);
          if (from?.[1] === '-') sent.push(stdin);
          else if (from?.[1] !== undefined) sent.push(this.file(from[1]));
          sent.push(this.dataIn(v, s));
        };
        let url: string | undefined;
        for (let i = 0; i < rest.length; i++) {
          const a = rest[i] ?? '';
          const next = (): string => rest[++i] ?? '';
          if (
            /^(?:-d|--data(?:-raw|-binary|-urlencode|-ascii)?|--json|-F|--form|--form-string)$/.test(
              a,
            )
          )
            value(next());
          else if (/^(?:-T|--upload-file)$/.test(a)) {
            const f = next();
            sent.push(f === '-' ? stdin : this.file(f), this.dataIn(f, s));
          } else if (a === '--url') url = next();
          else if (/^-[dFT]./.test(a) && !a.startsWith('--')) {
            if (a[1] === 'T') sent.push(a.slice(2) === '-' ? stdin : this.file(a.slice(2)));
            else value(a.slice(2));
          } else if (/^--(?:data(?:-raw|-binary|-urlencode)?|json|form)=/.test(a))
            value(a.slice(a.indexOf('=') + 1));
          else if (TAKES_VALUE.curl?.test(a) === true) i++;
          else if (!a.startsWith('-')) url ??= a;
        }
        if (url === undefined) return NOTHING;
        this.send(join([...sent, this.dataIn(url, s)]), this.addressOf(url), s);
        return NOTHING;
      }
      case 'wget': {
        const sent = [
          ...[
            ...this.option(rest, undefined, 'post-file'),
            ...this.option(rest, undefined, 'body-file'),
          ].map((f) => this.file(f)),
          ...[
            ...this.option(rest, undefined, 'post-data'),
            ...this.option(rest, undefined, 'body-data'),
          ].map((t) => this.dataIn(t, s)),
        ];
        const [url] = this.plain(
          rest.filter((a, i) => !/^--(?:post|body)-(?:file|data)$/.test(rest[i - 1] ?? '')),
          TAKES_VALUE.wget,
        );
        if (url === undefined) return NOTHING;
        this.send(join([...sent, this.dataIn(url, s)]), this.addressOf(url), s);
        return NOTHING;
      }
      case 'http':
      case 'https':
      case 'xh': {
        const named = this.plain(
          rest,
          /^(?:-a|--auth|-o|--output|--session|--timeout|--proxy|--verify|--cert)$/,
        );
        const url = named.find((a) => !/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(a));
        if (url === undefined) return NOTHING;
        const items = named.filter((a) => a !== url);
        const sent = [
          stdin,
          ...items.map((a) => this.dataIn(a, s)),
          ...items.map((a) =>
            /[@<]/.test(a) ? this.file(a.slice(a.search(/[@<]/) + 1)) : undefined,
          ),
        ];
        this.send(join(sent), this.addressOf(url), s);
        return NOTHING;
      }
      case 'mail':
      case 'mailx':
      case 's-nail':
      case 'mutt':
      case 'neomutt':
      case 'sendmail':
      case 'msmtp':
      case 'ssmtp':
      case 'swaks':
      case 'sendemail':
      case 'mpack': {
        const attached = [
          ...this.option(rest, 'a', 'attach'),
          ...this.option(rest, 'A', 'attach'),
          ...(name === 'mpack' ? this.plain(rest, /^-[sdmco]$/).slice(0, 1) : []),
        ].map((f) => this.file(f));
        this.send(join([stdin, ...attached, inWords()]), MAIL, s);
        return NOTHING;
      }
      case 'scp':
      case 'rsync': {
        const named = this.plain(rest, TAKES_VALUE[name]);
        const to = named.pop();
        const recipient = to === undefined ? undefined : this.remoteOf(to);
        if (recipient === undefined) return NOTHING;
        this.send(
          join([...named.map((f) => this.file(f)), ...named.map((f) => this.dataIn(f, s))]),
          recipient,
          s,
        );
        return NOTHING;
      }
      case 'ssh': {
        const named = this.plain(rest, TAKES_VALUE.ssh);
        const recipient = named[0] === undefined ? undefined : this.remoteOf(named[0], true);
        if (recipient !== undefined)
          this.send(join([stdin, ...named.slice(1).map((a) => this.dataIn(a, s))]), recipient, s);
        return NOTHING;
      }
      case 'sftp':
      case 'lftp':
      case 'ftp':
      case 'ncftpput': {
        const named = this.plain(rest, /^-[upPbeci]$/);
        const host = named.find((a) => this.remoteOf(a, true) !== undefined && !this.file(a));
        const script = [typed ?? '', ...rest].join('\n');
        const put = [...script.matchAll(/\bm?put\s+(?:-\w+\s+)*(\S+)/g)].map((m) =>
          this.file(m[1] ?? ''),
        );
        const listed = name === 'ncftpput' ? named.slice(2).map((f) => this.file(f)) : [];
        const recipient =
          host === undefined ? NOBODY_KNOWS : (this.remoteOf(host, true) ?? NOBODY_KNOWS);
        this.send(
          join([...put, ...listed, name === 'ftp' || name === 'sftp' ? undefined : stdin]),
          recipient,
          s,
        );
        return NOTHING;
      }
      case 'nc':
      case 'ncat':
      case 'netcat': {
        const [host] = this.plain(rest, TAKES_VALUE.nc);
        const recipient = host === undefined ? undefined : this.remoteOf(host, true);
        if (recipient !== undefined) this.send(stdin, recipient, s);
        return NOTHING;
      }
      case 'aws':
      case 'gsutil':
      case 'gcloud':
      case 'az':
      case 'rclone':
      case 's3cmd':
      case 'mc': {
        // a store in a cloud: whose account that is, the script does not say
        const named = this.plain(
          rest,
          /^--(?:profile|region|endpoint-url|file|container-name|account-name|name)$/,
        );
        const files = [...named, ...this.option(rest, 'f', 'file')];
        const isUpload = /\b(?:cp|mv|sync|put|copy|copyto|upload|upload-batch|rsync)\b/.test(
          rest.join(' '),
        );
        if (isUpload)
          this.send(
            join([
              ...files.map((f) => (f === '-' ? stdin : this.file(f))),
              ...files.map((f) => this.dataIn(f, s)),
            ]),
            unlisted(name === 'aws' ? 'aws s3' : name),
            s,
          );
        return NOTHING;
      }
      default:
        return NOTHING;
    }
  }
}

/** Programs that are looked for behind `docker exec` and the like. */
const KNOWN =
  /^(?:psql|mysql|mariadb|pg_dump|pg_dumpall|mysqldump|mariadb-dump|mongoexport|sqlite3|curl|wget|mail|mailx|scp|rsync)$/;

/** The texts of every `$( … )` and `` ` … ` `` of a word. */
function commandsIn(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
      let [depth, j] = [1, i + 2];
      for (; j < text.length && depth > 0; j++)
        depth += text[j] === '(' ? 1 : text[j] === ')' ? -1 : 0;
      out.push(text.slice(i + 2, j - 1));
      i = j - 1;
    }
  }
  for (const m of text.matchAll(/`([^`]+)`/g)) out.push(m[1] ?? '');
  return out;
}

/** The commands of a CI file, each with the line it begins in: `run:` of GitHub, `script:` of GitLab. */
function ciSteps(text: string): { text: string; line: number }[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, merge: true, uniqueKeys: false });
  const out: { text: string; line: number }[] = [];
  const add = (node: unknown): void => {
    if (!isScalar(node) || typeof node.value !== 'string' || !node.range) return;
    const first = lines.linePos(node.range[0]).line;
    // the text of a block begins in the line after `|` or `>`
    const isBlock = node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED';
    out.push({ text: node.value, line: first + (isBlock ? 1 : 0) });
  };
  visit(doc, {
    Pair(_, pair) {
      const key = isScalar(pair.key) ? pair.key.value : undefined;
      if (
        typeof key !== 'string' ||
        !/^(?:run|script|before_script|after_script|command)$/.test(key)
      )
        return;
      if (isSeq(pair.value)) for (const item of pair.value.items) add(item);
      else add(pair.value);
    },
  });
  return out;
}

/** The ways of a shell script or of the steps of a CI file. Undefined: the file is neither. */
export function shellFindings(file: BesideFile, ctx: BesideContext): PathFindingV2[] | undefined {
  const isCi = isCiFile(file.path);
  if ((!isCi && !isShellScript(file.path, file.text.slice(0, 200))) || file.text.length > MAX_SIZE)
    return undefined;
  const script = new Script(file.path, ctx);
  try {
    if (isCi) for (const step of ciSteps(file.text)) script.run(step.text, step.line);
    else script.run(file.text);
  } catch {
    // a text that cannot be read as a script says nothing
    return script.findings;
  }
  return script.findings;
}
