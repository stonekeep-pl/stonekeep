/**
 * `stonekeep uslugi`: the two things a person does with an own description of a service
 * (`stonekeep.uslugi/<id>.json`): check the file without any network, and approve it on this
 * computer so that it may run. Nothing here calls a provider.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { StonekeepError } from '@stonekeep/core';
import type { Io } from './index.js';

const HELP = `stonekeep uslugi: własne opisy usług z folderu stonekeep.uslugi

Użycie:
  stonekeep uslugi sprawdz <plik.json> [kolejny.json ...]
  stonekeep uslugi zatwierdz <id> [-c <stonekeep.connector.yaml>]

sprawdz    Czyta opis usługi i mówi po polsku, co jest w nim nie tak i co wolno wpisać.
           Z nikim się nie łączy i niczego nie zapisuje.
zatwierdz  Pokazuje, dokąd własna usługa wyśle zapytania, które sekrety (same nazwy) i jakie dane
           osoby, a potem pyta o zgodę. Zgoda jest zapisana poza projektem, w ustawieniach
           użytkownika tego komputera, i dotyczy dokładnie tego opisu i tego wpisu
           w stonekeep.connector.yaml. Po każdej zmianie jednego z nich trzeba zatwierdzić ponownie.
           Bez zatwierdzenia delete i export odmawiają pracy z własną usługą, także na sucho.
           Działa tylko w terminalu, w którym ktoś może odpowiedzieć; dla CI nie ma osobnego
           sposobu. Zgoda jest trwała: następne uruchomienia nie pytają aż do zmiany opisu,
           wpisu albo folderu projektu.

Sekrety własnej usługi: tylko zmienne środowiska o nazwie USLUGA_<ID>_..., na przykład
env:USLUGA_MOJ_CRM_KEY dla usługi moj-crm. Nigdy adres bazy ani plik.

Opcje:
  -c, --config <plik>  Plik z wpisem usługi (domyślnie stonekeep.connector.yaml w bieżącym folderze)
  -h, --help           Ta pomoc

Kody wyjścia:
  0  opis poprawny albo usługa zatwierdzona
  1  opis ma błędy albo nie było zgody
  2  polecenia nie dało się wykonać
`;

const YES = new Set(['tak', 't']);

/**
 * Before a command makes connectors: every own service that nobody here has approved in this form
 * is shown and asked about. Without a terminal nothing is asked and the refusal names the command.
 */
export async function approveOwnServices(
  entries: readonly unknown[],
  projectDir: string,
  io: Io,
): Promise<void> {
  const c = await import('@stonekeep/connectors');
  const missing = c.unapproved(c.approvalNeeds(entries, projectDir), io.env, projectDir);
  if (missing.length === 0) return;
  // without a terminal the connectors package refuses with the exact command
  if (!io.ask) return;
  for (const need of missing) {
    io.stderr(`\n${c.approvalCardPl(need).join('\n')}\n`);
    const answer = (await io.ask('Zatwierdzić tę usługę na tym komputerze? [tak/nie] '))
      .trim()
      .toLowerCase();
    if (!YES.has(answer))
      throw new StonekeepError(
        'CONFIG',
        `Usługa ${c.oneLine(need.service)} nie została zatwierdzona. Niczego nie wysłano i nie odczytano żadnego sekretu.`,
      );
    const file = c.recordApproval(need, io.env, projectDir);
    io.stderr(`Zatwierdzenie zapisane w ${file}\n`);
  }
}

async function check(files: readonly string[], io: Io): Promise<number> {
  const c = await import('@stonekeep/connectors');
  const builtin = new Set(
    c
      .createDefaultRegistry()
      .list()
      .map((p) => p.type),
  );
  let code = 0;
  for (const given of files) {
    const file = resolve(io.cwd, given);
    const shown = c.oneLine(given);
    let text: string;
    try {
      if (statSync(file).size > 200_000) throw new Error('too big');
      text = readFileSync(file, 'utf8');
    } catch {
      io.stderr(`${shown}: nie da się odczytać pliku (albo ma ponad 200 kB)\n`);
      code = 2;
      continue;
    }
    const verdict = c.explainDefinitionPl(text);
    const problems = [...verdict.problemsPl];
    if (verdict.ok) {
      const id = String((JSON.parse(text) as { id: unknown }).id);
      if (basename(file) !== `${id}.json`)
        problems.push(`plik: nazwa pliku musi być taka jak id, czyli ${id}.json`);
      if (builtin.has(id)) problems.push('id: ta nazwa jest zajęta przez wbudowaną usługę');
    }
    if (problems.length === 0) {
      const id = basename(file, '.json');
      io.stdout(
        `${shown}: opis jest poprawny. To definicja własna: Stonekeep niczego w niej nie usuwa i mówi, że nie jest sprawdzona.\n` +
          `  Sekret we wpisie: env:${c.ownSecretPrefix(id)}KEY (nazwa zmiennej musi zaczynać się od ${c.ownSecretPrefix(id)}).\n` +
          `  Zanim usługa zadziała, zatwierdź ją w terminalu: ${c.approveCommand(id)}\n`,
      );
      if (verdict.warningsPl.length > 0) {
        io.stdout('  Uwagi (opis przechodzi, ale sprawdź, czy o to chodziło):\n');
        for (const w of verdict.warningsPl) io.stdout(`  - ${w}\n`);
      }
      continue;
    }
    if (code === 0) code = 1;
    io.stdout(`${shown}: błędów: ${problems.length}\n`);
    for (const p of problems) io.stdout(`  - ${c.oneLine(p)}\n`);
    if (verdict.notePl !== undefined) io.stdout(`  ${verdict.notePl}\n`);
  }
  return code;
}

