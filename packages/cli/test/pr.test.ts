/**
 * `stonekeep pr`: the question of the owner is "the schema is the same, who gets the phone number
 * now?". Real repositories, real analysis of TypeScript, invented data.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import { main, type Io } from '../src/index.js';

let dir: string;
let template: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  }).toString();
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const pr = async (...more: string[]) => {
  const r = await run('pr', '--base', 'main', '--format', 'json', ...more);
  return { ...r, review: (r.out === '' ? undefined : JSON.parse(r.out)) as ChangeReview };
};
const brief = (r: ChangeReview) => r.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId}`);

const CONFIG = {
  flows: {
    models: { User: 'users' },
    modelModules: { User: ['src/user.ts'] },
    loggers: ['logger'],
    http: {
      client: 'axios',
      targets: {
        KURIER_URL: { name: 'kurier', kind: 'external_service' },
        ASYSTENT_URL: { name: 'asystent', kind: 'external_service' },
      },
    },
  },
};
const CODE = (body: string) => `import axios from 'axios';
import { logger } from './logger';
import { ASYSTENT_URL, KURIER_URL } from './adresy';
import type { User } from './user';

export async function obsluz(user: User) {
${body}
}
`;
const COURIER = '  await axios.post(KURIER_URL, { tel: user.telefon });';
const TO_AI = '  await axios.post(ASYSTENT_URL, { pytanie: user.telefon });';
const RULES = `version: 1
revision: '2026-12'
project: sklep
aiRecipients: [asystent]
prohibitions:
  - id: kontakt-nie-do-ai
    categories: [contact]
    sinks: [ai]
    reason: Klient nie zgadza się na wysyłanie danych klientów do modeli.
`;

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), 'stonekeep-pr-'));
  dir = template;
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('db/1.sql', 'CREATE TABLE users (id int, email text, telefon text);\n');
  write('src/user.ts', 'export interface User { email: string; telefon: string }\n');
  write('src/obsluga.ts', CODE(COURIER));
  write('stonekeep.config.json', JSON.stringify(CONFIG));
  write('stonekeep.change-policy.yaml', RULES);
  await run('scan');
  commit('wydanie A');
  git('switch', '-q', '-c', 'zmiana');
});
afterAll(() => rmSync(template, { recursive: true, force: true }));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-'));
  cpSync(template, dir, { recursive: true });
});
afterEach(async () => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  await new Promise((done) => setTimeout(done, 20));
});

describe('the same schema, a new recipient', () => {
  it('is blocked by the ban, while `check` sees nothing; the fix makes it pass', async () => {
    write('src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}\n  logger.info({ t: user.telefon });`));
    commit('asystent');
    expect((await run('check', '--base', 'main')).code).toBe(0);
    const bad = await pr();
    expect(bad.code).toBe(1);
    expect(brief(bad.review)).toEqual([
      'block new-ai-transfer users.telefon',
      'review new-path users.telefon',
    ]);
    expect(bad.review.items[0]?.location).toEqual({ file: 'src/obsluga.ts', line: 8 });
    expect(bad.review.history.transfers).toBe(1); // the courier was there before

    write('src/obsluga.ts', CODE(COURIER));
    commit('poprawka');
    const good = await pr();
    expect(good.code).toBe(0);
    expect(good.review.items).toEqual([]);
  });

  it('needs a review without a ban: exit 0, or 1 when the project asks for it', async () => {
    write('src/obsluga.ts', CODE(`${COURIER}\n  logger.info(user.telefon);`));
    commit('dziennik');
    expect((await pr()).code).toBe(0);
    expect((await pr('--przeglad-zatrzymuje')).code).toBe(1);
  });

  it('is not hidden by taking the target or the logger out of the settings', async () => {
    write('src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}`));
    const targets = { KURIER_URL: CONFIG.flows.http.targets.KURIER_URL };
    write(
      'stonekeep.config.json',
      JSON.stringify({ flows: { ...CONFIG.flows, http: { client: 'axios', targets } } }),
    );
    commit('ukryte');
    const renamed = await pr();
    expect(renamed.code).toBe(1);
    expect(brief(renamed.review)).toContain('block new-ai-transfer users.telefon');
    write('stonekeep.config.json', '{}');
    commit('bez sekcji');
    expect((await pr()).code).toBe(1);
  });

  it('is not hidden by editing the rules in the same change; merged first, the edit works', async () => {
    write('src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}`));
    rmSync(join(dir, 'stonekeep.change-policy.yaml'));
    commit('bez zasad');
    const r = await pr();
    expect(r.code).toBe(1);
    expect(r.review.items[0]?.accepted.because).toBe('kontakt-nie-do-ai');

    git('checkout', '-q', 'main');
    write(
      'stonekeep.change-policy.yaml',
      `${RULES.replace("'2026-12'", "'2026-12b'")}exceptions:\n  - rule: kontakt-nie-do-ai\n    field: users.telefon\n    recipient: asystent\n    owner: IOD\n    reason: umowa powierzenia\n    expiresOn: 2099-01-31\n`,
    );
    commit('wyjątek uzgodniony');
    git('checkout', '-q', '-b', 'druga');
    write('src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}`));
    commit('asystent');
    const allowed = await pr();
    expect(allowed.code).toBe(0);
    expect(brief(allowed.review)).toEqual(['show new-ai-transfer users.telefon']);
  });

  it('follows a ban that was accepted on the base branch after this branch started', async () => {
    git('switch', '-q', 'main');
    write(
      'stonekeep.change-policy.yaml',
      `${RULES.replace("'2026-12'", "'2027-01'")}  - id: kontakt-nie-do-dziennika\n    categories: [contact]\n    sinks: [log]\n    reason: dzienniki czyta zewnętrzna firma\n`,
    );
    commit('nowy zakaz');
    git('switch', '-q', 'zmiana');
    write('src/obsluga.ts', CODE(`${COURIER}\n  logger.info(user.telefon);`));
    commit('dziennik');
    const r = await pr();
    expect(r.code).toBe(1);
    expect(r.review.items[0]).toMatchObject({
      because: 'kontakt-nie-do-dziennika',
      kind: 'new-path',
    });
    // the branch did not touch the rules, so nothing says that it changed them
    expect(brief(r.review)).toHaveLength(1);
  });
});

describe('GitHub Actions and GitLab CI', () => {
  it('get the same items, decisions and exit code', async () => {
    write('db/2.sql', 'ALTER TABLE users ADD COLUMN pesel char(11);\n');
    write('src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}\n  logger.info(user.email);`));
    await run('scan');
    commit('wydanie B');
    const github = await run(
      'pr',
      '--base',
      'main',
      '--format',
      'github',
      '--zapisz',
      'gitlab=gl.json',
      '--zapisz',
      'sarif=s.sarif',
      '--zapisz',
      'markdown=k.md',
    );
    const gitlab = await run('pr', '--base', 'main', '--format', 'gitlab');
    expect([github.code, gitlab.code]).toEqual([1, 1]);
    const issues = JSON.parse(gitlab.out) as {
      severity: string;
      description: string;
      location: { path: string; lines: { begin: number } };
    }[];
    const level: Record<string, string> = { error: 'blocker', warning: 'major', notice: 'info' };
    const lines = [
      ...github.out.matchAll(/^::(\w+) file=([^,]+),line=(\d+),[^:]*(?:%3A[^:]*)*::(.*)$/gm),
    ];
    expect(lines.map((m) => [level[m[1] ?? ''], m[4], m[2], Number(m[3])])).toEqual(
      issues.map((i) => [i.severity, i.description, i.location.path, i.location.lines.begin]),
    );
    expect(issues.map((i) => i.severity)).toEqual(['blocker', 'major', 'major']);
    expect(readFileSync(join(dir, 'gl.json'), 'utf8')).toBe(gitlab.out);
    expect(readFileSync(join(dir, 'k.md'), 'utf8')).toContain('**zablokuj**');
    expect(existsSync(join(dir, 's.sarif'))).toBe(true);
  });

  it('get paths from the top of the repository for a project in a folder', async () => {
    git('switch', '-q', 'main');
    for (const name of [
      'db',
      'src',
      'stonekeep.config.json',
      'stonekeep-datamap.json',
      'stonekeep.change-policy.yaml',
    ]) {
      mkdirSync(join(dir, 'apps/sklep'), { recursive: true });
      git('mv', name, `apps/sklep/${name}`);
    }
    commit('przeniesiony');
    git('switch', '-q', '-c', 'w-folderze');
    write('apps/sklep/src/obsluga.ts', CODE(`${COURIER}\n${TO_AI}`));
    commit('asystent');
    const r = await run('pr', 'apps/sklep', '--base', 'main', '--format', 'github');
    expect(r.code).toBe(1);
    expect(r.out).toContain('file=apps/sklep/src/obsluga.ts,line=8');
  });
});

describe('nothing is green by accident', () => {
  it('no schema, an unreadable schema, damaged rules, an unknown version', async () => {
    write('db/2.sql', 'CREATE TABLE faktury (\n  nip text,\n');
    commit('urwany plik');
    const cut = await pr();
    expect([cut.code, cut.review.complete]).toEqual([1, false]);
    const accepted = await pr('--allow-incomplete');
    expect(accepted.code).toBe(0);
    expect(accepted.review.unchecked.map((u) => u.text).join()).toContain('db/2.sql');

    rmSync(join(dir, 'db'), { recursive: true });
    commit('bez schematu');
    const none = await pr('--allow-incomplete');
    expect(none.code).toBe(1);
    expect(none.review.gaps.join()).toContain('Nie odczytano żadnego schematu');

    write('stonekeep.change-policy.yaml', 'version: 1\nzakazy: []\n');
    const damaged = await pr();
    expect(damaged.code).toBe(2);
    expect(damaged.err).toContain('ma błędy i niczego z niego nie użyto');
    expect((await run('pr', '--base', 'nie-ma-takiej')).code).toBe(2);
    expect((await run('pr')).code).toBe(2);
  });

  it('damaged rules on the base branch stop the check until a person repairs them', async () => {
    git('switch', '-q', 'main');
    write('stonekeep.change-policy.yaml', '<<<<<<< HEAD\nversion: 1\n');
    commit('konflikt');
    git('switch', '-q', '-c', 'trzecia');
    const r = await pr();
    expect(r.code).toBe(1);
    expect(r.review.gaps.join()).toContain('są uszkodzone');
    write('stonekeep.change-policy.yaml', RULES);
    commit('naprawa');
    const repair = await pr();
    expect(repair.code).toBe(1);
    expect(repair.review.gaps.join()).toContain('są uszkodzone');
  });

  it('a version compared with itself says so, and new unread places are marked', async () => {
    const self = await run('pr', '--base', 'HEAD');
    expect(self.out).toContain('Porównano wersję z nią samą');
    write('models/opinia.js', 'const s = new mongoose.Schema({ autor: String });\n');
    commit('mongo');
    const r = await pr();
    expect(r.review.unchecked.filter((u) => u.isNew).map((u) => u.file)).toEqual([
      'models/opinia.js',
    ]);
  });

  it('code that was to be analysed and could not be is a gap, not "nothing found"', async () => {
    write(
      'stonekeep.config.json',
      JSON.stringify({ flows: { ...CONFIG.flows, models: { User: 'nie_ma' } } }),
    );
    commit('literówka');
    const r = await pr();
    expect(r.code).toBe(1);
    expect(r.review.gaps.join()).toContain('Nie sprawdzono kodu');
  });
});

it('leaves the repository and the temporary folder as they were', async () => {
  const before = git('status', '--porcelain');
  // those of this process: another suite may work in the same temporary folder at the same time
  const temps = () =>
    readdirSync(tmpdir()).filter(
      (n) => /^stonekeep-(?:base|git|schema)-/.test(n) && n.includes(`-${process.pid}-`),
    );
  await pr();
  expect(git('status', '--porcelain')).toBe(before);
  expect(temps()).toEqual([]);
});
