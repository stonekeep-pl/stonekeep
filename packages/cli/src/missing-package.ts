import { fileURLToPath } from 'node:url';
import { PILOT, VERSION, packageSpecs, type MissingPackageError } from '@stonekeep/core/scan';
import { versionFor } from './first-version.js';

/** What each command does with the packages it asks for. */
const PURPOSE: Readonly<Record<string, string>> = {
  discover: 'czyta bazę PostgreSQL',
  export: 'czyta bazę PostgreSQL',
  delete: 'zmienia dane w bazie PostgreSQL',
  mask: 'kopiuje bazę PostgreSQL z danymi zastępczymi',
  breach: 'liczy rekordy w bazie PostgreSQL',
  evidence: 'otwiera rejestr zgód (plik SQLite)',
  setup: 'wysyła opis schematu do modelu Claude; z opcją --offline działa bez tego pakietu',
};

export interface Installation {
  /** A file of this program: shows how it was installed. */
  program: string;
  cwd: string;
  platform: NodeJS.Platform;
  version: string;
}

const unix = (path: string, platform: NodeJS.Platform): string => {
  const p = path.replace(/\\/g, '/');
  return platform === 'win32' ? p.toLowerCase() : p;
};

/** The command that puts the packages where this copy of the program will find them. */
function installCommand(command: string, specs: string, at: Installation, apart: boolean): string {
  const program = unix(at.program, at.platform);
  const cmd = at.platform === 'win32' ? '.cmd' : '';
  // The project keeps its own version of the package, so ours has to live in another folder.
  if (apart || program.includes('/_npx/')) {
    const packages = [`@stonekeep/cli@${versionFor(command, at.version)}`, ...specs.split(' ')];
    return `npx${cmd} ${packages.map((p) => `-p ${p}`).join(' ')} stonekeep ${command} (dalej te same opcje co teraz)`;
  }
  const then = ', potem uruchom to samo polecenie jeszcze raz';
  const root = program.split('/node_modules/')[0] ?? '';
  const inProject = `${unix(at.cwd, at.platform)}/`.startsWith(`${root}/`);
  if (!program.includes('/node_modules/') || inProject)
    return program.includes('/.pnpm/')
      ? `pnpm add --save-dev ${specs}${then}`
      : `npm${cmd} install --save-dev ${specs}${then}`;
  return `npm${cmd} install --global ${specs}${then}`;
}

/** Three lines: what happened, why, what to do. Never repeats the options: they may name a person. */
export function howToAdd(
  error: MissingPackageError,
  command: string,
  at: Installation = {
    program: fileURLToPath(import.meta.url),
    cwd: process.cwd(),
    platform: process.platform,
    version: VERSION,
  },
  pilot: boolean = PILOT,
): string {
  const one = error.packages.length === 1;
  // the kit has no npm behind it, and these parts are left out on purpose
  if (pilot)
    return [
      `w zestawie pilotażowym nie ma części: ${error.packages.join(', ')}. Niczego nie zmieniono.`,
      `Dlaczego: „stonekeep ${command}” ${PURPOSE[command] ?? 'potrzebuje jej do pracy'}, a zestaw ma działać na każdym systemie i bez internetu.`,
      `Co zrobić: ${command === 'setup' ? 'użyj „stonekeep setup --offline”' : 'pomiń to polecenie; będzie działać w zwykłym wydaniu'}.`,
    ].join('\n');
  return [
    error.found === undefined
      ? `brakuje ${one ? 'pakietu' : 'pakietów'}: ${error.packages.join(', ')}. Niczego nie zmieniono.`
      : `projekt ma ${error.found}, a Stonekeep potrzebuje: ${packageSpecs(error.packages).join(', ')}. Niczego nie zmieniono.`,
    `Dlaczego: „stonekeep ${command}” ${PURPOSE[command] ?? 'potrzebuje go do pracy'}. Do wersji 0.9.0 npm pobierał ${one ? 'ten pakiet' : 'te pakiety'} przy każdym pierwszym skanie; teraz tylko wtedy, gdy ${one ? 'jest potrzebny' : 'są potrzebne'}.`,
    `Co zrobić: ${installCommand(command, packageSpecs(error.packages).join(' '), at, error.found !== undefined)}`,
  ].join('\n');
}
