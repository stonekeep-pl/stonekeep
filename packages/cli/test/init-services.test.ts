import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { serviceProposalLines } from '../src/init-services.js';

const made: string[] = [];
const project = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-init-services-'));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('init proposes a described service it can see', () => {
  it('a package of the service gives one proposal with the entry and the page', () => {
    const dir = project({
      'package.json': JSON.stringify({ dependencies: { smsapi: '^2.0.0', left: '1.0.0' } }),
    });
    const text = serviceProposalLines(dir, 'pl').join('\n');
    expect(text).toContain('SMSAPI (npm: smsapi)');
    expect(text).toContain('- type: smsapi');
    expect(text).toContain('apiKey: env:SMSAPI_API_KEY');
    // Found by the phone number, so the identity names the phone column.
    expect(text).toContain('identity: { phone: { column: phone }');
    expect(text).toContain('https://www.smsapi.pl/docs');
    expect(text).toContain('niczego nie zapisano');
    expect(text).toContain('niczego nie usuwa');
    expect(text).not.toContain('left');
  });

  it('composer and the name of a variable are seen too, and no value is read', () => {
    const dir = project({
      'composer.json': JSON.stringify({ require: { 'automattic/woocommerce': '^3.1' } }),
      '.env.example': 'BREVO_API_KEY=xkeysib-do-not-print\nOTHER=1\n',
    });
    const text = serviceProposalLines(dir, 'en').join('\n');
    expect(text).toContain('WooCommerce (composer: automattic/woocommerce)');
    expect(text).toContain('apiSecret: env:WOOCOMMERCE_API_SECRET');
    // English output names the sign in English.
    expect(text).toContain('Brevo (variable: BREVO_API_KEY)');
    expect(text).not.toContain('zmienna');
    expect(serviceProposalLines(dir, 'pl').join('\n')).toContain('Brevo (zmienna: BREVO_API_KEY)');
    expect(text).not.toContain('xkeysib');
    expect(text).toContain('nothing was written');
  });

  it('a service of the second group is proposed with both of its secrets', () => {
    const dir = project({
      'package.json': JSON.stringify({ dependencies: { 'node-zendesk': '^5.0.0' } }),
      '.env.example': 'KLAVIYO_API_KEY=\n',
    });
    const text = serviceProposalLines(dir, 'en').join('\n');
    expect(text).toContain('Zendesk (npm: node-zendesk)');
    expect(text).toContain('apiSecret: env:ZENDESK_API_SECRET');
    // The comment after a setting is English too, and the Polish one stays in Polish output.
    expect(text).toContain('subdomain: # the name of the Zendesk account');
    expect(text).not.toContain('nazwa konta');
    expect(serviceProposalLines(dir, 'pl').join('\n')).toContain(
      'subdomain: # nazwa konta Zendesk',
    );
    expect(text).toContain('Klaviyo (variable: KLAVIYO_API_KEY)');
  });

  it('nothing seen, a broken file or no file at all: no line', () => {
    expect(serviceProposalLines(project({}), 'pl')).toEqual([]);
    expect(serviceProposalLines(project({ 'package.json': '{ broken' }), 'pl')).toEqual([]);
    expect(
      serviceProposalLines(project({ 'package.json': JSON.stringify({ dependencies: [] }) }), 'pl'),
    ).toEqual([]);
  });
});
