/**
 * Which facts of the tool answer which question. A wrong proposal is worse than none: whoever sends it to a
 * client answers a question about the second factor of a login with a list of purposes.
 *
 * So a shared word is no reason. Each kind of fact says here what has to be asked: about which thing (data of
 * people, a log, a recipient) and what about it (which, how long, what for). What the tool has no fact about
 * (login, encryption, copies, weaknesses, countries, contracts) silences the part of the question that names it. A
 * question that fits nothing gets nothing. The name of the section is not read: "Miejsca i odbiorcy" stands
 * above a question about the country of the server.
 */

/** What a fact is about. Files of `stonekeep dokumenty` are told apart by their name. */
export const FACT_ABOUT = {
  'mapa-danych': 'jakie dane osobowe są w systemie',
  kontrola: 'skąd wiadomo, że w kodzie przybyło danych',
  polityka: 'po co są dane i kto za nie odpowiada',
  odbiorcy: 'komu program przekazuje dane',
  dziennik: 'jakie dane trafiają do dziennika',
  retencja: 'jak długo przechowuje się dane',
  konfiguracja: 'jak usuwa się dane osoby',
  rejestr: 'rejestr czynności przetwarzania',
  'dokument:naruszenia': 'postępowanie przy naruszeniu',
  'dokument:wnioski': 'obsługa wniosków osób',
  'dokument:usuniecie': 'odpowiedź na wniosek o usunięcie',
  'dokument:upowaznienie': 'upoważnienia do przetwarzania',
  'dokument:powierzenie': 'umowa powierzenia',
  'dokument:okresy': 'jak długo przechowuje się dane',
} as const;
export type Fact = keyof typeof FACT_ABOUT;

const DOCUMENTS: Readonly<Record<string, Fact>> = {
  'procedura-naruszen.md': 'dokument:naruszenia',
  'rejestr-naruszen.md': 'dokument:naruszenia',
  'procedura-wnioskow.md': 'dokument:wnioski',
  'usuniecie-danych.md': 'dokument:usuniecie',
  'upowaznienie-do-przetwarzania.md': 'dokument:upowaznienie',
  'umowa-powierzenia-checklista.md': 'dokument:powierzenie',
  'okresy-przechowywania.md': 'dokument:okresy',
};

/** The fact that a piece of evidence states, or nothing for a file that a person has named. */
export function factOf(e: { kind: string; source: string }): Fact | undefined {
  if (e.kind === 'dokument') return DOCUMENTS[e.source.split('/').pop() ?? ''];
  return Object.hasOwn(FACT_ABOUT, e.kind) ? (e.kind as Fact) : undefined;
}

/** Lower case without Polish marks and brackets, so that one spelling of a rule is enough. */
const plain = (text: string): string =>
  text
    .toLocaleLowerCase('pl')
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[()]/g, ',')
    // the dot of a short word ends no sentence
    .replace(/\b(art|ust|pkt|lit|np|m\.in|tj|tzn|itp|itd|nr|ww)\./g, '$1 ')
    .replace(/[^\p{L}\p{N}?.!;,]+/gu, ' ');

/** Things the tool knows nothing about. In the part of a question that names one, it stays silent. */
const FOREIGN = [
  // login and rights
  /\bhasl\w*|\b[m2]fa\b|\w*skladnikow\w*|drug\w+ skladnik|dwuetap|uwierzyteln|\blogowani\w*|\blogow?ac|\bzalog|uprawnien|kont\w* (?:uprzyw|admin|sluzb|imienn)/,
  // encryption, networks, buildings
  /szyfr|\btls\b|\bssl\b|\bklucz\w*|\bvpn\b|firewall|zapor\w+|antywirus|\bsiec\w*|\bfizyczn\w*|budyn|pomieszcz|serwerown/,
  // copies and continuity
  /kopi\w* (?:zapas|bezpiecz|bazy|rezerw)|\w*backup\w*|odtworz|odtwarz|przywroc|przywrac|awari|ciaglosc/,
  // weaknesses and updates
  /podatnos|\bluk\w*|\blatk\w*|\blata(?:nie|c)\b|bibliotek|komponent|open source|penetrac|pentest|skanowani|zlosliw/,
  // people and their papers
  /szkol|poufnosc|zatrudni|rekrut|niekaraln|\bkrk\b|\bnda\b/,
  // the contract, money, certificates
  /wypowiedz|\bkar[ay]?\b umown|odszkod|polis|ubezpiecz|\bsla\b|dostepnosc\w* (?:uslug|system)|gwaranc|certyfik|\biso\b|\bsoc\b|depozyt|cennik/,
  // where the machines stand, and who tells whom in time
  /\bkraj\w*|\beog\b|\bue\b|hosting|kolokac|lokalizacj|centr\w+ danych|\bregion\w*|wyprzedz|sprzeciw|uprzedz/,
  // work of the programmers on other than live data
  /\btest(?:y|u|ow|ach|ami|owe|owych|owania|owaniu|uja)?\b|srodowisk\w*|\bpokaz(?:y|ow|ach)\b|kod\w* zrodl/,
];
const isForeign = (part: string): boolean => FOREIGN.some((re) => re.test(part));

