// The check of the computer and the reset. Run: node --test examples/sklep-wisla/przebieg/srodowisko.test.mjs
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  MARK,
  findBash,
  makeFolder,
  nodeFits,
  opisResetu,
  reset,
  spisz,
  whatIsMissing,
} from './srodowisko.mjs';

const dir = mkdtempSync(join(tmpdir(), 'scenariusz-srodowisko-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(dir, `wynik-${++n}`);

describe('what is missing', () => {
  it('nothing here, and nothing is created', async () => {
    const out = fresh();
    assert.deepEqual(await whatIsMissing({ out }), []);
    assert.equal(existsSync(out), false);
  });

  it('names everything at once, not only the first thing', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((ok) => server.once('listening', ok));
    const { port } = server.address();
    const missing = await whatIsMissing({
      out: fresh(),
      builds: [{ file: join(dir, 'nie-ma.js'), how: 'pnpm build' }],
      ports: [port],
      probe: {
        node: 'v18.20.0',
        run: () => ({ status: 1, stdout: '' }),
        statfs: () => ({ bavail: 10, bsize: 1024 * 1024 }),
      },
    });
    server.close();
    const text = missing.join('\n');
    for (const part of ['v18.20.0', 'git', 'pnpm build', `port ${port}`, 'jest 10 MB'])
      assert.ok(text.includes(part), part);
    assert.equal(missing.length, 5);
  });

  it('knows the versions of Node the packages accept', () => {
    for (const v of ['v20.19.0', 'v22.13.1', 'v24.0.0', 'v26.1.0']) assert.ok(nodeFits(v), v);
    for (const v of ['v18.20.0', 'v20.18.9', 'v21.7.0', 'v22.12.0', 'v23.5.0'])
      assert.ok(!nodeFits(v), v);
  });

  it('without bash it says what to install', async () => {
    const run = (file) => ({ status: file === 'git' ? 0 : 1, stdout: 'git version 2.45.1' });
    assert.equal(findBash(run, 'linux'), undefined);
    const missing = await whatIsMissing({ out: fresh(), probe: { run, platform: 'linux' } });
    assert.match(missing.join(), /Bash/);
  });
});

describe('reset', () => {
  const made = () => {
    const out = makeFolder(fresh());
    mkdirSync(join(out, 'wisla'));
    writeFileSync(join(out, 'wisla', 'raport.json'), '{}');
    mkdirSync(join(out, 'projekt/.git/objects'), { recursive: true });
    writeFileSync(join(out, 'projekt/.git/objects/ab'), 'x', { mode: 0o444 });
    writeFileSync(join(out, 'projekt/.git/HEAD'), 'main');
    spisz(out);
    return out;
  };
  const kept = (out) => assert.equal(existsSync(join(out, 'wisla', 'raport.json')), true);

  it('deletes its own folder, and the place can be used again', () => {
    const out = made();
    reset(out);
    assert.equal(existsSync(out), false);
    makeFolder(out);
  });

  it('a folder that holds something is never taken over', () => {
    const out = made();
    assert.throws(() => makeFolder(out), /nie jest pusty/);
    const theirs = fresh();
    mkdirSync(theirs);
    writeFileSync(join(theirs, 'umowa.txt'), 'x');
    assert.throws(() => makeFolder(theirs), /nie jest pusty/);
  });

  for (const [name, prepare, why] of [
    ['there is no mark', (out) => rmSync(join(out, MARK)), /nie ma w nim znaku/],
    [
      'the mark is damaged',
      (out) => writeFileSync(join(out, MARK), '{"kind":"stonekeep-scenariusz"}'),
      /nie ma w nim znaku/,
    ],
    [
      'the run was cut before it wrote its list',
      (out) => {
        rmSync(out, { recursive: true });
        makeFolder(out);
        mkdirSync(join(out, 'wisla'));
        writeFileSync(join(out, 'wisla', 'raport.json'), '{}');
      },
      /nie ma spisu plików/,
    ],
  ])
    it(`refuses when ${name}`, () => {
      const out = made();
      prepare(out);
      assert.throws(() => reset(out), why);
      kept(out);
    });

  it('leaves every file and folder of a person, names them, and leaves the folder', () => {
    const out = made();
    writeFileSync(join(out, 'umowa.txt'), 'x');
    writeFileSync(join(out, 'wisla', 'notatki.txt'), 'x');
    mkdirSync(join(out, 'wisla', 'zdjecia'));
    const r = reset(out);
    assert.deepEqual(r.rest, ['umowa.txt', 'wisla/notatki.txt', 'wisla/zdjecia/']);
    for (const f of ['umowa.txt', 'wisla/notatki.txt', 'wisla/zdjecia'])
      assert.equal(existsSync(join(out, f)), true, f);
    for (const f of ['wisla/raport.json', 'projekt', MARK])
      assert.equal(existsSync(join(out, f)), false, f);
    assert.match(opisResetu(r), /zostaje[\s\S]*umowa\.txt/);
    // The mark is gone: nobody can call the folder ours again.
    assert.throws(() => reset(out), /nie ma w nim znaku/);
  });

  it('a file of the run that a person changed is theirs now; what git rewrites is not', () => {
    const out = made();
    writeFileSync(join(out, 'wisla', 'raport.json'), '{"moje": true}');
    writeFileSync(join(out, 'projekt/.git/HEAD'), 'inna gałąź');
    assert.deepEqual(reset(out).rest, ['wisla/raport.json']);
  });

  it('does not follow a link inside: what it leads to stays', () => {
    const out = made();
    const theirs = fresh();
    mkdirSync(theirs);
    writeFileSync(join(theirs, 'zdjecie.jpg'), 'x');
    symlinkSync(theirs, join(out, 'wisla', 'skrot'), 'junction');
    assert.deepEqual(reset(out).rest, ['wisla/skrot']);
    assert.equal(existsSync(join(theirs, 'zdjecie.jpg')), true);
  });

  it('a later list adds only what the program made, not what a person put in', () => {
    const out = made();
    writeFileSync(join(out, 'umowa.txt'), 'x');
    mkdirSync(join(out, 'panel'));
    writeFileSync(join(out, 'panel', 'agency.db'), 'x');
    spisz(out, ['panel']);
    assert.deepEqual(reset(out).rest, ['umowa.txt']);
  });

  it('refuses a copy and a moved folder: the path and the name alone prove nothing', () => {
    const out = made();
    const copy = fresh();
    cpSync(out, copy, { recursive: true });
    assert.throws(() => reset(copy), /skopiowano albo przeniesiono/);
    kept(copy);
    const moved = fresh();
    renameSync(out, moved);
    assert.throws(() => reset(moved), /skopiowano albo przeniesiono/);
    kept(moved);
  });

  it('refuses another folder in the place of its own', () => {
    const out = made();
    const other = made();
    rmSync(out, { recursive: true });
    cpSync(other, out, { recursive: true });
    assert.throws(() => reset(out), /skopiowano albo przeniesiono/);
    kept(out);
  });

  it('refuses a link to its own folder', () => {
    const out = made();
    const link = fresh();
    symlinkSync(out, link, 'junction');
    assert.throws(() => reset(link), /zwykły folder/);
    kept(out);
  });

  it('refuses a folder that is not there', () => {
    assert.throws(() => reset(fresh()), /nie ma takiego folderu/);
  });
});
