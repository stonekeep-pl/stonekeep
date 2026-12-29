/**
 * Files that a change touched and that nothing here has read. A green result must not look like a
 * checked one, so every such file is named with the reason.
 *
 * Only files that cannot carry a data flow are left out, by a closed list: pictures, fonts, styles,
 * documents, lock files and settings. A kind of file that nobody has thought of is named.
 */

import { DECLARATIONS, TS_FILE, isAnalysedCode } from '../flows/paths/files.js';
import { isComponentFile } from './component.js';

export const UNREAD_REASONS = [
  /** A programming or template language that is not analysed. */
  'language',
  /** A component whose script was read and whose markup changed. */
  'markup',
  /** A kind of file that this program does not know. */
  'unknown-type',
  /** A schema in a form that is not read. */
  'form',
  'syntax',
  'size',
  'binary',
  /** A pipe or a device in place of the file: what it holds nobody can see, and it is never opened. */
  'not-regular',
  /** `@generated` at the top: the analysis skips it. */
  'generated',
  /** Left out by `exclude` in the settings. */
  'excluded',
  /** In a directory that is never read, such as `dist`. */
  'directory',
  /** Code in a project without the section `flows`. */
  'settings',
  /** A test. It handles no data of people, so the analysis does not read it. */
  'test',
  /** Somebody else's code in one file, minified. */
  'library',
  'link',
  'submodule',
  /** Out of time or too deeply nested. */
  'not-finished',
  /** Code that was read before, or that code imports, under a name or in a place that is not read. */
  'renamed',
] as const;
export type UnreadReason = (typeof UNREAD_REASONS)[number];

export interface UnreadFile {
  file: string;
  reason: UnreadReason;
  /** Name of the language, the form or the directory. Ours, never text of the file. */
  name?: string | undefined;
  /** It should have been read, or this very change put it out of the check: a gap and not a remark. */
  meant?: true | undefined;
}

const LANGUAGES: Readonly<Record<string, string>> = {
  Vue: 'vue',
  Svelte: 'svelte',
  Astro: 'astro',
  MDX: 'mdx',
  Python: 'py pyw pyi ipynb',
  Ruby: 'rb erb rake haml slim',
  Java: 'java jsp',
  Kotlin: 'kt kts',
  Scala: 'scala sc',
  Groovy: 'groovy gradle',
  Go: 'go',
  'C#': 'cs csx cshtml razor',
  'Visual Basic': 'vb vbs bas',
  'F#': 'fs fsx',
  Rust: 'rs',
  Swift: 'swift',
  'Objective-C': 'm mm',
  'C i C++': 'c cc cpp cxx h hh hpp',
  Perl: 'pl pm',
  Lua: 'lua',
  Dart: 'dart',
  Elixir: 'ex exs eex heex',
  Erlang: 'erl',
  Clojure: 'clj cljs cljc',
  R: 'r rmd',
  Delphi: 'pas dpr',
  ABAP: 'abap',
  COBOL: 'cbl cob',
  'skrypt powłoki': 'sh bash zsh fish ksh',
  PowerShell: 'ps1 psm1',
  'skrypt Windows': 'bat cmd',
  'szablon strony': 'ejs hbs handlebars mustache twig liquid njk pug jinja j2 tpl ftl vm',
  GraphQL: 'graphql gql',
};
const LANGUAGE_OF = new Map(
  Object.entries(LANGUAGES).flatMap(([name, exts]) => exts.split(' ').map((e) => [e, name])),
);

/** Shown in the guide: `packages/docs/zmiany.md`. */
const QUIET_EXTENSIONS = new Set(
  [
    'png jpg jpeg gif webp avif bmp ico icns svg tif tiff psd ai fig sketch',
    'woff woff2 ttf otf eot',
    'mp3 mp4 wav ogg webm mov avi',
    'css scss sass less styl pcss',
    'md markdown rst adoc asciidoc txt pdf doc docx odt rtf tex',
    'lock lockb sum',
    'json json5 jsonc yaml yml toml ini cfg conf properties env xml xsd xsl csv tsv po pot mo strings resx sarif',
    'map snap',
  ].flatMap((x) => x.split(' ')),
);
/**
 * A copy that this program leaves beside its own settings before it writes into them
 * (`stonekeep.connector.yaml.kopia-1`, `.github/workflows/stonekeep.yml.kopia-1`): as quiet as the file it
 * copies. Only its own names, and only settings: `x.ts.kopia-1` stays a file that nobody checked.
 */
