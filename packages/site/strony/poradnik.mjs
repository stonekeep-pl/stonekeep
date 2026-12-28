// A guide ("Poradnik"): an article or a form, written as text in strony/poradniki/<name>.md and set here in the arrangement of the site.
// Only the notation that the guides use is known: ##, paragraphs, lists, tables, ``` blocks, `code`, **bold**, *italic*, [links](...),
// and :::wzor ... ::: around a form that has a printed page of its own. Anything else stops the build, so nothing is set wrongly in silence.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { esc, glowa, naglowek, okruchy, stopka, styl } from './wspolne.mjs';

const folder = new URL('./poradniki/', import.meta.url);
const POLA = ['tytul', 'h1', 'opis', 'okruch', 'opublikowano', 'zmieniono'];

function czytaj(f) {
  const tekst = readFileSync(new URL(f, folder), 'utf8').replace(/\r\n/g, '\n');
  const [, glowka, tresc] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(tekst) ?? [];
  if (!glowka) throw new Error(`${f}: no head between two lines ---`);
  const pola = Object.fromEntries(
    glowka.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]),
  );
  for (const k of POLA) if (!pola[k]) throw new Error(`${f}: "${k}" is missing`);
  return { ...pola, tresc };
}
/** { 'name.html': fields of the head and the text } of every guide. */
export const PORADNIKI = Object.fromEntries(
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter((f) => f.endsWith('.md'))
    .map((f) => [f.replace(/\.md$/, '.html'), czytaj(f)]),
);

/** Marks inside a line. Code first: nothing inside it is a mark. */
function wLinii(s) {
  const kody = [];
  const t = esc(s.replace(/`([^`]+)`/g, (_, k) => `@@${kody.push(k) - 1}@@`))
    .replace(
      /\[([^\]]+)\]\(([^)\s]+)\)/g,
      (_, slowa, adres) =>
        `<a href="${adres}"${/^https?:/.test(adres) ? ' rel="noopener"' : ''}>${slowa}</a>`,
    )
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*]+)\*/g, '<i>$1</i>');
  if (/\*|\]\(|`/.test(t)) throw new Error(`guide: a mark without its end in: ${s.slice(0, 80)}`);
  // an empty box of a form stays whole
  return t.replace(/\[ \]/g, '[&nbsp;]').replace(/@@(\d+)@@/g, (_, n) => `<code>${esc(kody[n])}</code>`);
}
const id = (s) =>
  s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .split(/[\s-]+/)
    .slice(0, 6)
    .join('-');
const komorki = (l) =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((k) => k.trim());

function tabela(linie) {
  const [g, kreski, ...w] = linie.map(komorki);
  if (!kreski.every((k) => /^:?-+:?$/.test(k)) || w.some((k) => k.length !== g.length))
    throw new Error(`guide: a table of another shape: ${linie[0]}`);
  const wiersz = (k) =>
    `<tr>${k.map((x, i) => (i === 0 ? `<th scope="row">${wLinii(x)}</th>` : `<td>${wLinii(x)}</td>`)).join('')}</tr>`;
  return `<table class="t"><thead><tr>${g.map((k) => `<th scope="col">${wLinii(k)}</th>`).join('')}</tr></thead><tbody>${w.map(wiersz).join('')}</tbody></table>`;
}

const NAZWA_KODU = { text: 'Wynik', sql: 'SQL', bash: 'Polecenia' };
/** The text as HTML, and its headings for the list beside it. */
export function naHtml(tekst) {
  const l = tekst.split('\n');
  const spis = [];
  const out = [];
  let i = 0;
  let zrodla = false;
  const zbierz = (warunek) => {
    const a = [];
    while (i < l.length && warunek(l[i])) a.push(l[i++]);
    return a;
  };
  while (i < l.length) {
    const w = l[i];
    if (!w.trim()) i++;
    else if (w.startsWith('```')) {
      const nazwa = NAZWA_KODU[w.slice(3)];
      if (!nazwa) throw new Error(`guide: unknown kind of code: ${w}`);
      i++;
      const kod = zbierz((x) => x !== '```');
      i++;
      out.push(
        `<pre class="zapisek${nazwa === 'Wynik' ? ' wynik' : ''}" tabindex="0" role="group" aria-label="${nazwa}"><code>${esc(kod.join('\n'))}</code></pre>`,
      );
    } else if (w.startsWith('## ')) {
      const n = w.slice(3);
      spis.push([id(n), n]);
      out.push(`<h2 id="${id(n)}">${wLinii(n)}</h2>`);
      i++;
    } else if (w === ':::wzor' || w === ':::') {
      out.push(w === ':::' ? '</div>' : '<div class="wzor">');
      i++;
    } else if (w === '---') {
      if (zrodla) throw new Error('guide: only one line --- before the sources');
      zrodla = true;
      out.push('<div class="zrodla">');
      i++;
    } else if (w.startsWith('- '))
      out.push(`<ul>${zbierz((x) => x.startsWith('- ')).map((x) => `<li>${wLinii(x.slice(2))}</li>`).join('')}</ul>`);
    else if (w.startsWith('|')) out.push(tabela(zbierz((x) => x.startsWith('|'))));
    else if (/^(#|>|\d+\. |\s|<)/.test(w))
      throw new Error(`guide: unknown notation: ${w.slice(0, 80)}`);
    else
      out.push(
        `<p>${wLinii(zbierz((x) => x.trim() && !/^(```|## |:::|- |\||---$)/.test(x)).join(' '))}</p>`,
      );
  }
  if (zrodla) out.push('</div>');
  return { html: out.join('\n'), spis };
}

export function poradnik(strona) {
  const p = PORADNIKI[strona];
  const { html, spis } = naHtml(p.tresc);
  const dane = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: p.h1,
    description: p.opis,
    inLanguage: 'pl',
    datePublished: p.opublikowano,
    dateModified: p.zmieniono,
    author: { '@type': 'Person', name: '{{raw:founder.name}}' },
    mainEntityOfPage: `{{raw:siteUrl}}/${strona}`,
  }).replace(/</g, '\\u003c');
  return `${glowa({ tytul: p.tytul, opis: p.opis, sciezka: strona })}<script type="application/ld+json">${dane}</script>
    ${styl('poradnik')}
</head>
<body>
${naglowek()}
<main id="tresc" class="czesc otwarcie">
  <div class="zdanie boczna">
    ${okruchy(p.okruch)}
    <h1>${esc(p.h1)}</h1>
    <nav class="tresci" aria-label="Spis treści"><ol>${spis.map(([a, n]) => `<li><a href="#${a}">${esc(n)}</a></li>`).join('')}</ol></nav>
  </div>
  <article class="tekst">
${html}
  </article>
</main>
${stopka()}
</body>
</html>
`;
}
