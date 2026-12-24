/** Which addresses are inside of the own network, and where the host of an address is a value. */
import { describe, expect, it } from 'vitest';
import {
  hostFrom,
  hostPiece,
  isInnerAddress,
  isOwnHost,
  pieceOfTemplate,
} from '../src/flows/paths/address.js';

describe('an inner address', () => {
  it.each(
    '10.0.0.7 172.16.0.1 172.31.255.1 192.168.1.5 127.0.0.1 127.9.9.9 169.254.169.254 0.0.0.0 localhost app.localhost crm.local crm.internal host.docker.internal nas.lan router.home.arpa intranet.corp crm.local. [::1] ::1 [fd12:3456::1] [fc00::1] [fe80::1] [::ffff:10.0.0.7] [::ffff:a00:7]'.split(
      ' ',
    ),
  )('%s', (host) => expect([isInnerAddress(host), isOwnHost(host)]).toEqual([true, true]));

  it.each(
    '203.0.113.7 8.8.8.8 172.15.0.1 172.32.0.1 192.169.1.1 11.0.0.1 169.253.1.1 10.partner.example 127.example.com internal.example.com local.example lan.example.org [2001:db8::1] 2606:4700::1111 [::ffff:203.0.113.7] [::ffff:cb00:7107] fdating.example'.split(
      ' ',
    ),
  )('%s is none', (host) =>
    expect([isInnerAddress(host), isOwnHost(host)]).toEqual([false, false]),
  );

  it('one word is a host of the own network, and as the name of a recipient it is only a name', () => {
    expect([isOwnHost('crm'), isInnerAddress('crm')]).toEqual([true, false]);
  });
});

describe('the host as a value in an address', () => {
  it.each<[string[], { at: number; rest: string } | undefined]>([
    [['https://', '/v1'], { at: 0, rest: '' }],
    [['https://', ''], { at: 0, rest: '' }],
    [['http://u:p@', ':8080/x'], { at: 0, rest: '' }],
    [['https://', '.partner.example/', '/x'], { at: 0, rest: '.partner.example' }],
    [['https://', '', '/x'], undefined],
    [['https://', '.partner', '/x'], undefined],
    [['https://api.', '/x'], undefined],
    [['', '/x'], undefined],
    [['https://'], undefined],
  ])('%j', (texts, found) => expect(pieceOfTemplate(texts)).toEqual(found));

  it('in a sum the value has its own place', () => {
    expect(hostPiece(['https://', undefined, '/v1'])).toEqual({ at: 1, rest: '' });
    expect(hostPiece(['https://', undefined, undefined])).toBeUndefined();
  });

  it('is the host and nothing that stands behind it', () => {
    expect(hostFrom('API.partner.example', '')).toBe('api.partner.example');
    expect(hostFrom('api.partner.example:8080/tajne', '')).toBe('api.partner.example');
    expect(hostFrom('api', '.partner.example')).toBe('api.partner.example');
    expect(hostFrom('ma spacje', '')).toBeUndefined();
  });
});
