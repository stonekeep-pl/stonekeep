import { constants, copyFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  ambiguousText,
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  POLICY_FILENAME,
  StonekeepError,
  ROPA_FILENAME,
  createDataMap,
  draftPolicy,
  errorMessage,
  identityKey,
  listFiles,
  loadConfig,
  matchMap,
  printable,
  readDataMap,
  resolveConfig,
  ropaTemplate,
  scan,
  settledTypes,
  writeDataMap,
  ownFile,
  writeFileAtomic,
  type DataMap,
  git,
  gitFailed,
} from '@stonekeep/core';
import { nameOfProject } from './project-name.js';
import { CI_PACKAGE, checkedPaths, gitlabJob, planWorkflow } from './ci.js';
import { aheadOf, fromKit, speaking, versionFor } from './hint.js';
import { parserProblemPl } from './parser-pl.js';
import { serviceProposalLines } from './init-services.js';
import { mongoSeenEn, mongoSeenPl, mongoSigns } from './mongo-signs.js';
import { sqliteSeenEn, sqliteSeenPl } from './sqlite-pl.js';
import { sqliteSigns } from './sqlite-signs.js';
import { decisionsLeft, openLines, unknownCategoryLines } from './scan-text.js';
import { readTemplate, type Template } from './template-config.js';
import type { Io } from './index.js';

export interface InitFlags {
  lang?: string | undefined;
  /** auto (default) | github | gitlab | none */
  ci?: string | undefined;
  /** Configuration of another project whose rules are taken over. */
  from?: string | undefined;
  dryRun: boolean;
  force: boolean;
  /** For the tests: as if the program came from a pilot kit, or did not. Not an option of the command. */
  kit?: boolean | undefined;
}

type Lang = 'pl' | 'en';
type Ci = 'github' | 'gitlab' | 'none';

const SENSITIVE = new Set([
  'government_id',
  'financial',
  'health',
  'special_category',
  'credential',
]);

const CATEGORY: Record<Lang, Record<string, string>> = {
  pl: {
    contact: 'dane kontaktowe',
    identity: 'dane identyfikacyjne',
    government_id: 'numery identyfikacyjne (PESEL, NIP, dowód)',
    financial: 'dane finansowe',
    location: 'adresy i lokalizacja',
    online_identifier: 'identyfikatory internetowe',
    demographic: 'dane demograficzne',
    special_category: 'szczególne kategorie danych (art. 9)',
    health: 'dane o zdrowiu (art. 9)',
    credential: 'dane uwierzytelniające',
    other: 'inne dane o osobie',
  },
  en: {
    contact: 'contact details',
    identity: 'identification data',
    government_id: 'national IDs (PESEL, NIP, ID card)',
    financial: 'financial data',
    location: 'addresses and location',
    online_identifier: 'online identifiers',
    demographic: 'demographic data',
    special_category: 'special categories (Art. 9)',
    health: 'health data (Art. 9)',
    credential: 'authentication data',
    other: 'other personal data',
  },
};