const OWN_BACKUP = /^stonekeep[.-]?[\w.-]*\.(?:ya?ml|json)\.kopia-\d+$/;
/** Without an extension, or with one that says nothing. */
const QUIET_NAMES =
  /^(?:\..+|licen[cs]e|copying|notice|authors|contributors|codeowners|readme|changelog|version|dockerfile|containerfile|makefile|procfile|go\.mod|dockerfile\..+)$/i;
const CODE_NAMES: Readonly<Record<string, string>> = {
  jenkinsfile: 'Groovy',
  vagrantfile: 'Ruby',
  rakefile: 'Ruby',
  gemfile: 'Ruby',
};
/** A page is a document until it runs something or sends a form. */
const ACTIVE_PAGE = /<script\b|<form\b|\son[a-z]+\s*=|\{\{|<\?|<%/i;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const extensionOf = (path: string): string =>
  /\.([^.]+)$/.exec(nameOf(path))?.[1]?.toLowerCase() ?? '';

/** Also a declaration file: its name promises types, and only its text can tell. */
export const isTypeScriptFile = (path: string): boolean => TS_FILE.test(path);
export const isDeclarationFile = (path: string): boolean => DECLARATIONS.test(path);
/** What the first analysis reads: TypeScript only, also the script of a component. */
export const mayHoldTypeScript = (path: string): boolean =>
  isTypeScriptFile(path) || isComponentFile(path);
/** Read by the schema reader. */
export const isSchemaSource = (path: string): boolean => /\.(?:sql|prisma)$/i.test(path);

/**
 * What kind of file this is for the question "could data leave here?". `text` gives the beginning of
 * the file and is asked only when the name does not settle it; undefined for a binary file.
 */
export function kindOfFile(
  path: string,
  text: () => string | undefined,
):
  | { kind: 'quiet' | 'analysed' | 'schema' }
  | { kind: 'code'; name: string }
  | { kind: 'unknown'; name: string } {
  if (isDeclarationFile(path)) return { kind: 'quiet' };
  if (isAnalysedCode(path)) return { kind: 'analysed' };
  if (isSchemaSource(path)) return { kind: 'schema' };
  const name = nameOf(path);
  const ext = extensionOf(path);
  const named = CODE_NAMES[name.toLowerCase()];
  if (named !== undefined) return { kind: 'code', name: named };
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml')
    return ACTIVE_PAGE.test(text() ?? '')
      ? { kind: 'code', name: 'HTML ze skryptem lub formularzem' }
      : { kind: 'quiet' };
  const language =
    name.startsWith('.') && name.indexOf('.', 1) < 0 ? undefined : LANGUAGE_OF.get(ext);
  if (language !== undefined) return { kind: 'code', name: language };
  if (QUIET_NAMES.test(name) || QUIET_EXTENSIONS.has(ext) || OWN_BACKUP.test(name))
    return { kind: 'quiet' };
  if (text()?.startsWith('#!') === true) return { kind: 'code', name: 'skrypt' };
  return { kind: 'unknown', name: ext === '' ? '' : `.${ext}`.slice(0, 20) };
}

/** The reason as the end of a sentence, in Polish. */
export function unreadReason({ reason, name }: Pick<UnreadFile, 'reason' | 'name'>): string {
  switch (reason) {
    case 'language':
      // see `beside/shell.ts`: the commands that send are read, the rest of the script is not
      if (name === 'skrypt powłoki')
        return 'skrypt powłoki: Stonekeep czyta w nim tylko wysyłanie wyniku zapytania albo kopii bazy, reszty nie';
      return `${name ?? 'ten język'}: tego języka Stonekeep nie czyta`;
    case 'markup':
      return `${name ?? 'komponent'}: przeczytano skrypt, a zmienionej części poza nim Stonekeep nie czyta`;
    case 'unknown-type':
      return `nieznany rodzaj pliku${name ? ` (${name})` : ''}`;
    case 'form':
      return name ?? 'schemat w postaci, której Stonekeep nie czyta';
    case 'syntax':
      return 'błąd składni';
    case 'size':
      return 'plik jest za duży';
    case 'binary':
      return 'to nie jest plik tekstowy';
    case 'not-regular':
      return 'to nie jest zwykły plik (potok albo urządzenie)';
    case 'generated':
      return 'oznaczony jako wygenerowany';
    case 'excluded':
      return 'pominięty w ustawieniach (exclude)';
    case 'directory':
      return `katalog ${name ?? ''}, którego Stonekeep nie czyta`;
    case 'settings':
      return 'projekt nie ma sekcji flows, więc kodu nie sprawdzono';
    case 'test':
      return 'plik testów, którego analiza nie czyta';
    case 'library':
      return 'gotowa biblioteka w jednym pliku';
    case 'link':
      return 'dowiązanie do innego pliku';
    case 'submodule':
      return `osobne repozytorium (submodule)${name ? `, ${name}` : ''}; kodu z tego modułu nikt tu nie sprawdził`;
    case 'not-finished':
      return 'analizy nie udało się dokończyć';
    case 'renamed':
      return 'to kod, a jego nowa nazwa albo miejsce są poza kontrolą';
  }
}

/** The reason where it is the change that put the file out of the check. */
const BY_THIS_CHANGE: Partial<Record<UnreadReason, string>> = {
  language: 'skrypt przestał być w TypeScript, więc Stonekeep go już nie czyta',
  excluded: 'wyłączono go z kontroli w tej zmianie (exclude)',
  submodule: 'osobne repozytorium (submodule) dodano w tej zmianie',
};
/** What to do about a file that should have been read. */
const TO_DO: Partial<Record<UnreadReason, string>> = {
  language: 'Przywróć lang="ts" w znaczniku script.',
  excluded: 'Zapisz exclude osobną zmianą, którą ktoś zatwierdzi.',
  submodule: 'Sprawdź to repozytorium osobno.',
  binary: 'Usuń z niego znaki, które nie są tekstem.',
  'not-regular': 'Postaw w tym miejscu zwykły plik.',
  renamed: 'Przywróć nazwę i miejsce, w których Stonekeep czyta kod.',
  size: 'Podziel go na mniejsze.',
  syntax: 'Popraw go i uruchom sprawdzenie jeszcze raz.',
  link: 'Prowadzi do kodu spoza projektu, którego nikt tu nie sprawdził: dodaj ten kod do projektu albo sprawdź go osobno.',
  'not-finished':
    'Uruchom sprawdzenie jeszcze raz, gdy komputer jest mniej obciążony. Jeśli to się powtórzy, podziel plik na mniejsze.',
};

/** The first names, and how many are not shown. */
export const someFiles = (files: readonly string[]): string =>
  files.slice(0, 5).join(', ') + (files.length > 5 ? ` i jeszcze ${files.length - 5}` : '');

/** One sentence per reason, with the number of files. */
export function unreadGaps(files: readonly UnreadFile[]): string[] {
  const byReason = new Map<UnreadReason, UnreadFile[]>();
  for (const f of files) byReason.set(f.reason, [...(byReason.get(f.reason) ?? []), f]);
  return [...byReason.values()].map((group) => {
    const names = someFiles(group.map((f) => f.file));
    const [first] = group;
    const which =
      group.length === 1
        ? `zmienionego pliku: ${names}`
        : `zmienionych plików (${group.length}): ${names}`;
    return `Nie odczytano ${which}. Powód: ${first ? (BY_THIS_CHANGE[first.reason] ?? unreadReason(first)) : ''}. ${(first && TO_DO[first.reason]) ?? ''} Plik przejrzany ręcznie można dopuścić wyjątkiem unread-file w zasadach klienta.`;
  });
}

const few = (n: number): boolean => n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);

/** `2 zmienione pliki nie zostały sprawdzone` */
export const unreadCount = (n: number): string =>
  n === 1
    ? '1 zmieniony plik nie został sprawdzony'
    : few(n)
      ? `${n} zmienione pliki nie zostały sprawdzone`
      : `${n} zmienionych plików nie zostało sprawdzonych`;
