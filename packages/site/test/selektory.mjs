// The ONE place where the tests learn what the page looks like. Everything here is the agreed contract of V2
// (siteV2.md + MONOLITH-V2.md); no scenario or check may hard-code a selector, an act id or a label.
// If the HTML owner or the motion engineer changes the contract, only this file changes.
//
// Contract (written down so that it can be argued with):
//  - exactly one `section.rozdzial-sceny`: the compact interactive chapter. Inside it exactly one sticky stage
//    (`[data-scena-kadr]`, computed position: sticky) that holds the canvas and the still picture.
//  - state is readable from data attributes of the SECTION and nothing else is needed to judge progress:
//      data-postep   progress of the chapter, 0..1 as a decimal string ("0.2734")
//      data-akt      id of the active act (see AKTY)
//      data-galaz    "dostep" | "usuniecie" (the chosen branch; default "dostep")
//      data-render   "still" (picture, no scene) | "canvas" (live WebGL) | "druk" (series of imprints)
//      data-ruch     "1" while the scene is animating, "0" at rest (the loop must be stopped when "0")
//  - the visible skip control is a button whose accessible name is „Pomiń animację”
//  - the branch controls are two buttons „Dostęp” / „Usunięcie” with aria-pressed
//  - the report that takes over from the last canvas frame is `[data-raport]`, lines are `[data-wiersz]`
// Nothing here knows today's V1 markup except where `V1` is spelled out (used by the baseline recorder).

export const SEL = {
  rozdzial: 'section.rozdzial-sceny',
  kadr: 'section.rozdzial-sceny [data-scena-kadr]',
  canvas: 'section.rozdzial-sceny canvas',
  still: 'section.rozdzial-sceny img[data-still]',
  raport: '[data-raport]',
  wiersz: '[data-raport] [data-wiersz]',
  napis: '[data-anamorfoza-tekst]', // stable HTML plane that carries „Brak w mapie”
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
