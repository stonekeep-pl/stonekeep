/** Every way out that a language brings along, with a field of a person in it: one example for each line. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan } from '@stonekeep/core';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-exits-'));
  writeFileSync(join(root, '1.sql'), 'CREATE TABLE users (id int, email text, telefon text);\n');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** `field -> recipient`, as `pr` sees a changed file. */
async function ways(file: string, text: string): Promise<string[]> {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  try {
    const config = resolveConfig(root, {});
    const r = await analysePaths({
      root,
      config: { models: { User: 'users' } },
      map: { version: 1, fields: scan(config).fields },
      ruleSet: config.ruleSet,
      askIn: [file],
    });
    return [...new Set(r.findings.map((f) => `${f.source.field} -> ${f.sink.recipient.name}`))];
  } finally {
    rmSync(path);
  }
}
const USER = 'interface User { email: string; telefon: string }\n';
const HOST = 'https://licznik.example.net';

describe('a browser', () => {
  it.each([
    [
      'WebSocket',
      'const s = new WebSocket("wss://ws.example.net/a"); s.send(JSON.stringify({ t: u.telefon }));',
      'telefon',
    ],
    [
      'XMLHttpRequest',
      "const x = new XMLHttpRequest(); x.open('POST', process.env.SMS_URL!); x.send(u.telefon);",
      'telefon',
    ],
    ['EventSource', 'new EventSource(`${process.env.SMS_URL}?t=${u.telefon}`);', 'telefon'],
    ['WebTransport', 'new WebTransport(`${process.env.SMS_URL}?t=${u.telefon}`);', 'telefon'],
    ['postMessage', "window.parent.postMessage({ email: u.email }, '*');", 'email'],
    [
      'postMessage of a frame',
      "ramka.contentWindow.postMessage({ email: u.email }, '*');",
      'email',
    ],
    ['open', 'window.open(`${process.env.SMS_URL}?t=${u.telefon}`);', 'telefon'],
    [
      'location.assign',
      'window.location.assign(`${process.env.SMS_URL}?t=${u.telefon}`);',
      'telefon',
    ],
    ['location.replace', 'location.replace(`${process.env.SMS_URL}?t=${u.telefon}`);', 'telefon'],
    ['location.href', 'window.location.href = `${process.env.SMS_URL}?t=${u.telefon}`;', 'telefon'],
    ['navigator.share', 'navigator.share({ text: u.telefon });', 'telefon'],
    [
      'navigator.sendBeacon',
      'window.navigator.sendBeacon(process.env.SMS_URL!, u.telefon);',
      'telefon',
    ],
    ['window.fetch', 'window.fetch(process.env.SMS_URL!, { body: u.telefon });', 'telefon'],
    ['dataLayer.push', 'window.dataLayer.push({ email: u.email });', 'email'],
    ['_paq.push', "_paq.push(['setUserId', u.email]);", 'email'],
    ['fbq', "fbq('track', 'Lead', { em: u.email });", 'email'],
    ['$.post', '$.post(process.env.SMS_URL, { t: u.telefon });', 'telefon'],
    ['$.get', '$.get(process.env.SMS_URL, { t: u.telefon });', 'telefon'],
    ['$.getJSON', '$.getJSON(process.env.SMS_URL, { t: u.telefon });', 'telefon'],
    ['$.ajax', 'jQuery.ajax({ url: process.env.SMS_URL, data: { t: u.telefon } });', 'telefon'],
    ['axios without an import', 'axios.post(process.env.SMS_URL, { t: u.telefon });', 'telefon'],
    [
      'src of an image',
      'const i = new Image(); i.src = `${process.env.SMS_URL}?e=${u.email}`;',
      'email',
    ],
    ['setAttribute', "el.setAttribute('src', `${process.env.SMS_URL}?e=${u.email}`);", 'email'],
    ['Audio', 'new Audio(`${process.env.SMS_URL}?e=${u.email}`);', 'email'],
    ['Worker', 'new Worker(`${process.env.SMS_URL}?e=${u.email}`);', 'email'],
    ['attr of jQuery', "$('#a').attr('src', `${process.env.SMS_URL}?e=${u.email}`);", 'email'],
    ['innerHTML', 'el.innerHTML = `<img src="${process.env.SMS_URL}?e=${u.email}">`;', 'email'],
    [
      'innerHTML from pieces',
      `el.innerHTML = '<img src="' + process.env.SMS_URL + '?e=' + u.email + '">';`,
      'email',
    ],
    [
      'innerHTML with an address made before',
      'const adres = `${process.env.SMS_URL}?e=${u.email}`; el.innerHTML = `<img src="${adres}">`;',
      'email',
    ],
    [
      'style.backgroundImage',
      'el.style.backgroundImage = `url(${process.env.SMS_URL}?e=${u.email})`;',
      'email',
    ],
    [
      'style.cssText',
      `el.style.cssText = "background:url('" + process.env.SMS_URL + '/' + u.email + "')";`,
      'email',
    ],
    [
      'style.setProperty',
      "el.style.setProperty('background', `url(${process.env.SMS_URL}?e=${u.email})`);",
      'email',
    ],
    [
      'insertAdjacentHTML, the address in a constant',
      "const SMS_URL = process.env.SMS_URL; el.insertAdjacentHTML('beforeend', `<a href='${SMS_URL}/p/${u.email}'>x</a>`);",
      'email',
    ],
    [
      'an address made as an object',
      "const a = new URL(process.env.SMS_URL!); a.searchParams.set('e', u.email); el.src = a.toString();",
      'email',
    ],
    [
      'an address made as an object, read by href',
      "const a = new URL(process.env.SMS_URL!); a.searchParams.set('e', u.email); window.location.href = a.href;",
      'email',
    ],
    [
      'an address made as an object, with the host in the code',
      `const a = new URL('${HOST}/p'); a.searchParams.append('e', u.email); window.location.href = a.href;`,
      'email',
    ],
    [
      'a header of Node',
      'el.writeHead(302, { Location: `${process.env.SMS_URL}?e=${u.email}` });',
      'email',
    ],
    ['setHeader', "el.setHeader('Location', `${process.env.SMS_URL}?e=${u.email}`);", 'email'],
    [
      'redirect of Next',
      "const { redirect } = require('next/navigation'); redirect(`${process.env.SMS_URL}?e=${u.email}`);",
      'email',
    ],
    ['redirect of Express', 'el.redirect(302, `${process.env.SMS_URL}?e=${u.email}`);', 'email'],
  ])('%s', async (_name, code, field) => {
    const found = await ways(
      'a.ts',
      `${USER}export function f(u: User, ramka: any, el: any) {\n  ${code}\n}\n`,
    );
    expect(found.map((x) => x.split(' -> ')[0])).toEqual([field]);
  });

  it('a socket that is handed over, by its type', async () => {
    const code = `${USER}export function f(ws: WebSocket, u: User) { ws.send(JSON.stringify({ t: u.telefon })); }\n`;
    expect(await ways('a.ts', code)).toEqual(['telefon -> WebSocket.send']);
  });
});