const DATA =
  /\bdan(?:e|ych|ymi|ym)\b|\binformacj\w* (?:\w+ ){0,2}(?:o|osob\w*|klient\w*|pacjent\w*|pracown\w*)\b|\bpesel\w*|\brekord\w*|\bpol(?:e|a|u|ach|ami)?\b (?:\w+ ){0,2}dan|\badres\w* e mail|\be?maile?\b|\bnazwisk\w*|\btelefon(?:y|ow)\b|\bidentyfikator\w*|\btresc\w* (?:\w+ ){0,3}(?:uzytkown|klient|pacjent)\w*|\bco o (?:nim|niej|nich|mnie) (?:mamy|macie|wiecie)|dokumentacj\w* (?:pacjent|klient|medyczn|osob)\w*/;
const PERSON =
  /\bosob\w*|klient\w*|pacjent\w*|pracowni\w*|student\w*|uzytkowni\w*|mieszkanc\w*|kandydat\w*|petent\w*|kontrahent\w*|kursant\w*|czlonk\w*|nasz\w*|zainteresowan\w*/;
const LOG =
  /\blog(?:i|ow|ach|ami|u|ie|om)?\b|\bdziennik\w*|rejestr\w* (?:zdarzen|bled)|zapis\w* techniczn|plik\w* (?:diagnostyczn|zdarzen)\w*/;
// "Dostawca" alone is the firm that answers
const SENT =
  /przekaz|przesyl|udostepni|wysyl|wysla|powierza|\btrafia\w*|odbiorc|\bpodmiot\w*|podwykonawc|podprocesor|podpowierz|dostawc\w* (?:zewn|uslug|trzec)|zewnetrzn|stron\w* trzec|\bai\b|model\w* jezykow|ujawni|sztuczn\w* inteligen|analityczn|analityk|\bintegracj/;
const REMOVED = /znik(?:n|a)|usun|usuw|skasow|kasow|kasuj|wymaz|zapomni|zniszcz|niszcz|anonimiz/;
const HOW_LONG =
  /jak dlugo|po jakim czasie|przez jaki|po ilu|harmonogram\w* (?:\w+ ){0,2}(?:przech|usuw|kasow)|\bile (?:lat|czasu|miesiecy|dni)|\bkiedy\b|do kiedy|okres\w*|retencj|termin\w* (?:\w+ )?(?:usu|przech)/;
const KEPT = /przechow|trzyma|retencj|archiw|pozosta|zostaj/;
const BREACH = /narusze|incyden|wyciek/;
/** Somebody turns to the firm about their own data. */
const REQUEST = {
  test: (q: string): boolean =>
    /zada|zazad|wnios|poprosi|prosb|zapyta|\bpism\w* od|zwroci sie|zglosi sie|skorzysta|realiz\w+|obslu\w+|spelni/.test(
      q,
    ) &&
    /osob|podmiot\w* dan|czlowiek|klient|pacjent|uzytkown|student|mieszkan|pracown|\bpraw/.test(
      q,
    ) &&
    /chce wiedziec|co o (?:nim|niej|mnie)\b|znik(?:n|a)|\bkopi|dostep|sprostow|popraw|usun|skasow|wymaz|zapomn|ogranicz|przeniesi|praw\w* (?:osob|podmiot|klient|pacjent|uzytkown|wynik|z rodo)|\bart\w* (?:1[5-9]|2[0-2])\b/.test(
      q,
    ),
};

