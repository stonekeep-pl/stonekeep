/* Dolna strona: wybory, klin, polecenia, formularz, ślady. Postępujące ulepszenie: HTML jest kompletny bez tego pliku.
   Skrypt ustawia wyłącznie atrybuty data-* (lista: dol/ATRYBUTY.md). Nie ma tu sieci, localStorage ani ciasteczek. */
import { utworzStan } from './stan.js';
import { klin } from './klin.js';
import { wybory } from './wybory.js';
import { polecenia } from './polecenia.js';
import { formularz } from './formularz.js';
import { slady } from './slady.js';
import { styk } from './styk.js';

const mq = matchMedia('(prefers-reduced-motion: reduce)');
const ograniczRuch = () => mq.matches;
const html = document.documentElement;
if (mq.matches) html.dataset.ruch = 'ogranicz';
mq.addEventListener('change', () => { if (mq.matches) html.dataset.ruch = 'ogranicz'; else delete html.dataset.ruch; });

const stan = utworzStan({ cel: document });
const { komunikat } = polecenia(stan);
const k = klin(stan, { ograniczRuch });
const rysujSlady = slady(stan);
let wybor;
const odswiez = () => { rysujSlady(); };
wybor = wybory(stan, { komunikat, przyZmianie: (s) => { k.dostosuj(s.pole); odswiez(); } });
formularz(stan, { komunikat, przyZmianie: odswiez });
stan.subskrybuj((zmiana) => { wybor.rysuj(); wybor.oglos(zmiana); });
wybor.rysuj();
html.dataset.dol = 'gotowe';
styk({ ograniczRuch });
window.StonekeepStan = stan; // do testów i do sceny: pobierz(), subskrybuj(), nasluchuj()
