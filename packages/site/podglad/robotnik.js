// The worker: everything that touches a foreign file happens here, so a file that takes too long or breaks
// the analysis can be stopped together with the worker.
import { analyse } from '../../core/src/browser.ts';
import { plan } from './nazwy.js';
import { odrzuconeNazwy, otworzRaport } from './raport.js';
import {
  doDecyzji,
  ileNiewiadomych,
  niesprawdzone,
  plikDoPrzekazania,
  powodPola,
  pytanie,
  tekstDlaProgramisty,
  tylkoProgram,
} from './wynik.js';
import { poPolsku } from './zdania.js';
import { napelnij } from './zamiast/fs.js';

const zadania = {
  plan: ({ pliki }) => plan(pliki),
  schemat: ({ pliki, odmowy, dzien }) => {
    let a;
    try {
      a = analyse(napelnij, pliki);
    } catch (blad) {
      // a broken stonekeep.config.json or data map stops the CLI too
      if (blad?.name === 'StonekeepError') return { ustawienia: true };
      throw blad;
    }
    // the program counts a file it read; a file the page only named was not read here
    a.filesScanned -= tylkoProgram(a).length;
    const podsumowanie = {
      ...a,
      warnings: a.warnings.map(poPolsku),
      decyzje: doDecyzji(a),
      powody: Object.fromEntries(a.fields.map((f) => [f.id, powodPola(a, f)])),
      pytania: a.toCheck.map((f) => ({ ...f, pytanie: pytanie(f) })),
      niewiadome: ileNiewiadomych(a),
      niesprawdzone: niesprawdzone(a, odmowy),
      tylkoProgram: tylkoProgram(a),
    };
    if (a.nothingRead) return podsumowanie;
    return {
      ...podsumowanie,
      plik: plikDoPrzekazania(a, odmowy, dzien),
      tekst: tekstDlaProgramisty(a, odmowy, dzien),
    };
  },
  nazwyRaportu: ({ pliki }) => odrzuconeNazwy(pliki),
  raport: ({ pliki, suma }) => otworzRaport(pliki, suma),
};

self.addEventListener('message', async ({ data }) => {
  try {
    self.postMessage({ ok: true, wynik: await zadania[data.typ](data) });
  } catch (blad) {
    self.postMessage({ ok: false, blad: String(blad?.message ?? blad).slice(0, 300) });
  }
});
