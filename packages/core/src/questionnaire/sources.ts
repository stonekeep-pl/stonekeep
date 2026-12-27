import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { check } from '../check.js';
import { loadConfig } from '../config.js';
import { errorMessage } from '../errors.js';
import { readDataMap } from '../datamap.js';
import { POLICY_FILENAME, readPolicy } from '../policy.js';
import { insideProject } from '../project-path.js';
import { saysNothing } from '../review-types.js';
import { ROPA_FILENAME, readRopaFile, todoPlaces } from '../ropa.js';
import { VERSION } from '../version.js';
import { parseYamlText } from '../yaml-text.js';
import { addDays, dayOf, sha256Of } from './model.js';
import { NOT_CONFIRMED, type EvidenceDraft } from './answers.js';

/** How long a fact that the tool found stays valid when nobody says otherwise. */
export const DEFAULT_VALIDITY_DAYS = 180;

export interface SourceOptions {
  /** The project folder: where the map, the policy and the rules are. */
  root: string;
  now: string;
  /** One role for all evidence found; without it each kind has a suggested role. */
  role?: string | undefined;
  validityDays?: number | undefined;
}

export interface SourceResult {
  drafts: EvidenceDraft[];
  /** What was looked for and not found, or could not be read, in Polish. */
  notes: string[];
}

const SUGGESTED_ROLE = {
  mapa: 'właściciel mapy danych',
  technika: 'zespół techniczny',
  iod: 'inspektor ochrony danych',
} as const;

const posixPath = (root: string, file: string): string =>
  relative(root, file).split(sep).join(posix.sep);

/** SHA-256 of a file inside the project, or `null` when it is gone or is not inside. */
export function hashProjectFile(root: string, source: string): string | null {
  const full = insideProject([root], source);
  if (full === undefined) return null;
  try {
    if (!statSync(full).isFile()) return null;
    return sha256Of(readFileSync(full));
  } catch {
    return null;
  }
}

/** A path from a person, checked to stay inside the project. */
export function projectRelative(root: string, input: string): string {
  const full = resolve(root, input);
  const rel = relative(resolve(root), full);
  if (rel === '' || insideProject([root], full) === undefined)
    throw new Error('Plik dowodu musi leżeć w folderze projektu.');
  return rel.split(sep).join(posix.sep);
}

const plural = (n: number, one: string, few: string, many: string): string =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;

/**
 * Collect what Stonekeep already knows about the project, as facts with their source, date and
 * scope: the map, the check, the policy, the retention rules, the removal settings, the record of
 * processing and the generated documents. The tool reads; it concludes nothing.
 */
