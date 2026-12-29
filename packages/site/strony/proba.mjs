// The page for programmers: the whole trial on an invented shop. Its sections stood on the home page until 28.12.2026 and are written in
// strony/proba.html.
import { readFileSync } from 'node:fs';
import { glowa, naglowek, okruchy, stopka } from './wspolne.mjs';

export const PROBA = 'proba-krok-po-kroku.html';
export const proba = () => `${glowa({
  tytul: 'Test usunięcia danych krok po kroku, na wymyślonym sklepie · Stonekeep',
  opis: 'Dla programisty: baza przed i po usunięciu danych jednej osoby, 13 różnic, cztery polecenia do powtórzenia porównania i protokół z dwunastoma odpowiedziami.',
  sciezka: PROBA,
})}    <link rel="stylesheet" href="wspolne.css" />
    <link rel="stylesheet" href="baza.css" />
    <link rel="stylesheet" href="proba.css" />
</head>
<body>
${naglowek()}
<main id="tresc">
${readFileSync(new URL('./proba.html', import.meta.url), 'utf8').replace('<!--okruchy-->', okruchy('Test krok po kroku'))}</main>
${stopka()}
</body>
</html>
`;