const RULES: Readonly<Record<Fact, (q: string) => boolean>> = {
  'mapa-danych': (q) =>
    !SENT.test(q) &&
    !LOG.test(q) &&
    !HOW_LONG.test(q) &&
    !REMOVED.test(q) &&
    !/\bcel\w*|do czego|po co/.test(q) &&
    (/\b(?:jakie|jakich|jaki|ktore|ktorych|rodzaj\w*|kategori\w*|zakres\w*|wykaz\w*|list[aey]|spis\w*|zestawieni\w*|katalog\w*)\s+(?:\w+\s+){0,3}?(?:dan(?:e|ych)|informacj\w*|pol|pola|tabel\w*)\b/.test(
      q,
    ) ||
      /\b(?:map\w*|inwentar\w*|ewidencj\w*) (?:\w+ ){0,2}danych/.test(q)) &&
    (/osobow|szczegoln\w* kategori/.test(q) || (DATA.test(q) && PERSON.test(q))),
  kontrola: (q) =>
    !SENT.test(q) &&
    // the program changes, and with it the data
    ((/(?:now|kolejn)\w+ (?:wersj|funkcj|wydan|modul)|\bzmian\w*|wydani\w*|wdroz|\bprodukcj|rozwij|rozbudow|modyfik/.test(
      q,
    ) &&
      /(?:dodatkow\w*|now\w*|wiecej|inn\w*|kolejn\w*) (?:\w+ ){0,2}(?:dan(?:e|ych)|pol\w*|informacj\w*|kategori\w*|atrybut\w*|kolumn\w*)|zakres\w* (?:\w+ ){0,2}dan|(?:zbiera|gromadz)\w* .*(?:wiecej|czegos now)/.test(
        q,
      )) ||
      // the list has to follow the program
      (/aktualn|na biezaco|aktualiz|zgodn\w* (?:z kodem|ze stanem)|nadaz|stan\w* (?:faktyczn|rzeczywist)/.test(
        q,
      ) &&
        /\b(?:map\w*|inwentar\w*|ewidencj\w*|wykaz\w*|opis\w*|spis\w*|list[aey]) (?:\w+ ){0,3}(?:dan(?:e|ych)|pol)\b/.test(
          q,
        ))),
  polityka: (q) =>
    !SENT.test(q) &&
    !/bezpieczen|ochron\w* danych|inspektor|kontakt|umow/.test(q) &&
    ((/w jakim celu|jaki\w* (?:\w+ )?cel\w*|\bcel\w* (?:przetw|zbier|wykorzyst|gromadz|przech|kazd|pol|i podstaw)|do czego (?:\w+ ){0,2}(?:sluz|potrzeb|wykorzyst|uzyw)|\bpo co\b|dlaczego (?:\w+ ){0,2}(?:zbier|przech|przetw|potrzeb|gromadz)/.test(
      q,
    ) &&
      (DATA.test(q) || /\bpol[ea]\b/.test(q))) ||
      (/\bkto\b|wlascicie/.test(q) &&
        /odpowiad|odpowiedzialn|wlascicie/.test(q) &&
        /(?:poszczegoln|kazd|dan)\w* (?:\w+ ){0,2}(?:pol\w*|dan\w*|kategori\w*|zbior\w*)|(?:pol\w*|kategori\w*|zbior\w*) dan/.test(
          q,
        ))),
  odbiorcy: (q) =>
    SENT.test(q) &&
    (DATA.test(q) || /osobow/.test(q)) &&
    /\bkomu\b|\bkto\b|do kogo|dokad|\bjac[yi]\b|\bjakim\b|\bjakich\b|\bjakie\b|\bktor\w*|\bczy\b|\blist[aey]\b|wykaz|wymien|\bodbiorc/.test(
      q,
    ) &&
    !REQUEST.test(q) &&
    !BREACH.test(q) &&
    // how they are chosen, checked and bound is not who they are
    !/\bumow\w*|weryfik|ocenia|ocen[ay]\b|kontrol|audyt|wybor|wybier|zgod[aey]\b|bezpieczn\w* przes|zakoncz/.test(
      q,
    ),
  dziennik: (q) =>
    LOG.test(q) &&
    (DATA.test(q) ||
      /osobow|\bco (?:sie )?(?:\w+ )?(?:zapis|trafia|znajd|zawier)|\bco zawier/.test(q)) &&
    // who looked, how long, who watches: that is about the log, not about what stands in it
    !/\bkto\b|dostep|jak dlugo|okres|monitor|przeglada|integraln|manipul|operacj|wyciag/.test(q),
  retencja: (q) =>
    HOW_LONG.test(q) &&
    (KEPT.test(q) || REMOVED.test(q)) &&
    (DATA.test(q) || /osobow|informacj|dokument/.test(q)) &&
    !LOG.test(q) &&
    !BREACH.test(q) &&
    !REQUEST.test(q),
  konfiguracja: (q) =>
    REMOVED.test(q) &&
    (DATA.test(q) || /osobow/.test(q)) &&
    /\bjak\b|w jaki sposob|\bczy\b|co (?:sie )?(?:stanie|dzieje|robi)|z (?:jakich|ktorych)|\bgdy\b|\bjesli\b|\bprosb|\bwnios/.test(
      q,
    ) &&
    !LOG.test(q) &&
    !BREACH.test(q) &&
    !/nosnik|papier|dysk|sprzet|harmonogram/.test(q),
  rejestr: (q) =>
    /(?:rejestr|ewidencj)\w* (?:\w+ ){0,2}(?:czynnosc|przetwarz)|\brk?cp\b|\bart\w* 30\b|operacj\w* na dan|srodk\w* (?:\w+ ){0,2}(?:techniczn|organizacyjn)|(?:techniczn|organizacyjn)\w* srodk/.test(
      q,
    ),
  'dokument:naruszenia': (q) =>
    BREACH.test(q) &&
    /procedur|instrukcj|postep|zglasz|zglosz|zglosi|powiad|zawiad|poinform|informuj|reaguj|reakcj|obslug|rejestr|ewidencj|w jakim czasie|jak szybko|\bkrok|\bco (?:\w+ ){0,3}robi|wpisuj/.test(
      q,
    ) &&
    // whether one has happened, nobody but the firm knows
    !/doszlo|zdarzy|wystapi|mial\w* miejsce|\bile\b|ostatni|dotychczas|wyciag|cwicz/.test(q),
  'dokument:wnioski': (q) => REQUEST.test(q),
  'dokument:usuniecie': (q) => REQUEST.test(q) && REMOVED.test(q),
  'dokument:upowaznienie': (q) =>
    /upowazni|imienn\w* (?:zgod|zezwol)|dopuszcz\w* do (?:pracy|przetw|dan)/.test(q) &&
    /przetw|dan\w*|pracown|osob/.test(q),
  'dokument:powierzenie': (q) =>
    /umow\w* (?:\w+ ){0,2}powierz|powierzeni\w* przetw|\bart\w* 28\b|przetwarza\w* (?:\w+ )?w (?:nasz|wasz)\w* imieniu/.test(
      q,
    ) && !/podpisan[eay]\b|podpisali|zawar|wypowiedz|zakoncz/.test(q),
  'dokument:okresy': (q) => RULES.retencja(q),
};
/** These answer also where the question names a thing from the list above: "wniosek, sprzeciw", "w jakim czasie". */
const HEARS_ALL: ReadonlySet<Fact> = new Set([
  'rejestr',
  'dokument:wnioski',
  'dokument:usuniecie',
  'dokument:upowaznienie',
]);
/** "Which proof can you show us without a visit?": the two facts that anybody can check by their sum and date. */
const PROOF =
  /\b(?:jaki\w*|co|ktor\w*) (?:\w+ ){0,3}dowod\w*|dowod\w* (?:\w+ ){0,3}(?:pokaz|przedstaw|udostepn)/;

