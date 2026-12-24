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
// What follows STANY down to PROG (ATR, AKTY, NAZWY, STOI, MIEJSCA) is the contract of the scrolled chapter that the
// block replaced. Only the browser lab scenariusze.mjs still reads it, and that file has to be rewritten for the
// block before it can run again (it imports the deleted partytura.js).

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

// The states of the event, in the order they follow (data-pekniecie on <html>). 'bez-sceny': no canvas, the cut runs
// over the still. No attribute at all: nothing plays (no script, reduced motion, a link to a section below).
export const STANY = ['czeka', 'rysa', 'peka', 'bylo', 'bez-sceny'];

// Accessible names used with getByRole.
export const NAZWY = {
  pomin: 'Pomiń animację',
  dostep: 'Dostęp',
  usuniecie: 'Usunięcie',
};

// Attribute names on the section.
export const ATR = {
  postep: 'data-postep',
  akt: 'data-akt',
  galaz: 'data-galaz',
  render: 'data-render',
  ruch: 'data-ruch',
};

// Acts of the score, as [id, from, to] in progress units 0..1 (MONOLITH-V2.md section 4).
// Stretches of progress where the camera of the score stands (partytura.js PLATEAU: the joined word).
// The flicker check judges them on their own: there the picture must hold still, whatever the light does.
// On the phone the picture also gives way to the words of the act (PASY of partytura.js), so it stands in shorter stretches.
export const STOI = {
  szeroki: [[0.352, 0.543]],
  wysoki: [
    [0.352, 0.403],
    [0.425, 0.543],
  ],
};

export const AKTY = [
  ['przed', 0, 0.1],
  ['swiatlo', 0.1, 0.235],
  ['skala', 0.235, 0.418],
  ['anamorfoza', 0.418, 0.58],
  ['druga-strona', 0.58, 0.689],
  ['wybor', 0.689, 0.805],
  ['cien', 0.805, 1],
];
export const aktPrzy = (p) => (AKTY.find(([, a, b]) => p >= a && p < b) ?? AKTY.at(-1))[0];

// Places of the chapter the scenarios go to: where the branch is chosen, and one place in each act where its words stand whole (OKNA of partytura.js).
export const MIEJSCA = {
  wybor: 0.745,
  slowa: [0, 0.19, 0.385, 0.51, 0.65, 0.745, 0.95, 1],
};

// Viewports of section 8.1 plus the two extra ones of the QA brief.
export const OKNA = [
  { name: '360x800', w: 360, h: 800, mobile: true, dpr: 2 },
  { name: '390x844', w: 390, h: 844, mobile: true, dpr: 2 },
  { name: '768x1024', w: 768, h: 1024, mobile: true, dpr: 2 },
  { name: '1366x768', w: 1366, h: 768 },
  { name: '1440x900', w: 1440, h: 900 },
  { name: '1920x1080', w: 1920, h: 1080 },
  { name: '3800x1800', w: 3800, h: 1800 },
  { name: '1900x950', w: 1900, h: 950 },
];

// Thresholds. They are the tests' own, not the page's: changing one needs a written reason.
export const PROG = {
  handoverStill: 0.03, // mean abs luminance difference (0..1) between still and first canvas frame at progress 0
  handoverStillShare: 0.02, // share of cells (160 px wide) that differ by more than 0.15: a moved object shows here
  handoverReport: 0.03, // the same two numbers for the last canvas frame against the first DOM frame of the report
  handoverReportShare: 0.01,
  flickerShare: 0.002, // share of pixels allowed to show an A-B-A flicker between neighbouring frames
  stepAkt: 0.004, // progress step used while walking through the scene for flicker/continuity
};

// What the baseline recorder treats as "the chapter" when the page has no section.rozdzial-sceny (V1 only).
export const V1 = { od: '#top', do: '#raport' };

// Texts of the form that are part of the contract of the working V1 form (they are in inwentarz.json as well).
export const KOMUNIKATY = {
  imie: 'Podaj imię i nazwisko.',
  email: 'Podaj poprawny adres e-mail.',
  zgoda: 'Zaznacz zgodę na kontakt, abyśmy mogli się odezwać.',
  blad: 'Nie udało się wysłać.',
  ok: 'Dziękujemy. Zgłoszenie dotarło.',
};