export function collectSourceEvidence(options: SourceOptions): SourceResult {
  const root = resolve(options.root);
  const asOf = dayOf(options.now);
  const days = options.validityDays ?? DEFAULT_VALIDITY_DAYS;
  const until = addDays(asOf, days);
  const drafts: EvidenceDraft[] = [];
  const notes: string[] = [];
  const role = (kind: keyof typeof SUGGESTED_ROLE): string => options.role ?? SUGGESTED_ROLE[kind];

  const fileDraft = (
    file: string,
    base: Omit<EvidenceDraft, 'source' | 'sha256' | 'collectedAt' | 'validUntil'> & {
      validUntil?: string;
    },
  ): void => {
    const source = posixPath(root, file);
    const { validUntil, ...rest } = base;
    drafts.push({
      ...rest,
      source,
      sha256: sha256Of(readFileSync(file)),
      collectedAt: asOf,
      validUntil: validUntil !== undefined && validUntil < until ? validUntil : until,
    });
  };

  let config: ReturnType<typeof loadConfig> | undefined;
  try {
    config = loadConfig(root);
  } catch (error) {
    notes.push(`Konfiguracji projektu nie odczytano: ${errorMessage(error)}`);
  }

  // 1. the map
  const mapPath = config?.datamapPath ?? join(root, 'stonekeep-datamap.json');
  let mapFields: string[] = [];
  if (existsSync(mapPath)) {
    try {
      const map = readDataMap(mapPath);
      mapFields = map.fields.map((f) => f.id);
      const entities = new Set(map.fields.map((f) => f.entity));
      const categories = new Map<string, number>();
      for (const f of map.fields) categories.set(f.category, (categories.get(f.category) ?? 0) + 1);
      const list = [...categories]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([c, n]) => `${c}: ${n}`);
      fileDraft(mapPath, {
        origin: 'narzędzie',
        kind: 'mapa-danych',
        title: 'Mapa danych osobowych',
        fact: `Mapa danych wymienia ${map.fields.length} ${plural(map.fields.length, 'pole', 'pola', 'pól')} z danymi osobowymi w ${entities.size} ${plural(entities.size, 'tabeli', 'tabelach', 'tabelach')} (kategorie: ${list.join('; ') || 'brak'}). Zapisano nazwy pól, bez wartości.`,
        version: `mapa danych v${map.version}`,
        role: role('mapa'),
        scope:
          'Nazwy pól wykryte w schematach kodu (SQL, Prisma, TypeORM, JSON Schema, OpenAPI). Nie obejmuje plików, logów, kopii zapasowych, poczty ani systemów zewnętrznych.',
        topics: ['mapa', 'cel', 'aktualnosc'],
        limitation: 'Heurystyczne rozpoznanie po nazwach pól; osoba odpowiedzialna sprawdza listę.',
      });
    } catch (error) {
      notes.push(`Mapy danych nie odczytano: ${errorMessage(error)}`);
    }
  } else notes.push('Nie ma mapy danych (stonekeep-datamap.json): uruchom `stonekeep scan`.');

  // 2. the check of the code against the map
  if (config !== undefined && existsSync(mapPath)) {
    try {
      const r = check(config, readDataMap(mapPath));
      const warn =
        r.unmapped.length > 0
          ? ` Pola bez wpisu w mapie: ${r.unmapped.map((f) => f.id).join(', ')}.`
          : '';
      drafts.push({
        origin: 'narzędzie',
        kind: 'kontrola',
        title: 'Kontrola kodu względem mapy danych',
        fact: `Kontrola \`stonekeep check\`: w kodzie wykryto ${r.detected} ${plural(r.detected, 'pole', 'pola', 'pól')} z danymi osobowymi; bez wpisu w mapie: ${r.unmapped.length}; wpisów, których już nie ma w kodzie: ${r.stale.length}; plików schematu przeczytano: ${r.filesScanned}.${warn}`,
        source: '',
        version: `stonekeep ${VERSION}`,
        collectedAt: asOf,
        validUntil: until,
        role: role('technika'),
        scope:
          'Schematy w folderze projektu w dniu kontroli. Nie obejmuje danych w działającej bazie ani zmian po tej dacie.',
        topics: ['mapa', 'aktualnosc'],
        ...(r.ok
          ? {}
          : {
              limitation:
                'Kontrola wykryła rozbieżności z mapą albo nie przeczytała całego schematu.',
            }),
      });
    } catch (error) {
      notes.push(`Kontroli kodu nie wykonano: ${errorMessage(error)}`);
    }
  }

  // 3. the policy: purposes, owners, review dates
  const policyPath = join(root, POLICY_FILENAME);
  if (existsSync(policyPath)) {
    try {
      const policy = readPolicy(policyPath);
      const decided = Object.entries(policy.fields).filter(
        ([, f]) => !saysNothing(f.purpose) && !saysNothing(f.owner),
      );
      const owners = [...new Set(decided.map(([, f]) => f.owner as string))].sort();
      const reviews = decided
        .map(([, f]) => f.reviewBy)
        .filter((d): d is string => d !== undefined);
      const earliest = reviews.sort()[0];
      const open = mapFields.filter((id) => !decided.some(([k]) => k === id));
      if (decided.length === 0)
        notes.push(
          `Plik ${POLICY_FILENAME} nie ma jeszcze żadnego celu z właścicielem, więc nie jest dowodem.`,
        );
      else
        fileDraft(policyPath, {
          origin: 'narzędzie',
          kind: 'polityka',
          title: 'Cele przetwarzania i właściciele pól',
          fact: `Plik ${POLICY_FILENAME} zapisuje cel i właściciela dla ${decided.length} z ${mapFields.length || decided.length} pól mapy. Właściciele: ${owners.join(', ') || 'brak'}.${open.length > 0 ? ` Bez zapisanego celu lub właściciela: ${open.join(', ')}.` : ''}`,
          version: `polityka v${policy.version}`,
          role: role('iod'),
          scope:
            'Cele i właściciele zapisani przez ludzi; narzędzie sprawdziło tylko kompletność wpisów względem mapy.',
          topics: ['cel', 'dostep', 'mapa'],
          ...(earliest !== undefined ? { validUntil: earliest } : {}),
          ...(open.length > 0
            ? { limitation: 'Część pól nie ma zapisanego celu lub właściciela.' }
            : {}),
        });
    } catch (error) {
      notes.push(`Pliku ${POLICY_FILENAME} nie odczytano: ${errorMessage(error)}`);
    }
  } else notes.push(`Nie ma pliku ${POLICY_FILENAME}: brak zapisanych celów i właścicieli.`);

  // 4. retention rules
  for (const rel of ['retencja/reguly.yaml', 'stonekeep.retention.yaml']) {
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    try {
      const raw = parseYamlText(readFileSync(path, 'utf8'), { schema: 'core' }) as {
        rules?: { id?: string; confirmation?: { status?: string }; reviewBy?: string }[];
      };
      const rules = Array.isArray(raw.rules) ? raw.rules : [];
      const confirmed = rules.filter((r) => r.confirmation?.status === 'confirmed').length;
      const example = rules.filter((r) => r.confirmation?.status === 'example').length;
      const earliest = rules
        .map((r) => r.reviewBy)
        .filter((d): d is string => typeof d === 'string')
        .sort()[0];
      if (confirmed === 0)
        notes.push(
          `Reguł przechowywania (${rel}) nie potwierdziła jeszcze żadna osoba. Są zapisane jako ustalenie, ale nie są proponowane do pytań.`,
        );
      fileDraft(path, {
        origin: 'narzędzie',
        kind: 'retencja',
        title: 'Reguły przechowywania i usuwania',
        fact: `Plan przechowywania ma ${rules.length} ${plural(rules.length, 'regułę', 'reguły', 'reguł')}: potwierdzonych przez osobę ${confirmed}, przykładowych (niepotwierdzonych) ${example}.`,
        version: 'reguły przechowywania',
        role: role('iod'),
        scope:
          'Reguły zapisane w pliku. Narzędzie nie ocenia, czy okresy są zgodne z prawem; potwierdza je osoba po sprawdzeniu źródła.',
        topics: ['retencja', 'usuwanie', ...(confirmed === 0 ? [NOT_CONFIRMED] : [])],
        ...(earliest !== undefined ? { validUntil: earliest } : {}),
        ...(confirmed < rules.length
          ? {
              limitation:
                'Nie wszystkie reguły są potwierdzone przez osobę. Przykładowe okresy nie są dowodem.',
            }
          : {}),
      });
    } catch (error) {
      notes.push(`Reguł przechowywania (${rel}) nie odczytano: ${errorMessage(error)}`);
    }
    break;
  }

  // 5. removal settings: systems that Stonekeep can ask to delete; the file itself stays inside
  const connectorPath = join(root, 'stonekeep.connector.yaml');
  if (existsSync(connectorPath)) {
    try {
      const raw = parseYamlText(readFileSync(connectorPath, 'utf8'), { schema: 'core' }) as {
        connector?: unknown;
        saas?: { name?: unknown; type?: unknown }[];
        tables?: Record<string, { retain?: unknown }>;
        retentionApprovals?: unknown[];
      };
      const systems = (Array.isArray(raw.saas) ? raw.saas : [])
        .map((s) =>
          typeof s.name === 'string' ? s.name : typeof s.type === 'string' ? s.type : '',
        )
        .filter((s) => /^[\w .-]{1,40}$/.test(s));
      const kept = Object.entries(raw.tables ?? {})
        .filter(([, t]) => t.retain !== undefined)
        .map(([name]) => name)
        .filter((n) => /^[\w.-]{1,60}$/.test(n));
      const approvals = Array.isArray(raw.retentionApprovals) ? raw.retentionApprovals.length : 0;
      fileDraft(connectorPath, {
        origin: 'narzędzie',
        kind: 'konfiguracja',
        title: 'Ustawienia usuwania danych w systemach',
        fact: `Konfiguracja usuwania obejmuje bazę${typeof raw.connector === 'string' ? ` (${raw.connector.slice(0, 30)})` : ''} oraz ${systems.length} ${plural(systems.length, 'system zewnętrzny', 'systemy zewnętrzne', 'systemów zewnętrznych')}: ${systems.join(', ') || 'brak'}. Tabele z zapisanym powodem zatrzymania: ${kept.join(', ') || 'brak'}. Zatwierdzeń przechowywania: ${approvals}.`,
        version: 'konfiguracja konektorów',
        role: role('technika'),
        scope:
          'Systemy, do których Stonekeep może wysłać żądanie usunięcia. To nie jest pełny wykaz podmiotów przetwarzających ani umów powierzenia.',
        topics: ['podprocesory', 'usuwanie', 'retencja'],
        limitation:
          'Lista nie dowodzi, że wszyscy podprocesorzy są ujęci, ani że umowy powierzenia są podpisane.',
        noCopy: true,
      });
    } catch (error) {
      notes.push(`Konfiguracji konektorów nie odczytano: ${errorMessage(error)}`);
    }
  }

  // 6. the record of processing
  const ropaPath = join(root, ROPA_FILENAME);
  if (existsSync(ropaPath)) {
    try {
      const ropa = readRopaFile(ropaPath);
      // a starter file is a form: what still says TODO is no recipient and no measure
      const activities = ropa.activities.filter((a) => !saysNothing(a.name));
      const recipients = new Set(
        activities.flatMap((a) => a.recipients).filter((r) => !saysNothing(r)),
      );
      const measures = ropa.securityMeasures.filter((m) => !saysNothing(m)).length;
      const open = todoPlaces(ropa).length;
      if (activities.length === 0 || saysNothing(ropa.controller.name))
        notes.push(
          `Rejestr czynności (${ROPA_FILENAME}) to na razie niewypełniony wzór (miejsc z TODO: ${open}). Nie jest dowodem.`,
        );
      else
        fileDraft(ropaPath, {
          origin: 'narzędzie',
          kind: 'rejestr',
          title: 'Rejestr czynności przetwarzania',
          fact: `Rejestr (art. 30 RODO) opisuje ${activities.length} ${plural(activities.length, 'czynność', 'czynności', 'czynności')} przetwarzania, ${recipients.size} ${plural(recipients.size, 'odbiorcę', 'odbiorców', 'odbiorców')} i ${measures} ${plural(measures, 'środek', 'środki', 'środków')} bezpieczeństwa wspólnych dla czynności.`,
          version: 'rejestr czynności',
          role: role('iod'),
          scope:
            'Treść wpisana przez administratora. Narzędzie sprawdziło strukturę, nie prawdziwość opisów.',
          topics: ['mapa', 'cel', 'podprocesory', 'dostep', 'szyfrowanie', 'retencja'],
          ...(open > 0 ? { limitation: `Miejsca jeszcze niewypełnione (TODO): ${open}.` } : {}),
        });
    } catch (error) {
      notes.push(`Rejestru czynności nie odczytano: ${errorMessage(error)}`);
    }
  }

  // 7. documents of `stonekeep dokumenty`
  const docs: readonly [file: string, title: string, topics: string[]][] = [
    ['procedura-naruszen.md', 'Procedura naruszeń ochrony danych', ['incydent']],
    ['rejestr-naruszen.md', 'Rejestr naruszeń', ['incydent']],
    ['procedura-wnioskow.md', 'Procedura obsługi wniosków osób', ['usuwanie', 'dostep']],
    ['odpowiedzi/usuniecie-danych.md', 'Wzór odpowiedzi: usunięcie danych', ['usuwanie']],
    ['upowaznienie-do-przetwarzania.md', 'Wzór upoważnienia do przetwarzania', ['dostep']],
    ['umowa-powierzenia-checklista.md', 'Lista kontrolna umowy powierzenia', ['podprocesory']],
    ['okresy-przechowywania.md', 'Okresy przechowywania', ['retencja']],
  ];
  const folder = join(root, 'rodo');
  if (existsSync(folder) && statSync(folder).isDirectory()) {
    for (const [file, title, topics] of docs) {
      const path = join(folder, ...file.split('/'));
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      const blanks = (text.match(/\[UZUPEŁNIJ|\bTODO\b/g) ?? []).length;
      if (blanks > 0) {
        notes.push(
          `Dokument „${title}” to na razie wzór: niewypełnionych pól ${blanks}. Nie jest dowodem.`,
        );
        continue;
      }
      fileDraft(path, {
        origin: 'narzędzie',
        kind: 'dokument',
        title,
        fact: `Dokument „${title}” istnieje i ma ${text.split(/\r?\n/).length} wierszy; nie ma w nim pól do uzupełnienia.`,
        version: 'wzór Stonekeep',
        role: role('iod'),
        scope:
          'Wzór wygenerowany przez `stonekeep dokumenty`. Narzędzie nie ocenia, czy dokument działa w firmie.',
        topics,
        limitation: 'Sam dokument nie dowodzi, że procedura obowiązuje i że ktoś jej używa.',
      });
    }
  }
  return { drafts, notes };
}