const T = {
  pl: {
    title: 'Stonekeep: konfiguracja projektu',
    dryRun: 'Tryb próbny: nic nie zostanie zapisane.',
    noSchemas:
      'Nie odczytano żadnego schematu. Nie znaleziono plików schematów, które Stonekeep zna (migracje SQL, Prisma, TypeORM, Drizzle, migracje Laravela, encje Doctrine, modele i migracje Django, SQLAlchemy, SQLModel i Alembic, JSON Schema, OpenAPI), albo nie ma w nich tabel ani modeli. Niczego nie zapisano.\nModeli Rails i Hibernate ani plików XML Liquibase Stonekeep nie czyta. Zapisz schemat jako SQL, np. `pg_dump --schema-only` albo `liquibase update-sql`, i uruchom ponownie.\nUruchom `stonekeep init` w katalogu projektu albo podaj ścieżkę: `stonekeep init ./backend`.',
    waiting: (n: number) =>
      `Tabele, które czekają na decyzję człowieka: ${n}. Na jedną tabelę wystarcza jedna.`,
    scanned: (files: number, fields: number, pii: number, open: number, unread: number) =>
      `Przeskanowane pliki: ${files}. Pola w schematach: ${fields}, z danymi osobowymi: ${pii}, nierozpoznane: ${open}${unread > 0 ? `, nieodczytane miejsca: ${unread}` : ''}.`,
    found: 'Znalezione kategorie danych osobowych:',
    sensitive:
      'Uwaga: projekt przechowuje dane wrażliwe. Zadbaj o szyfrowanie i ogranicz dostęp do tych kolumn.',
    noPii:
      'Nie wykryto pól z danymi osobowymi. Sprawdź wynik ręcznie: nazwy pól mogą być nietypowe.',
    files: 'Pliki:',
    alreadySet: (n: number) =>
      `Ten projekt jest już skonfigurowany: tym razem init niczego nie zapisał ani nie zmienił. ${
        n === 0
          ? 'Od zapisania mapy nie przybyło w schematach żadne pole z danymi osobowymi.'
          : `Nowe od zapisania mapy: pola z danymi osobowymi, których w niej nie ma (${n}); wymienia je wiersz z wykrzyknikiem niżej.`
      } Kroki „Co dalej” są te same co za pierwszym razem.`,
    created: 'utworzono',
    wouldCreate: 'zostanie utworzony',
    overwritten: 'nadpisano',
    wouldOverwrite: 'zostanie nadpisany',
    unchanged: 'bez zmian',
    repaired: 'dokończono, poprzedni zapis był przerwany',
    wouldRepair: 'zostanie dokończony, poprzedni zapis był przerwany',
    lost: 'Usunięte wiersze',
    kept: 'pominięto, plik już istnieje',
    datamapKept: 'pominięto, plik już istnieje; odśwież: stonekeep scan',
    gitlab:
      'GitLab: dodaj do .gitlab-ci.yml zadanie poniżej (Stonekeep nie zmienia istniejącego pliku):',
    next: 'Co dalej:',
    step1: (datamap: string, path: string) =>
      `Przejrzyj ${datamap}: to lista pól z danymi osobowymi. Błędne wyniki popraw w ${CONFIG_FILENAME} ("overrides") albo komentarzem stonekeep-ignore, potem odśwież listę: stonekeep scan${path}`,
    stepCheck: (path: string) =>
      `Sprawdź, czy lista jest pełna (to samo robi CI): stonekeep check${path}`,
    stepFlows: (path: string, seen: string) =>
      `Zobacz, dokąd kod może przekazywać te dane${seen === '' ? '' : `. W projekcie widać: ${seen}`}. Polecenie zaproponuje nazwy odbiorców i zapisze je w ${CONFIG_FILENAME}: stonekeep flows${path} --init`,
    seen: { ai: 'usługa AI', log: 'dziennik', http: 'zapytania HTTP', analytics: 'analityka' },
    stepPr: (path: string, base: string) =>
      `Następną zmianę zrób na osobnej gałęzi i zobacz, co robi z danymi: stonekeep pr${path} --base ${base}`,
    stepRelease: (base: string, project: string, from: string, folder: string) =>
      `Przed wydaniem, gdy zmiany są już w repozytorium, przygotuj raport dla klienta${folder === '' ? '' : ` (uruchom w folderze ${folder})`}: stonekeep wydanie --base ${base} --client "Nazwa klienta" -o raport\n     Projekt nazywa się w raporcie „${project}” (${from}). Inną nazwę podasz w --project.`,
    copied: 'kopia dawnej treści',
    wouldCopy: 'powstałaby kopia dawnej treści',
    nameFrom: {
      folder: 'nazwa folderu',
      package: 'z package.json',
      settings: `z pliku ${CONFIG_FILENAME}`,
    },
    request: (folder: string) =>
      `Gdy ktoś poprosi o kopię albo usunięcie swoich danych, program potrzebuje bazy${folder === '' ? '' : ` (uruchom w folderze ${folder})`}: napisz ręcznie stonekeep.connector.yaml (https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/engine.md) albo niech zaproponuje go stonekeep setup (najpierw zapyta, czy wysłać do usługi AI nazwy tabel i kolumn, bez danych; z --offline niczego nie wysyła). Potem stonekeep discover pokaże, co obejmie.`,
    later: 'Dokumentacja RODO, gdy będzie czas:',
    oldWorkflow: (file: string) =>
      `Plik ${file} utworzyła starsza wersja: nie podaje wersji Stonekeep albo nie ocenia zmian (pr). Nadal działa i nie zmieniono go. Nową treść wpisze: stonekeep init --ci github --force (pokaże każdy usunięty wiersz)`,
    noRules: `Dopóki nie ma zasad klienta w pliku stonekeep.change-policy.yaml, „pr” zatrzymuje zmianę tylko wtedy, gdy są w niej dane, których nie ma w mapie danych (wtedy uruchom scan i zatwierdź oba pliki, które zapisze: mapę i stonekeep-files.json), gdy zatrzymuje ją reguła „blocking” z stonekeep.policy.yaml albo gdy porównanie jest niepełne. Wszystko inne tylko pokazuje.`,
    step2: (ropa: string, path: string) =>
      `Uzupełnij ${ropa} (cele, podstawy prawne, okresy przechowywania), potem: stonekeep ropa${path} -o rejestr.md`,
    template: (rules: string, blocking: string) =>
      `Z szablonu przeszły reguły rozpoznawania: ${rules}; reguły blokujące: ${blocking}.`,
    templateCheck: 'Sprawdź, czy żadna z tych reguł nie wskazuje tamtego klienta.',
    none: 'brak',
    templateLeft: 'Zostało u tamtego klienta i nie trafiło do tego projektu:',
    leftOverrides: (n: number) => `decyzje o polach: ${n}. Tu każde pole czeka na własną decyzję`,
    leftExclude: (n: number) => `wykluczone foldery: ${n}. Tu mogłyby ukryć dane`,
    leftNaming: (n: number) =>
      `reguły, które mogą nazywać tamtego klienta: ${n}. Jeśli są potrzebne, dopisz je pod inną nazwą`,
    leftFiles: (n: number) =>
      `osobne pliki i ustawienia: ${n}. Przenieś je świadomie, jeśli pasują`,
    leftPolicy: 'reguły blokujące: pliku polityki z szablonu nie dało się odczytać',
    templateHides: (ids: string) =>
      `Z regułami szablonu spis nie pokaże pól, które Stonekeep zwykle rozpoznaje: ${ids}. Sprawdź, czy tak ma być; jeśli nie, zmień ${CONFIG_FILENAME}.`,
    templateTaken: (file: string) =>
      `${file} już istnieje, więc szablonu nie użyto. Niczego nie zmieniono. Połącz pliki ręcznie albo powtórz z --force, żeby zastąpić plik szablonem`,
    commit: 'Zatwierdź pliki w repozytorium.',
    guarded: (ci: 'github' | 'gitlab') =>
      `Od teraz każdy ${ci === 'github' ? 'pull request' : 'merge request'} z nowym polem z danymi osobowymi, którego nie ma w mapie, dostanie czerwoną kontrolę. Żeby blokowała scalenie, ustaw ją jako wymaganą (${ci === 'github' ? 'GitHub: Settings, Rules, required status checks' : 'GitLab: Settings, Merge requests, Pipelines must succeed'}).`,
    dryNext: 'To była próba. Uruchom to samo bez --dry-run, żeby zapisać pliki.',
    noGit:
      'Nie widzę tu repozytorium Git, więc CI niczego nie sprawdzi. Pliki zaczną działać, gdy projekt trafi do repozytorium na GitHub lub GitLab.',
    noCi: 'Nie wykryto GitHub ani GitLab, więc nowych pól nic nie pilnuje. Dodaj kontrolę: stonekeep init --ci github. Na razie sprawdzaj sam: stonekeep check',
    waitsFor: (version: string) =>
      `CI wywołuje @stonekeep/cli@${version}, pierwszą wersję z poleceniem pr. Dopóki nie ma jej w npm, kontrola w CI kończy się błędem pobierania, a nie oceną zmiany.`,
    kitNoCi:
      'Ten program pochodzi z zestawu pilotażowego, a init nie zapisał pliku CI: taki plik pobierałby Stonekeep z npm, a nie z zestawu. Gotowe zadania są w folderze ci zestawu (ci/github.yml i ci/gitlab.yml), a kroki na początku każdego pliku. Na razie sprawdzaj sam: stonekeep check',
    kitWorkflow: (spec: string, file: string) =>
      `Uwaga: zapisane zadanie CI pobiera ${spec} z npm, a ten program pochodzi z zestawu pilotażowego. Gdy npm nie ma tej wersji, zadanie kończy się błędem pobierania (E404 albo ETARGET), a nie oceną zmiany. Wtedy użyj pliku ${file} z zestawu: instaluje Stonekeep z pliku ZIP, a kroki są na jego początku.`,
    gitlabMissing:
      'Kontrola zacznie działać dopiero gdy dodasz powyższe zadanie do .gitlab-ci.yml. Na razie CI niczego nie sprawdza.',
    ciOther: (file: string) =>
      `Plik ${file} istnieje, ale nie uruchamia kontroli Stonekeep dla tego projektu. Nie zmieniono go, więc CI niczego nie sprawdza. Zamień go: stonekeep init --ci github --force`,
    ciUnclear: (file: string) =>
      `Plik ${file} uruchamia Stonekeep, ale nie widać, dla którego folderu. Sprawdź w nim sam, czy obejmuje ten projekt.`,
    unread: (n: number) =>
      `Nie odczytano ${n} ${n === 1 ? 'źródła schematu' : 'źródeł schematów'} (lista wyżej), więc mapa jest niepełna, a kontrola w CI będzie czerwona, dopóki tego nie poprawisz.`,
    mapBehind: (n: number, ids: string) =>
      `W zapisanej mapie brakuje ${n} ${n === 1 ? 'pola' : 'pól'} z danymi osobowymi: ${ids}. Kontrola będzie czerwona. Ustal, po co je zbieracie, potem: stonekeep scan`,
    mapBroken: (file: string, why: string) =>
      `Mapy danych ${file} nie da się odczytać, np. po przerwanym zapisie. Niczego nie zmieniono. Odtwórz ją z Git albo utwórz od nowa: stonekeep scan\n(${why})`,
    step4: (path: string) =>
      `Sprawdź porady dla projektu (z odwołaniami do RODO): stonekeep porady${path}`,
    step5: (path: string) =>
      `Wygeneruj wzory dokumentów (klauzula informacyjna, procedury, pisma): stonekeep dokumenty${path}`,
    disclaimer:
      'Klasyfikacja jest heurystyczna i wymaga przeglądu. Stonekeep pomaga w obowiązkach RODO, ale nie gwarantuje zgodności z prawem.',
  },
  en: {
    title: 'Stonekeep: project setup',
    dryRun: 'Dry run: nothing will be written.',
    noSchemas:
      'No schema was read: no schema files Stonekeep knows (SQL migrations, Prisma, TypeORM, Drizzle, Laravel migrations, Doctrine entities, models and migrations of Django, SQLAlchemy, SQLModel and Alembic, JSON Schema, OpenAPI), or they define no table or model. Nothing was written.\nRails and Hibernate models and Liquibase XML are not read. Export the schema to SQL, e.g. `pg_dump --schema-only` or `liquibase update-sql`, and run again.\nRun `stonekeep init` in your project folder or pass a path: `stonekeep init ./backend`.',
    waiting: (n: number) =>
      `Tables that wait for a decision of a person: ${n}. One decision is enough for a table.`,
    scanned: (files: number, fields: number, pii: number, open: number, unread: number) =>
      `Scanned ${files} file(s): ${fields} fields, ${pii} with personal data, ${open} not recognised${unread > 0 ? `, ${unread} place${unread === 1 ? '' : 's'} not read` : ''}.`,
    found: 'Categories of personal data found:',
    sensitive:
      'Note: this project stores sensitive data. Encrypt it and restrict access to these columns.',
    noPii: 'No personal data fields detected. Check by hand: field names may be unusual.',
    files: 'Files:',
    alreadySet: (n: number) =>
      `This project is already set up: this time init wrote and changed nothing. ${
        n === 0
          ? 'No field with personal data has appeared in the schemas since the map was saved.'
          : `New since the map was saved: fields with personal data that it lacks (${n}); the line with the exclamation mark below names them.`
      } The steps under "Next" are the same as the first time.`,
    created: 'created',
    wouldCreate: 'would be created',
    overwritten: 'overwritten',
    wouldOverwrite: 'would be overwritten',
    unchanged: 'unchanged',
    repaired: 'completed, an earlier run was stopped',
    wouldRepair: 'would be completed, an earlier run was stopped',
    lost: 'Removed lines',
    kept: 'skipped, file already exists',
    datamapKept: 'skipped, file already exists; refresh: stonekeep scan',
    gitlab:
      'GitLab: add the job below to .gitlab-ci.yml (Stonekeep does not change an existing file):',
    next: 'Next steps:',
    step1: (datamap: string, path: string) =>
      `Review ${datamap}: the fields that hold personal data. Fix wrong results in ${CONFIG_FILENAME} ("overrides") or with a stonekeep-ignore comment, then refresh the list: stonekeep scan${path}`,
    stepCheck: (path: string) =>
      `Check that the list is complete (CI does the same): stonekeep check${path}`,
    stepFlows: (path: string, seen: string) =>
      `See where the code may send these data${seen === '' ? '' : `. The project uses: ${seen}`}. The command proposes names of the recipients and writes them to ${CONFIG_FILENAME}: stonekeep flows${path} --init`,
    seen: { ai: 'AI service', log: 'log', http: 'HTTP requests', analytics: 'analytics' },
    stepPr: (path: string, base: string) =>
      `Make the next change on a branch of its own and see what it does to the data (Polish output): stonekeep pr${path} --base ${base}`,
    stepRelease: (base: string, project: string, from: string, folder: string) =>
      `Before a release, when the changes are committed, make the report for the client, in Polish${folder === '' ? '' : ` (run it in the folder ${folder})`}: stonekeep wydanie --base ${base} --client "Client name" -o raport\n     The report calls the project "${project}" (${from}). Give another name with --project.`,
    copied: 'copy of what was there',
    wouldCopy: 'a copy of what is there would be kept',
    nameFrom: {
      folder: 'name of the folder',
      package: 'from package.json',
      settings: `from ${CONFIG_FILENAME}`,
    },
    request: (folder: string) =>
      `When somebody asks for a copy or the deletion of their data, the program needs the database${folder === '' ? '' : ` (run these in the folder ${folder})`}: write stonekeep.connector.yaml by hand (https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/engine.md), or let stonekeep setup propose it (it first asks whether the names of tables and columns may go to an AI service, no data; with --offline it sends nothing). Then stonekeep discover shows what it covers.`,
    later: 'GDPR documents, when there is time:',
    oldWorkflow: (file: string) =>
      `${file} was made by an older version: it names no version of Stonekeep or does not judge changes (pr). It still works and was not changed. To replace it: stonekeep init --ci github --force (shows every line it removes)`,
    noRules: `Until the rules of the client stand in stonekeep.change-policy.yaml, "pr" stops a change only when it holds data that the data map does not have (then run scan and commit both files it writes: the map and stonekeep-files.json), when a "blocking" rule of stonekeep.policy.yaml stops it, or when the comparison is incomplete. Everything else it only shows.`,
    step2: (ropa: string, path: string) =>
      `Fill in ${ropa} (purposes, legal bases, retention), then: stonekeep ropa${path} -o ropa.md`,
    template: (rules: string, blocking: string) =>
      `Taken from the template: detection rules: ${rules}; blocking rules: ${blocking}.`,
    templateCheck: 'Check that none of these rules points at the other client.',
    none: 'none',
    templateLeft: 'Left with the other client, not in this project:',
    leftOverrides: (n: number) =>
      `decisions about fields: ${n}. Here every field waits for its own`,
    leftExclude: (n: number) => `excluded folders: ${n}. Here they could hide data`,
    leftNaming: (n: number) =>
      `rules that may name the other client: ${n}. If you need them, add them under another name`,
    leftFiles: (n: number) => `separate files and settings: ${n}. Move them on purpose if they fit`,
    leftPolicy: 'blocking rules: the policy file of the template could not be read',
    templateHides: (ids: string) =>
      `With the rules of the template the map does not show fields that Stonekeep usually finds: ${ids}. Check that this is right; if not, change ${CONFIG_FILENAME}.`,
    templateTaken: (file: string) =>
      `${file} already exists, so the template was not used. Nothing was changed. Merge the files by hand, or repeat with --force to replace the file`,
    commit: 'Commit the files.',
    guarded: (ci: 'github' | 'gitlab') =>
      `From now on every ${ci === 'github' ? 'pull request' : 'merge request'} with a new personal data field that is not in the map gets a red check. To make it block merging, set it as required (${ci === 'github' ? 'GitHub: Settings, Rules, required status checks' : 'GitLab: Settings, Merge requests, Pipelines must succeed'}).`,
    dryNext: 'This was a dry run. Run the same without --dry-run to write the files.',
    noGit:
      'No Git repository was found here, so CI checks nothing. The files start to work once the project is in a repository on GitHub or GitLab.',
    noCi: 'No GitHub or GitLab was detected, so nothing watches for new fields. Add the check: stonekeep init --ci github. Until then check by hand: stonekeep check',
    waitsFor: (version: string) =>
      `CI calls @stonekeep/cli@${version}, the first version with the command pr. Until it is on npm, the check in CI fails to download it instead of judging the change.`,
    kitNoCi:
      'This program comes from the pilot kit, and init wrote no CI file: such a file would fetch Stonekeep from npm, not from the kit. Ready jobs are in the folder ci of the kit (ci/github.yml and ci/gitlab.yml), with the steps at the top of each file. Until then check by hand: stonekeep check',
    kitWorkflow: (spec: string, file: string) =>
      `Note: the written CI job fetches ${spec} from npm, and this program comes from the pilot kit. When npm does not have that version, the job fails to download it (E404 or ETARGET) instead of judging the change. Then use ${file} of the kit: it installs Stonekeep from the ZIP, and its steps are at its top.`,
    gitlabMissing:
      'The check starts to work only when you add the job above to .gitlab-ci.yml. Until then CI checks nothing.',
    ciOther: (file: string) =>
      `${file} exists but does not run the Stonekeep check for this project. It was not changed, so CI checks nothing. To replace it: stonekeep init --ci github --force`,
    ciUnclear: (file: string) =>
      `${file} runs Stonekeep, but not for a folder that can be read from it. See for yourself whether it covers this project.`,
    unread: (n: number) =>
      `${n} schema source${n === 1 ? '' : 's'} could not be read (listed above), so the map is incomplete and the check in CI stays red until this is fixed.`,
    mapBehind: (n: number, ids: string) =>
      `The saved map lacks ${n} personal data field${n === 1 ? '' : 's'}: ${ids}. The check will be red. Decide what they are for, then: stonekeep scan`,
    mapBroken: (file: string, why: string) =>
      `The data map ${file} cannot be read, e.g. after an interrupted write. Nothing was changed. Restore it from Git or create it again: stonekeep scan\n(${why})`,
    step4: (path: string) =>
      `Get advice for this project, with GDPR references: stonekeep porady${path} --lang en`,
    step5: (path: string) => `Generate document templates (Polish): stonekeep dokumenty${path}`,
    disclaimer:
      'Classification is heuristic and needs review. Stonekeep helps with GDPR duties; it does not guarantee legal compliance.',
  },
} as const;