async function approve(id: string, configFile: string, io: Io): Promise<number> {
  const c = await import('@stonekeep/connectors');
  const path = resolve(io.cwd, configFile);
  if (!existsSync(path))
    throw new StonekeepError(
      'CONFIG',
      `Nie ma pliku ${configFile}. Uruchom polecenie w folderze projektu albo podaj plik w --config.`,
    );
  const engine = await import('@stonekeep/core/engine');
  const { config } = engine.parseConnectorConfig(readFileSync(path, 'utf8'), path);
  const projectDir = dirname(path);
  const needs = c.approvalNeeds(config.saas, projectDir).filter((n) => n.service === id);
  if (needs.length === 0)
    throw new StonekeepError(
      'CONFIG',
      `W ${configFile} nie ma wpisu własnej usługi ${c.oneLine(id)} (saas: - type: ${c.oneLine(id)}) ` +
        `albo w folderze stonekeep.uslugi nie ma jej opisu. Wbudowanych usług nie trzeba zatwierdzać.`,
    );
  const missing = c.unapproved(needs, io.env, projectDir);
  if (missing.length === 0) {
    io.stdout(`Usługa ${id} jest już zatwierdzona w tej postaci.\n`);
    return 0;
  }
  if (!io.ask)
    throw new StonekeepError(
      'CONFIG',
      'Zatwierdzenie wymaga terminala, w którym ktoś odpowie na pytanie, a tu nie ma kogo zapytać. Niczego nie zapisano. W skrypcie i w CI usługi zatwierdzić się nie da.',
    );
  for (const need of missing) {
    io.stdout(`${c.approvalCardPl(need).join('\n')}\n`);
    const answer = (await io.ask('Zatwierdzić tę usługę na tym komputerze? [tak/nie] '))
      .trim()
      .toLowerCase();
    if (!YES.has(answer)) {
      io.stdout('Nie zatwierdzono. Niczego nie zapisano.\n');
      return 1;
    }
    io.stdout(`Zatwierdzenie zapisane w ${c.recordApproval(need, io.env, projectDir)}\n`);
  }
  return 0;
}

/** A mistake of the person who typed the command is one line, as in `delete` and `export`. */
export async function runServicesCommand(args: readonly string[], io: Io): Promise<number> {
  try {
    return await services(args, io);
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    const c = await import('@stonekeep/connectors');
    for (const line of error.message.split('\n')) io.stderr(`error: ${c.oneLine(line)}\n`);
    return 2;
  }
}

async function services(args: readonly string[], io: Io): Promise<number> {
  const [verb, ...rest] = args;
  if (verb === undefined || verb === '--help' || verb === '-h' || rest.includes('--help')) {
    io.stdout(HELP);
    return verb === undefined ? 2 : 0;
  }
  if (verb === 'sprawdz' || verb === 'sprawdź' || verb === 'check') {
    if (rest.length === 0)
      throw new StonekeepError('CONFIG', 'Podaj plik: stonekeep uslugi sprawdz <plik.json>');
    return check(rest, io);
  }
  if (verb === 'zatwierdz' || verb === 'zatwierdź' || verb === 'approve') {
    let config = 'stonekeep.connector.yaml';
    const ids: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i] ?? '';
      if (a === '-c' || a === '--config') config = rest[++i] ?? config;
      else if (a.startsWith('-'))
        throw new StonekeepError('CONFIG', `Nieznana opcja ${a}. Pomoc: stonekeep uslugi --help`);
      else ids.push(a);
    }
    const [id] = ids;
    if (id === undefined || ids.length !== 1)
      throw new StonekeepError('CONFIG', 'Podaj jedną usługę: stonekeep uslugi zatwierdz <id>');
    return approve(id, config, io);
  }
  throw new StonekeepError(
    'CONFIG',
    `Nieznane polecenie „uslugi ${verb}”. Są dwa: sprawdz i zatwierdz. Pomoc: stonekeep uslugi --help`,
  );
}
