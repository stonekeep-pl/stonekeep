/** Which addresses are inside of the own network, and where the host of an address is a value. */
import { describe, expect, it } from 'vitest';
import {
  addressPieces,
  hostOf,
  isInnerAddress,
  isOwnHost,
  normalHost,
} from '../src/flows/paths/address.js';

describe('an inner address', () => {
  it.each(
    '10.0.0.7 172.16.0.1 172.31.255.1 192.168.1.5 127.0.0.1 127.9.9.9 169.254.169.254 0.0.0.0 localhost app.localhost crm.local crm.internal host.docker.internal nas.lan router.home.arpa intranet.corp crm.local. [::1] ::1 [fd12:3456::1] [fc00::1] [fe80::1] [::ffff:10.0.0.7] [::ffff:a00:7] 100.64.0.1 100.100.12.7 100.127.255.254 [::ffff:100.64.0.1]'.split(
      ' ',
    ),
  )('%s', (host) => expect([isInnerAddress(host), isOwnHost(host)]).toEqual([true, true]));

  it.each(
    '203.0.113.7 8.8.8.8 172.15.0.1 172.32.0.1 192.169.1.1 11.0.0.1 169.253.1.1 10.partner.example 127.example.com internal.example.com local.example lan.example.org [2001:db8::1] 2606:4700::1111 [::ffff:203.0.113.7] [::ffff:cb00:7107] fdating.example 100.63.255.255 100.128.0.1 100.6.4.1 100.64.partner.example'.split(
      ' ',
    ),
  )('%s is none', (host) =>
    expect([isInnerAddress(host), isOwnHost(host)]).toEqual([false, false]),
  );

  it('one word is a host of the own network, and as the name of a recipient it is only a name', () => {
    expect([isOwnHost('crm'), isInnerAddress('crm')]).toEqual([true, false]);
  });
});

/** The host of a template whose values are these, or of one that stands between its written pieces. */
const inTemplate = (written: string[], value?: string): string | undefined => {
  const { host, address } = addressPieces(
    written.flatMap((t, i) => (i === 0 ? [t] : [undefined, t])),
    false,
  );
  return host ?? hostOf((address ?? []).map((p) => (typeof p === 'number' ? value : p)))?.host;
};

describe('the host as a value in an address', () => {
  it.each<[string[], string | undefined]>([
    [['https://', '/v1'], 'api'],
    [['https://', ''], 'api'],
    [['http://u:p@', ':8080/x'], 'api'],
    [['https://', '.partner.example/', '/x'], 'api.partner.example'],
    [['https://', '', '/x'], 'apiapi'],
    [['https://api.', '/x'], 'api.api'],
    [['', '/x'], undefined],
    [['https://'], undefined],
    [['https://', ':', '@partner.example/x'], 'partner.example'],
  ])('%j', (texts, host) => {
    expect(inTemplate(texts, 'api')).toBe(host);
    // a value that nobody knows leaves the host unknown, unless it is only a login
    expect(inTemplate(texts)).toBe(host === 'partner.example' ? host : undefined);
  });

  it('is read from the address of a WebSocket as well', () => {
    const host = (...pieces: (string | undefined)[]) => hostOf(pieces)?.host;
    expect(host('wss://czat.partner.example/kanal')).toBe('czat.partner.example');
    expect(host('ws://', 'czat.partner.example:8080')).toBe('czat.partner.example');
    expect(inTemplate(['wss://', '/kanal'], 'czat.partner.example')).toBe('czat.partner.example');
    // any other scheme is still no address of a request
    expect(host('ftp://pliki.partner.example/a')).toBeUndefined();
  });

  it('is the host and nothing that stands behind it', () => {
    const host = (...pieces: (string | undefined)[]) => hostOf(pieces)?.host;
    expect(host('https://', 'API.partner.example')).toBe('api.partner.example');
    expect(host('https://', 'api.partner.example:8080/tajne')).toBe('api.partner.example');
    expect(host('https://', 'api', '.partner.example')).toBe('api.partner.example');
    expect(host('https://', 'ma spacje')).toBeUndefined();
    expect(host('https://admin:', undefined, '@api.partner.example/x')).toBe('api.partner.example');
    const kept = addressPieces(['https://jan:haslo@', undefined, '/tajne?klucz=1'], true);
    expect(kept).toEqual({ address: ['https://', 1, '/'] });
  });

  it('that something can still make longer is no proven one', () => {
    expect(hostOf(['https://api.'])).toEqual({ host: '', open: 'api.' });
    expect(hostOf(['https://api'])).toEqual({ host: 'api', open: 'api' });
    for (const isSum of [false, true])
      for (const text of [
        'https://api.',
        'https://api',
        'http://localhost',
        'http://10.0.0.',
        'http://10.0.0.7',
      ])
        expect(hostOf([text, undefined], isSum)).toBeUndefined();
    // `BASE + path`: a public host counts, a part of it does not
    expect(hostOf(['https://api.partner.example', undefined], true)?.host).toBe(
      'api.partner.example',
    );
    expect(hostOf(['https://api.partner', undefined, '.example/x'], true)).toBeUndefined();
    expect(hostOf(['http://203.0.113', undefined], true)).toBeUndefined();
    expect(hostOf(['http://localhost:', undefined])?.host).toBe('localhost');
  });

  it.each([
    ['3405803783', '203.0.113.7'],
    ['0xCB007107', '203.0.113.7'],
    ['0313.0.0161.07', '203.0.113.7'],
    ['203.7', '203.0.0.7'],
    ['127.1', '127.0.0.1'],
    ['167772167', '10.0.0.7'],
    ['256.1.1.1', undefined],
    ['api.', undefined],
    ['CRM.local.', 'crm.local.'],
    ['[2001:DB8:0::7]', '[2001:db8::7]'],
    ['[::ffff:203.0.113.7]', '[::ffff:203.0.113.7]'],
    ['[::ffff:cb00:7107]', '[::ffff:203.0.113.7]'],
    ['crm_api', 'crm_api'],
  ])('%s is written as %s', (host, one) => expect(normalHost(host)).toBe(one));
});