const CONFIG_TEMPLATE = `${JSON.stringify(
  {
    minConfidence: 0.5,
    exclude: [],
    overrides: {},
  },
  null,
  2,
)}\n`;

/** Walk up from `start` to the folder that contains `.git`. */
function gitRoot(start: string): string | undefined {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function detectCi(root: string, repo: string | undefined): Ci {
  const base = repo ?? root;
  if (existsSync(join(base, '.gitlab-ci.yml'))) return 'gitlab';
  if (existsSync(join(base, '.github'))) return 'github';
  if (repo !== undefined) {
    try {
      const cfg = readFileSync(join(repo, '.git', 'config'), 'utf8');
      if (/github\.com[:/]/.test(cfg)) return 'github';
      if (/gitlab\./.test(cfg)) return 'gitlab';
    } catch {
      // .git may be a file (worktree or submodule); fall through
    }
  }
  return 'none';
}

const posix = (p: string) => p.split(sep).join('/');

/** Lines of `before` that are not in `after`, in their order. */
function lostLines(before: string, after: string): string[] {
  const left = new Map<string, number>();
  for (const line of after.split('\n')) left.set(line, (left.get(line) ?? 0) + 1);
  return before.split('\n').filter((line) => {
    const n = left.get(line) ?? 0;
    if (n > 0) left.set(line, n - 1);
    return n === 0 && line.trim() !== '';
  });
}

/** Packages of a project that say what its code talks to. */
const PACKAGES: readonly (readonly [kind: 'http' | 'ai' | 'log' | 'analytics', name: RegExp])[] = [
  ['http', /^(?:axios|got|ky|node-fetch|undici|superagent|ofetch)$/],
  [
    'ai',
    /^(?:openai|ai|@anthropic-ai\/sdk|@google\/(?:genai|generative-ai)|@mistralai\/mistralai|cohere-ai|groq-sdk|ollama|langchain|@langchain\/.+)$/,
  ],
  ['log', /^(?:pino|winston|bunyan|log4js|loglevel|@sentry\/.+)$/],
  ['analytics', /^(?:posthog-.+|mixpanel(?:-browser)?|@amplitude\/.+|@segment\/.+)$/],
];

function seenPackages(root: string, words: Record<string, string>): string {
  try {
    const { dependencies = {} } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, unknown>;
    };
    return Object.keys(dependencies)
      .flatMap((name) => {
        const kind = PACKAGES.find(([, p]) => p.test(name))?.[0];
        return kind === undefined ? [] : [`${printable(name)} (${words[kind] ?? kind})`];
      })
      .join(', ');
  } catch {
    return ''; // no package.json, or not one that can be read: nothing depends on it
  }
}