/**
 * Sentences, and in each of them the parts between commas and before a second question. "…, na których stoją dane"
 * belongs to what stands before it. A part that leaves out what it is about ("i kiedy je usuwacie") is about
 * the data that its sentence named, and "tam" is what the sentence before was about.
 */
function partsOf(text: string): string[] {
  const out: string[] = [];
  let before = '';
  for (const own of plain(text).split(/[?.!;]/)) {
    const sentence = /\btam\b|\bw ni(?:m|ch|ej)\b/.test(own) ? `${before} ${own}` : own;
    before = own;
    const parts = sentence.split(
      /,(?! *(?:na |w |z |do |o |od |dla |przez )?(?:ktor|zanim|gdy|jesli|jezeli|aby|ze ))|\b(?:oraz|razem z|a takze|w tym|lacznie z)\b|\b[ia] (?=(?:czy|jak|jaki\w*|kto|komu|kiedy|gdzie|co|ile|po co|w jak\w+)\b)/,
    );
    const isAbout = DATA.test(sentence);
    // the whole sentence as well: a list of examples between commas would tear it apart
    out.push(
      ...(parts.length > 1 && !isForeign(sentence) ? [sentence] : []),
      ...parts.map((p) => (isAbout && !DATA.test(p) && REMOVED.test(p) ? `${p} dane` : p)),
    );
  }
  return out.map((s) => s.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).filter((s) => s !== '');
}

/** What the question asks for that a fact of the tool can answer, at least in part. */
export function factsAsked(text: string): Fact[] {
  const out = new Set<Fact>();
  for (const part of partsOf(text)) {
    const foreign = isForeign(part);
    for (const fact of Object.keys(RULES) as Fact[])
      if ((!foreign || HEARS_ALL.has(fact)) && RULES[fact](part)) out.add(fact);
    if (!foreign && PROOF.test(part) && !REMOVED.test(part) && !BREACH.test(part))
      out.add('mapa-danych').add('kontrola');
  }
  return [...out];
}
