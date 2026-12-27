/**
 * Which files of the repository say where a variable leads on the server: compose and what it loads with
 * `env_file`, an `.env` for the server. A pattern to copy from and an `.env` of one machine do not.
 */
import { describe, expect, it } from 'vitest';
import {
  envAddresses,
  envFilesOf,
  isProductionEnv,
  outsideHosts,
  type ServerEnvFile,
} from '../src/changes/index.js';

describe('files that say what runs on the server', () => {
  it('takes `.env.production` and its kin for the server, and no file of one machine', () => {
    for (const p of ['.env.production', 'app/.env.prod', '.env.staging', '.env.production.eu'])
      expect(isProductionEnv(p), p).toBe(true);
    for (const p of [
      '.env',
      '.env.local',
      '.env.development',
      '.env.production.local',
      '.env.example',
      '.env.test',
    ])
      expect(isProductionEnv(p), p).toBe(false);
  });

  it('reads the files that compose loads with `env_file`, in each of its forms', () => {
    const text = `services:
  app:
    env_file: ./config/a.env
  worker:
    env_file:
      - b.conf
      - path: ../wspolne/c.env
        required: false
      - /etc/sklep/d.env
      - \${GDZIE}/e.env
      - ../../poza/f.env
`;
    expect(envFilesOf({ path: 'deploy/docker-compose.yml', text })).toEqual([
      'deploy/b.conf',
      'deploy/config/a.env',
      'wspolne/c.env',
    ]);
    expect(envFilesOf({ path: 'README.md', text })).toEqual([]);
  });

  it('reads a host without `https://` only from a variable that is named for a host', () => {
    const found = envAddresses(
      'PARTNER_HOST=api.partner-jodla.pl\nSMTP_SERVER=smtp.poczta-buk.pl:587\nWERSJA=1.2.3\nNAZWA=sklep.pl\nKOLEJKA_HOST=localhost\nPLIK_HOST=dane.csv2\n',
    );
    expect(found.map((a) => `${a.name}=${a.host}`)).toEqual([
      'PARTNER_HOST=api.partner-jodla.pl',
      'SMTP_SERVER=smtp.poczta-buk.pl',
    ]);
  });

  it('tells what the server is given from what a pattern proposes', () => {
    const env: ServerEnvFile = {
      path: 'config/produkcja.env',
      text: 'EGZEKUCJE_URL=https://api.egzekucje-jesion.pl/v2\n',
      isEnv: true,
    };
    const files = [
      env,
      { path: '.env.example', text: 'PARTNER_URL=https://api.partner-jodla.pl/v2\n' },
      {
        path: 'docker-compose.yml',
        text: 'services:\n  app:\n    environment:\n      HURT_URL: https://api.hurtownia-sosna.pl\n',
      },
    ];
    expect([...outsideHosts(files, 'server').keys()].sort()).toEqual(['EGZEKUCJE_URL', 'HURT_URL']);
    expect([...outsideHosts(files, 'pattern').keys()]).toEqual(['PARTNER_URL']);
    expect(outsideHosts(files).size).toBe(3);
    // the same text under a name that says nothing is no list of variables
    expect(outsideHosts([{ path: env.path, text: env.text }]).size).toBe(0);
  });
});