const gitIn =
  (repo: string) =>
  (...args: string[]): string | undefined => {
    // the project is read, never started: see `git.ts` of the core
    try {
      const result = git(repo, args, undefined, 10_000); // small questions, as before
      return gitFailed(result) ? undefined : result.toString('utf8').trim();
    } catch {
      return undefined; // a .git that cannot be read: init works without git, as without a repository
    }
  };

/**
 * The branch that the hosting calls the default one. Git learns it with `clone`. Without that: the
 * usual names, and in a repository with neither of them the branch somebody is on.
 */
function defaultBranch(repo: string): string {
  const git = gitIn(repo);
  const told = git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
  const usual = ['main', 'master'].find((b) =>
    [`refs/remotes/origin/${b}`, `refs/heads/${b}`].some(
      (ref) => git('rev-parse', '--verify', '--quiet', ref) !== undefined,
    ),
  );
  return (
    told?.replace('refs/remotes/origin/', '') ||
    usual ||
    git('symbolic-ref', '--quiet', '--short', 'HEAD') ||
    'main'
  );
}

/** What a change and a release are compared with, as it can be typed. */
function comparedWith(repo: string): { branch: string; release: string } {
  const git = gitIn(repo);
  const known = ['origin/main', 'origin/master', 'main', 'master'].find(
    (b) => git('rev-parse', '--verify', '--quiet', `${b}^{commit}`) !== undefined,
  );
  // before the first commit there is only the name of the branch
  const current = known ?? git('symbolic-ref', '--short', 'HEAD') ?? 'main';
  const typable = (name: string | undefined): name is string =>
    name !== undefined && /^[\w./-]+$/.test(name);
  const branch = typable(current) ? current : 'main';
  // what the client has now, when the project marks its releases
  const tag = git('describe', '--tags', '--abbrev=0');
  return { branch, release: typable(tag) ? tag : branch };
}

