// The ONE place where the tests learn what the page looks like. If the HTML owner or the motion engineer changes
// the contract, only this file changes.
//
// Contract of the first block since 2026-12-24 (the owner chose the stone that breaks by itself):
//  - exactly one `section.blok1`, one window high, in the ordinary flow: nothing pins it and nothing reads the scroll.
//    Inside it one stage (`[data-scena-kadr]`) with two pictures, `img[data-still="otwarty"]` (the picture of the
//    page) and `img[data-still="caly"]` (the whole stone, shown only until the event), and, with WebGL, a canvas.
//  - the state of the one event is `data-pekniecie` on <html>, written by scripts only (see STANY); the section says
//    who draws it: data-render "still" | "canvas".
//  - the slab `.blok1 .plyta` carries `data-plyta-cala` while it is still whole.
//  - below it `section.blok2#jak` with the second sentence, then the report `#raport`.

export const SEL = {
  rozdzial: 'section.blok1',
  kadr: 'section.blok1 [data-scena-kadr]',
  canvas: 'section.blok1 canvas',
  still: 'section.blok1 img[data-still="otwarty"]',
  caly: 'section.blok1 img[data-still="caly"]',
  plyta: 'section.blok1 .plyta',
  drugie: 'section.blok2#jak',
  raport: '#raport',
  wiersz: '#raport [data-klin-rzad]',
  formularz: '#demoForm',
  wyslij: '#demoSubmit',
  komunikat: '#formMsg',
  gotowe: '#formDone',
  konfiguracja: '#site-config',
  imie: '#f-name',
  email: '#f-email',
  zgoda: '#f-consent',
  miod: '#f-hp',
  kopiuj: '[data-copy]',
  cta: '[data-cta]',
};

// The states of the event, in the order they follow (data-pekniecie on <html>), whoever draws it: the canvas or the two
// stills. No attribute at all: nothing plays (no script, reduced motion, a link to a section below).
export const STANY = ['czeka', 'rysa', 'peka', 'bylo'];