describe('Node', () => {
  it.each([
    [
      'http.request',
      "import http from 'node:http';",
      'const r = http.request(process.env.SMS_URL!); r.write(u.telefon); r.end();',
    ],
    [
      'https.get',
      "import * as https from 'https';",
      'https.get(`${process.env.SMS_URL}?t=${u.telefon}`);',
    ],
    [
      'http2',
      "import http2 from 'node:http2';",
      'const r = http2.connect(process.env.SMS_URL!).request({}); r.end(u.telefon);',
    ],
    ['net', "import net from 'node:net';", "net.connect(25, 'a.example.net').write(u.telefon);"],
    [
      'tls',
      "import { connect } from 'node:tls';",
      "connect(25, 'a.example.net').write(u.telefon);",
    ],
    [
      'dgram',
      "import dgram from 'node:dgram';",
      "dgram.createSocket('udp4').send(u.telefon, 1, 'a.example.net');",
    ],
    [
      'child_process',
      "import { execFile } from 'node:child_process';",
      "execFile('curl', ['-d', u.telefon, process.env.SMS_URL!]);",
    ],
    ['dns', "import dns from 'node:dns';", 'dns.lookup(`${u.telefon}.example.net`, () => {});'],
  ])('%s', async (_name, head, code) => {
    const found = await ways(
      'a.ts',
      `${head}\n${USER}export function f(u: User) {\n  ${code}\n}\n`,
    );
    expect(found.map((x) => x.split(' -> ')[0])).toEqual(['telefon']);
  });
});