/** One word for a shell of every system, or nothing when the project is the current folder. */
const wordOf = (path: string): string =>
  path === '.' ? '' : /^[\w./@-]+$/.test(path) ? ` ${path}` : ` "${path}"`;

const SHOWN_IDS = 5;

/**
 * `stonekeep init [path]`: one command for a small team or a solo developer. Scans the
 * project, writes the datamap, a config, a Polish ROPA template and a CI workflow, then
 * prints what to do next. Never overwrites existing files unless `--force`, and then shows every
 * line it removes: people write their decisions into these files. It speaks of a check in CI only
 * when a workflow really checks this project.
 */
export const runInitCommand = (path: string, flags: InitFlags, io: Io): number =>
  speaking(io, (spoken) => init(path, flags, spoken));

function init(path: string, flags: InitFlags, io: Io): number {
  if (flags.lang !== undefined && flags.lang !== 'pl' && flags.lang !== 'en') {
    throw new StonekeepError('CONFIG', `unknown --lang "${flags.lang}" (expected pl or en)`);
  }
  const ciFlag = flags.ci ?? 'auto';
  if (!['auto', 'github', 'gitlab', 'none'].includes(ciFlag)) {
    throw new StonekeepError(
      'CONFIG',
      `unknown --ci "${ciFlag}" (expected auto, github, gitlab or none)`,
    );
  }
  const root = resolve(io.cwd, path);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new StonekeepError('CONFIG', `not a folder: ${root}`);
  }
  // Like every command: what was asked for, then the settings of the project, then Polish.
  const settled = flags.from === undefined ? loadConfig(root).language : undefined;
  const lang: Lang = flags.lang ?? settled ?? 'pl';
  const t = T[lang];
  const shown = (p: string) => posix(relative(io.cwd, p)) || '.';

  io.stdout(`${t.title}\n`);
  if (flags.dryRun) io.stdout(`${t.dryRun}\n`);
  io.stdout('\n');

  // 1. Scan, with the rules that will be in the configuration
  const configFile = join(root, CONFIG_FILENAME);
  let template: Template | undefined;
  if (flags.from !== undefined) {
    template = readTemplate(flags.from, io.cwd, root);
    if (existsSync(configFile) && !flags.force)
      throw new StonekeepError('CONFIG', t.templateTaken(shown(configFile)));
  }
  const config = template ? resolveConfig(root, template.config) : loadConfig(root);
  io.progress?.('schemas', lang);
  const result = scan(config);
  const inWords = (w: string): string => printable(lang === 'pl' ? parserProblemPl(w) : w);
  for (const w of result.warnings)
    io.stderr(`${lang === 'pl' ? 'uwaga' : 'warning'}: ${inWords(w)}\n`);
  // With no schema at all the sentence below says it, once and with the way out.
  const saidBelow = (w: string): boolean =>
    result.schemaFieldCount === 0 && w.startsWith('No schema was read');
  for (const w of result.incomplete.filter((w) => !saidBelow(w)))
    io.stderr(`${lang === 'pl' ? 'nie odczytano' : 'incomplete'}: ${inWords(w)}\n`);
  // Also when JSON or YAML files were looked at: an empty map would pass for a result.
  if (result.schemaFieldCount === 0) {
    io.stderr(`${t.noSchemas}\n`);
    return 2;
  }
  const fresh: DataMap = createDataMap(result.fields, config, settledTypes(result.settled));

  // Everything that can refuse comes before the first write.
  const repo = gitRoot(root);
  const projectPath = repo !== undefined ? posix(relative(repo, root)) : '';
  // the workflow would fetch the version on npm, which is another one; the kit has files of its own
  const kit = flags.kit ?? fromKit();
  const ci: Ci = ciFlag !== 'auto' ? (ciFlag as Ci) : kit ? 'none' : detectCi(root, repo);
  const workflow =
    ci === 'github'
      ? planWorkflow(
          repo ?? root,
          projectPath,
          lang,
          repo === undefined ? 'main' : defaultBranch(repo),
          kit,
        )
      : undefined;
  const keepMap = existsSync(config.datamapPath) && !flags.force;
  let saved: DataMap | undefined;
  if (keepMap) {
    try {
      saved = readDataMap(config.datamapPath);
    } catch (error) {
      throw new StonekeepError(
        'DATAMAP',
        t.mapBroken(shown(config.datamapPath), errorMessage(error).split('\n')[0] ?? ''),
      );
    }
  }
  io.stdout(
    `${t.scanned(result.filesScanned, result.schemaFieldCount, fresh.fields.length, result.toCheck.length, result.notChecked.length)}\n`,
  );

  io.stdout(unknownCategoryLines(config, lang));
  const waiting = decisionsLeft(result.toCheck, result.notAssessed);
  if (waiting > 0) io.stdout(`${t.waiting(waiting)}\n`);

  const byCategory = new Map<string, number>();
  for (const f of fresh.fields) byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + 1);
  if (byCategory.size > 0) {
    io.stdout(`${t.found}\n`);
    for (const [cat, n] of [...byCategory.entries()].sort((a, b) => b[1] - a[1])) {
      const mark = SENSITIVE.has(cat) ? '!' : '-';
      io.stdout(`  ${mark} ${CATEGORY[lang][cat] ?? cat}: ${n}\n`);
    }
    if ([...byCategory.keys()].some((c) => SENSITIVE.has(c))) io.stdout(`\n${t.sensitive}\n`);
  } else {
    io.stdout(`${t.noPii}\n`);
  }
  // Questions for a person, apart from what was found. They block nothing; `init` itself has no --json.
  io.stdout(openLines(result, lang).replaceAll(': --json)', ': stonekeep scan --json)'));

  // 2. Files
  const lines: string[] = [];
  /** People write their decisions into these files, so what goes away stays beside them. */
  const keepCopy = (file: string): void => {
    let n = 1;
    while (existsSync(`${file}.kopia-${n}`)) n++;
    const copy = `${file}.kopia-${n}`;
    if (!flags.dryRun) copyFileSync(file, ownFile(repo ?? root, copy), constants.COPYFILE_EXCL);
    lines.push(`  + ${shown(copy)}  (${flags.dryRun ? t.wouldCopy : t.copied})`);
  };
  const write = (file: string, content: string, kept: string = t.kept): void => {
    const exists = existsSync(file);
    if (exists && !flags.force) {
      lines.push(`  = ${shown(file)}  (${kept})`);
      return;
    }
    const before = exists ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : undefined;
    if (before === content) {
      lines.push(`  = ${shown(file)}  (${t.unchanged})`);
      return;
    }
    const lost = before === undefined ? [] : lostLines(before, content);
    if (lost.length > 0) keepCopy(file);
    if (!flags.dryRun) writeFileAtomic(ownFile(repo ?? root, file), content);
    const done = flags.dryRun
      ? exists
        ? t.wouldOverwrite
        : t.wouldCreate
      : exists
        ? t.overwritten
        : t.created;
    lines.push(`  + ${shown(file)}  (${done})`);
    if (lost.length > 0)
      lines.push(`      ${t.lost} (${lost.length}):`, ...lost.map((l) => `    - ${printable(l)}`));
  };

  if (keepMap) {
    lines.push(`  = ${shown(config.datamapPath)}  (${t.datamapKept})`);
  } else {
    const exists = existsSync(config.datamapPath);
    if (!flags.dryRun) writeDataMap(config.datamapPath, fresh);
    const done = flags.dryRun
      ? exists
        ? t.wouldOverwrite
        : t.wouldCreate
      : exists
        ? t.overwritten
        : t.created;
    lines.push(`  + ${shown(config.datamapPath)}  (${done})`);
  }
  write(configFile, template ? `${JSON.stringify(template.config, null, 2)}\n` : CONFIG_TEMPLATE);
  // The ROPA lists the entities of the datamap that will be committed.
  write(join(root, ROPA_FILENAME), ropaTemplate(saved ?? fresh, lang));
  // The questions that block are a rule of the agency. The answers are not: every field starts empty.
  if (template && template.blocking.length > 0)
    write(join(root, POLICY_FILENAME), draftPolicy(saved ?? fresh, template.blocking));

  /** Why CI does not check this project. Empty: it does. */
  const unguarded: string[] = [];
  /** True as it stands; the check works all the same. */
  const notes: string[] = [...serviceProposalLines(root, lang)];
  let gitlabSnippet: string | undefined;
  if (workflow) {
    switch (workflow.kind) {
      case 'create':
        write(workflow.file, workflow.content);
        break;
      case 'repair':
        if (existsSync(workflow.file)) keepCopy(workflow.file);
        if (!flags.dryRun) writeFileAtomic(ownFile(repo ?? root, workflow.file), workflow.content);
        lines.push(`  + ${shown(workflow.file)}  (${flags.dryRun ? t.wouldRepair : t.repaired})`);
        break;
      case 'covered':
        if (workflow.content !== undefined) write(workflow.file, workflow.content);
        if (workflow.old === true && !flags.force) notes.push(t.oldWorkflow(shown(workflow.file)));
        if (workflow.content === undefined) lines.push(`  = ${shown(workflow.file)}  (${t.kept})`);
        break;
      case 'other':
        write(workflow.file, workflow.content);
        if (!flags.force) unguarded.push(t.ciOther(shown(workflow.file)));
        break;
      case 'unclear':
        lines.push(`  = ${shown(workflow.file)}  (${t.kept})`);
        unguarded.push(t.ciUnclear(shown(workflow.file)));
    }
  } else if (ci === 'gitlab') {
    const file = join(repo ?? root, '.gitlab-ci.yml');
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const checked = checkedPaths(existing);
    if (!checked.includes(projectPath)) {
      if (checked.includes(undefined)) unguarded.push(t.ciUnclear(shown(file)));
      else {
        gitlabSnippet = gitlabJob(projectPath, existing, lang, kit);
        unguarded.push(t.gitlabMissing);
      }
    }
  } else {
    // in a kit nothing was looked for, and the file it would advise fetches from npm: name the ready ones
    unguarded.push(kit ? t.kitNoCi : t.noCi);
  }
  if (repo === undefined && ci !== 'none') unguarded.push(t.noGit);
  if ((workflow !== undefined || gitlabSnippet !== undefined) && aheadOf('pr'))
    notes.push(t.waitsFor(versionFor('pr')));
  // a job that cannot fetch the program checks nothing: no red check is promised for it
  if (kit && (gitlabSnippet !== undefined || (workflow !== undefined && 'content' in workflow)))
    unguarded.push(t.kitWorkflow(CI_PACKAGE, `ci/${ci}.yml`));

  io.stdout(`\n${t.files}\n${lines.join('\n')}\n`);
  if (template) {
    const { left } = template;
    const stayed = [
      ...(left.overrides > 0 ? [t.leftOverrides(left.overrides)] : []),
      ...(left.exclude > 0 ? [t.leftExclude(left.exclude)] : []),
      ...(left.naming > 0 ? [t.leftNaming(left.naming)] : []),
      ...(left.files > 0 ? [t.leftFiles(left.files)] : []),
      ...(left.policyUnread ? [t.leftPolicy] : []),
    ];
    io.stdout(
      `\n${t.template(template.ruleIds.join(', ') || t.none, template.blocking.join(', ') || t.none)}${template.ruleIds.length > 0 ? ` ${t.templateCheck}` : ''}\n` +
        (stayed.length > 0 ? `${t.templateLeft}\n${stayed.map((x) => `  - ${x}\n`).join('')}` : ''),
    );
  }
  if (gitlabSnippet !== undefined) io.stdout(`\n${t.gitlab}\n\n${gitlabSnippet}`);

  // 3. Next steps
  const { entryOf, ambiguous } = matchMap(saved ?? fresh, result.identities);
  for (const a of [...ambiguous, ...result.ambiguous])
    io.stderr(`${printable(ambiguousText(a))}\n`);
  const missing = fresh.fields.filter((f) => !entryOf.has(identityKey(f)) && f.rule !== 'override');
  // A threshold or a replaced rule of the template may find less here than the rules of Stonekeep.
  const usual = template ? scan(resolveConfig(root, {})).fields : [];
  const seen = new Set(fresh.fields.map((f) => f.id));
  const hidden = usual.filter((f) => !seen.has(f.id)).map((f) => printable(f.id));
  const problems = [
    ...(hidden.length > 0
      ? [
          t.templateHides(
            hidden.slice(0, 20).join(', ') + (hidden.length > 20 ? `, +${hidden.length - 20}` : ''),
          ),
        ]
      : []),
    ...(result.incomplete.length > 0 ? [t.unread(result.incomplete.length)] : []),
    ...(missing.length > 0
      ? [
          t.mapBehind(
            missing.length,
            missing
              .slice(0, SHOWN_IDS)
              .map((f) => printable(f.id))
              .join(', ') + (missing.length > SHOWN_IDS ? ', …' : ''),
          ),
        ]
      : []),
    ...unguarded,
  ];
  // a second run: say at once that nothing was done, and the only thing that can be new
  if (
    saved !== undefined &&
    lines.every((l) => l.startsWith('  = ')) &&
    gitlabSnippet === undefined
  )
    io.stdout(`\n${t.alreadySet(missing.length)}\n`);
  if (problems.length > 0) io.stdout(`\n${problems.map((p) => `! ${p}`).join('\n')}\n`);
  if (notes.length > 0) io.stdout(`\n${notes.join('\n')}\n`);

  const datamapName = shown(config.datamapPath) || DEFAULT_DATAMAP_FILENAME;
  const guarded = problems.length === 0 && ci !== 'none' ? ` ${t.guarded(ci)}` : '';
  const at = wordOf(shown(root));
  const isCode = (f: string): boolean => /\.(?:[cm]?[jt]sx?|php)$/i.test(f) && !/\.d\.ts$/i.test(f);
  const base = repo === undefined ? undefined : comparedWith(repo);
  const project = nameOfProject(config);
  // A command that would speak another language than this text is printed with the language.
  const spoken = lang === (config.language ?? 'pl') ? '' : ` --lang ${lang}`;
  const steps = flags.dryRun
    ? [t.dryNext]
    : [
        t.step1(datamapName, `${at}${spoken}`),
        t.stepCheck(`${at}${spoken}`),
        ...(listFiles(root, config.exclude).some(isCode)
          ? [t.stepFlows(at, seenPackages(root, t.seen))]
          : []),
        ...(base !== undefined
          ? [
              `${t.commit}${guarded}`,
              `${t.stepPr(at, base.branch)}\n     ${t.noRules}`,
              t.stepRelease(
                base.release,
                printable(project.name),
                t.nameFrom[project.from],
                at === '' ? '' : shown(root),
              ),
            ]
          : []),
      ];
  const later = flags.dryRun
    ? []
    : [t.step2(shown(join(root, ROPA_FILENAME)), at), t.step4(at), t.step5(at)];
  const sqlite = flags.dryRun ? [] : sqliteSigns(root, lang === 'en');
  const mongo = flags.dryRun ? [] : mongoSigns(root, lang === 'en');
  const numbered = (list: readonly string[], from: number): string =>
    list.map((s, i) => `  ${from + i}. ${s}\n`).join('');
  io.stdout(
    // Whoever has the kit came for the plan; the steps below may wait.
    (kit && lang === 'pl' && !flags.dryRun
      ? '\nGotowe. Do planu usunięcia potrzebne jest teraz tylko: stonekeep setup --offline\n'
      : '') +
      `\n${t.next}\n${numbered(steps, 1)}` +
      (later.length > 0 ? `\n${t.later}\n${numbered(later, steps.length + 1)}` : '') +
      (flags.dryRun ? '' : `\n${t.request(at === '' ? '' : shown(root))}\n`) +
      // Only where SQLite is seen: for every other project the text is as it was.
      (flags.dryRun || sqlite.length === 0
        ? ''
        : `\n${(lang === 'en' ? sqliteSeenEn : sqliteSeenPl)(sqlite.map(printable))}\n`) +
      // The same for MongoDB: one paragraph, and only where the project shows it.
      (mongo.length === 0
        ? ''
        : `\n${(lang === 'en' ? mongoSeenEn : mongoSeenPl)(mongo.map(printable))}\n`) +
      `\n${t.disclaimer}\n`,
  );
  return 0;
}