describe('PHP', () => {
  const T = "$_POST['telefon']";
  it.each([
    ...'file_get_contents fopen file readfile copy get_headers get_meta_tags getimagesize simplexml_load_file imagecreatefromjpeg imagecreatefrompng imagecreatefromwebp imagecreatefromgif imagecreatefrombmp imagecreatefromavif md5_file sha1_file parse_ini_file exif_read_data highlight_file show_source download_url media_sideload_image wp_redirect redirect redirect_to'
      .split(' ')
      .map((f) => [f, `${f}(SMS_URL . '?tel=' . urlencode(${T}));`]),
    [
      'an address in the code',
      `file_get_contents('https://sms.example.net/send?tel=' . urlencode(${T}));`,
    ],
    [
      'a stream context',
      `$c = stream_context_create(['http' => ['method' => 'POST', 'content' => ${T}]]);\nfile_get_contents('https://sms.example.net/send', false, $c);`,
    ],
    ['hash_file', `hash_file('sha256', SMS_URL . '?tel=' . ${T});`],
    ['SplFileObject', `$f = new SplFileObject(SMS_URL . '?tel=' . ${T});`],
    ['Imagick', `$f = new Imagick(SMS_URL . '?tel=' . ${T});`],
    ['DOMDocument', `$d = new DOMDocument();\n$d->load(SMS_URL . '?tel=' . ${T});`],
    ['XMLReader', `$d = new XMLReader();\n$d->open(SMS_URL . '?tel=' . ${T});`],
    ['header', `header('Location: ' . SMS_URL . '?tel=' . ${T});`],
    ['header, getenv', `header('Location: ' . getenv('SMS_URL') . '?tel=' . ${T});`],
    ['header, in one text', `$a = SMS_URL;\nheader("Location: {$a}?tel={${T}}");`],
    ['header, made before', `$a = SMS_URL . '?tel=' . ${T};\nheader('Location: ' . $a);`],
    ['header, sprintf', `header(sprintf('Location: %s?tel=%s', SMS_URL, ${T}));`],
    ['header, sprintf, numbers', `header(sprintf('Location: %2$s?tel=%1$s', ${T}, SMS_URL));`],
    ['a text of sprintf', `$a = sprintf('<img src="${HOST}/p?tel=%s">', ${T});`],
    ['an address of sprintf', `$f = new SplFileObject(sprintf('%s?tel=%s', SMS_URL, ${T}));`],
    ['header, config', `header('Location: ' . config('sms.url') . '?tel=' . ${T});`],
    [
      'header, a field of a class',
      `class A { private $url; function b() { header('Location: ' . $this->url . '?tel=' . ${T}); } }`,
    ],
    [
      'header, a constant of a class',
      `class A { const ADRES = 'x'; function b() { header('Location: ' . self::ADRES . '?tel=' . ${T}); } }`,
    ],
    ['header Refresh', `header('Refresh: 0; url=' . SMS_URL . '?tel=' . ${T});`],
    ['RedirectResponse', `return new RedirectResponse(SMS_URL . '?tel=' . ${T});`],
    ['curl_init', `$c = curl_init(SMS_URL . '?tel=' . ${T});\ncurl_exec($c);`],
    ['redirect of Laravel', `return redirect()->away(SMS_URL . '?tel=' . ${T});`],
    ['fsockopen', `$s = fsockopen('a.example.net', 80);\nfwrite($s, ${T});`],
    ['pfsockopen', `$s = pfsockopen('a.example.net', 80);\nfputs($s, ${T});`],
    [
      'stream_socket_client',
      `$s = stream_socket_client('tcp://a.example.net:80');\nfwrite($s, ${T});`,
    ],
    ['popen', `popen('curl -d ' . ${T}, 'r');`],
    ...'stream_socket_sendto socket_write socket_send socket_sendto ftp_put ftp_fput ftp_nb_put'
      .split(' ')
      .map((f) => [f, `${f}($s, ${T});`]),
    ...'exec shell_exec system passthru proc_open gethostbyname dns_get_record'
      .split(' ')
      .map((f) => [f, `${f}('x ' . ${T});`]),
    ...'mail wp_mail mb_send_mail imap_mail'
      .split(' ')
      .map((f) => [f, `${f}('a@example.net', 'Nowy', ${T});`]),
    ['SoapClient', `$k = new SoapClient(SMS_URL);\n$k->Wyslij(['tel' => ${T}]);`],
    [
      'Guzzle',
      `$k = new \\GuzzleHttp\\Client(['base_uri' => SMS_URL]);\n$k->post('/x', ['json' => ['t' => ${T}]]);`,
    ],
    [
      'Symfony',
      `use Symfony\\Component\\HttpClient\\HttpClient;\n$k = HttpClient::create();\n$k->request('POST', SMS_URL, ['body' => ${T}]);`,
    ],
    [
      'mail of Laravel',
      `use Illuminate\\Support\\Facades\\Mail;\nMail::raw('Telefon: ' . ${T}, function ($m) {});`,
    ],
  ])('%s', async (_name, code) => {
    const found = await ways('a.php', `<?php\n${code}\n`);
    expect([...new Set(found.map((x) => x.split(' -> ')[0]))]).toEqual(['telefon']);
  });

  it('a file with a name of the program is read and not sent', async () => {
    expect(
      await ways('a.php', "<?php\n$t = file_get_contents(KATALOG . '/' . $_POST['telefon']);\n"),
    ).toEqual([]);
  });
});

describe('markup that sends', () => {
  it.each([
    [
      'a form of Blade',
      'a.blade.php',
      `<form method="post" action="${HOST}/zapisz">\n<input type="hidden" name="email" value="{{ $user->email }}">\n</form>\n`,
    ],
    [
      'a button of a form',
      'a.blade.php',
      `<form method="post"><input name="e" value="{{ $user->email }}"><button formaction="${HOST}/x">ok</button></form>\n`,
    ],
    [
      'a textarea',
      'a.php',
      `<form action="${HOST}/x"><textarea name="e"><?= $user->email ?></textarea></form>\n`,
    ],
    [
      'meta refresh',
      'a.php',
      `<meta http-equiv="refresh" content="0;url=${HOST}/?e=<?= $user->email ?>">\n`,
    ],
    [
      'an image, the address in a constant',
      'a.php',
      `<img src="<?= LICZNIK_URL ?>/p.gif?e=<?= $user->email ?>">\n`,
    ],
    [
      'an image of Blade, the address in a constant',
      'a.blade.php',
      `<img src="{{ LICZNIK_URL }}/p.gif?e={{ $user->email }}">\n`,
    ],
    [
      'a form of React',
      'a.tsx',
      `${USER}export const A = ({ u }: { u: User }) => <form action="${HOST}/x"><input name="e" defaultValue={u.email} /></form>;\n`,
    ],
    [
      'an image of React, address in a constant',
      'a.tsx',
      `${USER}const LICZNIK_URL = process.env.LICZNIK_URL;\nexport const A = ({ u }: { u: User }) => <img src={\`\${LICZNIK_URL}?e=\${u.email}\`} />;\n`,
    ],
    [
      'a form in a text',
      'a.ts',
      `${USER}export const a = (u: User) => '<form action="${HOST}/x"><input value="' + u.email + '"></form>';\n`,
    ],
    [
      'Vue, :src',
      'a.vue',
      `<template>\n  <img :src="'${HOST}/p?e=' + user.email">\n</template>\n<script setup lang="ts">\nconst a = 1;\n</script>\n`,
    ],
    [
      'Vue, v-bind:href in a template string',
      'a.vue',
      `<template>\n  <a v-bind:href="\`${HOST}/p?e=\${user.email}\`">x</a>\n</template>\n`,
    ],
    [
      'Vue, a form',
      'a.vue',
      `<template>\n  <form action="${HOST}/p"><input name="e" :value="user.email"></form>\n</template>\n<script>\nexport default {};\n</script>\n`,
    ],
  ])('%s', async (_name, file, text) => {
    const found = await ways(file, text);
    expect(found.map((x) => x.split(' -> ')[0])).toEqual(['email']);
  });

  it.each([
    [
      'a form of the own shop',
      'a.blade.php',
      '<form method="post" action="/konto"><input name="e" value="{{ $user->email }}"></form>\n',
    ],
    [
      'a link to the application itself, by the name of its address',
      'a.ts',
      `${USER}export const a = (u: User) => \`<a href="\${process.env.APP_URL}/konto?e=\${u.email}">x</a>\`;\n`,
    ],
    [
      'a text of an own page after its address',
      'a.ts',
      `${USER}export const a = (u: User) => \`<a href="\${process.env.X_URL}">\${u.email}</a>\`;\n`,
    ],
    [
      'a path of the own server in a constant',
      'a.ts',
      `${USER}const KONTO = '/konto';\nexport const a = (u: User, el: any) => { el.innerHTML = \`<a href="\${KONTO}?e=\${u.email}">x</a>\`; el.redirect(\`\${KONTO}?e=\${u.email}\`); };\n`,
    ],
    [
      'a redirect inside of the own shop',
      'a.php',
      "<?php\nheader('Location: /ok?e=' . $_POST['email']);\nheader('Location: ' . home_url('/ok') . '?e=' . $_POST['email']);\nwp_redirect(home_url('/ok?e=' . $_POST['email']));\nheader('Location: ' . $_SERVER['PHP_SELF'] . '?e=' . $_POST['email']);\n",
    ],
    [
      'an address that is one name, and no street',
      'a.ts',
      'export const f = (adres: string) => fetch(adres);\n',
    ],
    [
      'a text beside the fields',
      'a.blade.php',
      `<form action="${HOST}/x"><p>{{ $user->email }}</p></form>\n`,
    ],
    [
      'a value after the form',
      'a.blade.php',
      `<form action="${HOST}/x"></form><input value="{{ $user->email }}">\n`,
    ],
    [
      'Vue, its own address',
      'a.vue',
      '<template>\n  <a :href="\'/konto/\' + user.email">x</a>\n</template>\n',
    ],
    [
      'Vue, a comment',
      'a.vue',
      `<template>\n  <!-- <img :src="'${HOST}/p?e=' + user.email"> -->\n</template>\n`,
    ],
  ])('%s is no way out', async (_name, file, text) => {
    expect(await ways(file, text)).toEqual([]);
  });

  it('one odd expression in a template does not take the script with it', async () => {
    const text = `<template>\n  <img :src="a ? b">\n</template>\n<script setup lang="ts">\n${USER}const f = (u: User) => console.log(u.email);\n</script>\n`;
    expect((await ways('a.vue', text)).map((x) => x.split(' -> ')[0])).toEqual(['email']);
  });
});

describe('what is on no list', () => {
  it('is asked about by its name', async () => {
    const code = `${USER}export const f = (u: User, brama: any) => { brama.przekaz(u.telefon); };\n`;
    expect(await ways('a.ts', code)).toEqual(['telefon -> przekaz']);
    expect(await ways('a.php', "<?php\nprzekaz_dalej($_POST['telefon']);\n")).toEqual([
      'telefon -> przekaz_dalej',
    ]);
  });

  it('but not when it only works inside of the program', async () => {
    const code = `${USER}export const f = (u: User, lista: any, setEmail: any) => { lista.push(u.telefon); setEmail(u.email); const ok = porownaj(u.email); return ok; };\n`;
    expect(await ways('a.ts', code)).toEqual([]);
  });

  it('the own server is no recipient, unless the client has another address', async () => {
    const send = `axios.post('/api/kontakt', { t: u.telefon });`;
    const f = (x: string): string =>
      `import axios from 'axios';\n${USER}${x}\nexport const f = (u: User) => ${send}\n`;
    expect(await ways('a.ts', f(''))).toEqual([]);
    expect(await ways('a.ts', f('axios.defaults.baseURL = process.env.SMS_URL;'))).toHaveLength(1);
  });
});
