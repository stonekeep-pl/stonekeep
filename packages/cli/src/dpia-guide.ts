/**
 * `stonekeep dpia` without a subcommand. On a terminal it leads a person through one activity: the
 * questions of the pre-check one by one, the decision, the questions only a person can answer, the risks,
 * the officer, Art. 36, the closing and the day of the next review. Every answer is written to
 * `stonekeep.dpia.yaml` the moment it is given, so stopping (`k`, Ctrl+C) loses nothing and the next
 * start goes on where the last one ended.
 *
 * Enter alone never answers a question of judgement and never states a fact: it asks again. It only ends
 * a list or leaves a choice that judges nothing (which activity, one more measure). Whether a measure
 * works already is asked in so many words.
 *
 * The role of the officer is asked for the advice and for nothing else: the controller assesses and
 * decides (Art. 35(1) and (2), 39(1)(c) GDPR).
 *
 * In a pipe or in CI there is nobody to ask: the state of every activity and the next command are
 * printed.
 */
import { StonekeepError, dpia as d, errorMessage, transparency as t } from '@stonekeep/core';
import { Interrupted, interrupted } from './hint.js';
import type { Io } from './index.js';

export interface GuideHost {
  io: Io;
  today: string;
  /** `--role`, when it was given: the guide then does not ask for it. */
  role: string | undefined;
  /** The project and the answers as they are on the disk now. */
  load: () => { statuses: d.ActivityStatus[] };
  save: (activity: string, assessment: d.Assessment) => void;
}

const STATE_LINE: Readonly<Record<d.AssessmentState, string>> = {
  'przed-decyzja': 'czeka na decyzję, czy przeprowadzić ocenę',
  niepotrzebna: 'oceny nie przeprowadzamy (decyzja aktualna)',
  robocza: 'wersja robocza: brakuje odpowiedzi',
  'do-przejrzenia': 'do ponownego przejrzenia',
  zakonczona: 'zakończona, aktualna',
  'bez-czynnosci': 'czynności nie ma już w rejestrze',
};

const stateLine = (s: d.ActivityStatus): string =>
  s.state === 'zakonczona' && s.openMeasures.length > 0
    ? 'zakończona warunkowo: środki w toku jeszcze nie działają'
    : STATE_LINE[s.state];

/** The next command for an activity, for a reader who cannot be asked. */
export function nextStep(s: d.ActivityStatus): string | undefined {
  if (s.state === 'bez-czynnosci')
    return `stonekeep dpia przenies ${s.id} <nowa> --role <rola>   albo   stonekeep dpia usun ${s.id}`;
  const open = s.screening?.questions.filter((q) => q.state === 'brak') ?? [];
  if (s.assessment?.screening.decision === undefined && open.length > 0)
    return `stonekeep dpia kryterium ${s.id} ${open[0]?.question.id ?? ''} tak|nie|nie-ustalono --role <rola>   (pytań bez odpowiedzi: ${open.length})`;
  const item = s.items.find((i) => i.state !== 'ok');
  if (item === undefined)
    return s.reviewUntil === undefined
      ? `stonekeep dpia przeglad ${s.id} --do <data> --role <rola>   (dzień następnego przeglądu)`
      : undefined;
  const again = item.state !== 'brak';
  if (item.key === 'potrzeba')
    return again
      ? `stonekeep dpia potrzeba ${s.id} tak|nie --role <rola> --reason "…"   (kryteria się zmieniły)`
      : `stonekeep dpia potrzeba ${s.id} tak|nie --role <rola> --reason "…"`;
  if (item.key.startsWith('rejestr:')) return `uzupełnij stonekeep.ropa.yaml: ${item.label}`;
  if (item.key === 'przeglad')
    return `stonekeep dpia przeglad ${s.id} --do <data> --skala tak|nie --uzycie tak|nie --dostawca tak|nie --odstepstwo tak|nie --role <rola>`;
  if (item.key.startsWith('srodek:')) {
    const [, risk = '', no = ''] = item.key.split(':');
    return `stonekeep dpia ryzyko ${s.id} ${risk} --wykonano ${no} --role <rola>`;
  }
  const notApplicable =
    item.key.startsWith('ryzyko:') &&
    s.assessment?.risks[item.key.slice(7)]?.notApplicable !== undefined;
  if (again && item.key !== 'decyzja' && !notApplicable)
    return `stonekeep dpia potwierdz ${s.id} ${item.key} --role <rola>   albo nowa odpowiedź`;
  if (item.key === 'inne-ryzyka')
    return `stonekeep dpia ryzyko ${s.id} --dodaj "<nazwa>" …   albo   stonekeep dpia ryzyko ${s.id} --innych-nie-ma --role <rola>`;
  if (item.key === 'stanowisko')
    return `stonekeep dpia stanowisko ${s.id} tak|nie --role <rola> [--reason "…"]`;
  if (item.key.startsWith('ryzyko:'))
    return `stonekeep dpia ryzyko ${s.id} ${item.key.slice(7)} --prawdopodobienstwo <1-4> --waga <1-4> [--srodek "…"] --po-prawdopodobienstwo <1-4> --po-waga <1-4> --role <rola>${notApplicable ? '   (odpowiedź „nie występuje” trzeba dać na nowo)' : ''}`;
  if (item.key === 'iod') return `stonekeep dpia iod ${s.id} "<zalecenia>" --role <rola>`;
  if (item.key === 'konsultacje')
    return `stonekeep dpia konsultacje ${s.id} tak|nie --role <rola> --reason "…"`;
  if (item.key === 'decyzja') return `stonekeep dpia zakoncz ${s.id} --role <rola>`;
  return `stonekeep dpia odpowiedz ${s.id} ${item.key} "<tekst>" --role <rola>`;
}

/** The state of every activity and what to do next. */
export function overview(statuses: readonly d.ActivityStatus[], today: string): string {
  const out = [`Ocena skutków dla ochrony danych: stan na ${today}`, ''];
  for (const s of statuses) {
    const open = s.items.filter((i) => i.state === 'brak').length;
    const old = s.items.filter((i) => i.state !== 'ok' && i.state !== 'brak').length;
    out.push(
      `${s.id}: ${s.name}`,
      `  ${stateLine(s)}${open + old > 0 ? ` (bez odpowiedzi: ${open}, do przejrzenia: ${old})` : ''}`,
    );
    if (s.reviewUntil !== undefined) out.push(`  następny przegląd: do ${s.reviewUntil}`);
    const next = nextStep(s);
    if (next !== undefined) out.push(`  następny krok: ${next}`);
    out.push('');
  }
  const outside = [...new Set(statuses.flatMap((s) => s.outside))];
  if (outside.length > 0)
    out.push(
      `Dane osobowe poza rejestrem czynności (żadna ocena ich nie obejmuje): ${outside.join(', ')}. Szczegóły: stonekeep dpia sprawdz`,
      '',
    );
  out.push(
    'Na terminalu `stonekeep dpia` prowadzi przez pytania po kolei. Wszystkie polecenia: stonekeep dpia --help',
  );
  return `${out.join('\n')}\n`;
}

/** The person wants to stop here. Everything answered so far is on the disk. */
class Stop extends Error {}
/** Not now: go on with the next question. */
class Skip extends Error {}

export async function runGuide(host: GuideHost): Promise<number> {
  try {
    return await guide(host);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    // Ctrl+C: every answer was written the moment it was given
    return interrupted(host.io, 'Odpowiedzi podane do tej chwili są zapisane.');
  }
}

async function guide(host: GuideHost): Promise<number> {
  const { io } = host;
  const ask = io.ask;
  if (ask === undefined) {
    io.stdout(overview(host.load().statuses, host.today));
    return 0;
  }
  const say = (...lines: string[]): void => io.stdout(`${lines.join('\n')}\n`);

  /** A line typed by the person; `k` stops and `p` skips, wherever they are typed. */
  const line = async (prompt: string, free = false): Promise<string> => {
    const answer = (await ask(prompt)).trim();
    if (!free && /^(k|koniec)$/i.test(answer)) throw new Stop();
    if (!free && /^(p|pomi[nń])$/i.test(answer)) throw new Skip();
    return answer;
  };
  /** One of the given answers. Enter asks again: it is no answer. */
  const choose = async <T extends string>(
    prompt: string,
    options: Readonly<Record<string, T>>,
  ): Promise<T> => {
    for (;;) {
      const answer = (await line(`${prompt} `)).toLowerCase();
      if (Object.hasOwn(options, answer)) return options[answer] as T;
      say(
        answer === ''
          ? '  Enter to nie odpowiedź. Wpisz jedną z podanych, p (pomiń to pytanie) albo k (koniec na dziś).'
          : `  Nie rozumiem „${answer}”. Wpisz jedną z podanych odpowiedzi, p (pomiń) albo k (koniec).`,
      );
    }
  };
  const YES_NO = { t: 'tak', tak: 'tak', n: 'nie', nie: 'nie' } as const;
  const YES_NO_OPEN = { ...YES_NO, '?': 'nie-ustalono', 'nie-ustalono': 'nie-ustalono' } as const;
  /** A text of the person; an empty one asks again. `k` and `p` alone still stop and skip. */
  const prose = async (prompt: string, what: string): Promise<string> => {
    for (;;) {
      const answer = await line(`${prompt}\n> `);
      if (answer === '') {
        say('  Pusta odpowiedź nie jest zapisywana. Wpisz tekst, p (pomiń) albo k (koniec).');
        continue;
      }
      try {
        return d.checkProse(answer, what);
      } catch (error) {
        say(`  ${errorMessage(error)}`);
      }
    }
  };
  /** Likelihood and severity in one line: "3 4". Enter asks again. */
  const pair = async (prompt: string): Promise<[d.RiskLevel, d.RiskLevel]> => {
    for (;;) {
      const answer = await line(`${prompt} [dwie liczby 1-4, np. <p> <w>]: `);
      const found = /^([1-4])[\s,;/]+([1-4])$/.exec(answer);
      if (found !== null) return [Number(found[1]) as d.RiskLevel, Number(found[2]) as d.RiskLevel];
      say(
        '  Wpisz dwie liczby od 1 do 4 oddzielone spacją: najpierw prawdopodobieństwo, potem wagę. p = pomiń, k = koniec.',
      );
    }
  };
  const day = async (prompt: string): Promise<string | undefined> => {
    for (;;) {
      const answer = await line(prompt);
      if (answer === '') return undefined;
      try {
        const value = t.checkDate(answer, 'data');
        if (value > host.today) return value;
        say('  Ten dzień już był. Podaj dzień, który dopiero nadejdzie.');
      } catch (error) {
        say(`  ${errorMessage(error)}`);
      }
    }
  };

  // --- which activity -------------------------------------------------------------------------
  let { statuses } = host.load();
  const known = statuses.filter((s) => s.facts !== undefined);
  say(
    'Ocena skutków dla ochrony danych (art. 35 RODO).',
    'Fakty program bierze z projektu. Ciebie pyta o to, czego z projektu nie widać.',
    'Każda odpowiedź jest zapisywana od razu. W każdej chwili: k = koniec na dziś, p = pomiń pytanie.',
    '',
  );
  known.forEach((s, i) => say(`  ${i + 1}. ${s.id}: ${s.name} (${stateLine(s)})`));
  for (const s of statuses.filter((x) => x.facts === undefined))
    say(`  -  ${s.id}: ${STATE_LINE[s.state]}. ${nextStep(s) ?? ''}`);
  if (known.length === 0) {
    say('', 'Rejestr czynności nie ma żadnej czynności.');
    return 0;
  }
  let id: string | undefined;
  while (id === undefined) {
    const answer = (await ask(`\nKtóra czynność? [1-${known.length}, Enter = wyjście] `)).trim();
    if (answer === '' || /^k$/i.test(answer)) return 0;
    id = known[Number(answer) - 1]?.id ?? known.find((s) => s.id === answer)?.id;
    if (id === undefined) say('  Wpisz numer z listy.');
  }
  const activity = id;

  let role = host.role;
  while (role === undefined) {
    const answer = (
      await ask('Twoja rola, nie nazwisko (np. IOD, właściciel sklepu; Enter = wyjście): ')
    ).trim();
    if (answer === '') return 0;
    try {
      role = t.checkRole(answer);
    } catch (error) {
      say(`  ${errorMessage(error)}`);
    }
  }
  const who: d.Who = { by: role, on: host.today };
  const asDpo = d.actsAsDpo(
    statuses.find((s) => s.id === activity)?.assessment ?? d.emptyAssessment(),
    role,
  );
  if (asDpo)
    say(
      '',
      'W roli inspektora program pyta tylko o zalecenia (art. 35 ust. 2, art. 39 ust. 1 lit. c RODO).',
      'Pytania, ryzyka i decyzje należą do administratora: odpowiada na nie osoba w jego roli.',
      '',
    );

  const current = (): { status: d.ActivityStatus; facts: d.ActivityFacts; a: d.Assessment } => {
    ({ statuses } = host.load());
    const status = statuses.find((s) => s.id === activity);
    if (status?.facts === undefined) throw new Error(`activity ${activity} left the record`);
    return { status, facts: status.facts, a: status.assessment ?? d.emptyAssessment() };
  };
  const save = (a: d.Assessment): void => {
    host.save(activity, a);
    say('  Zapisano.', '');
  };

  // --- the steps -------------------------------------------------------------------------------
  let scaleShown = false;
  const askRisk = async (riskId: string, own?: { title: string; harm: string }): Promise<void> => {
    const { status, facts, a } = current();
    const r = status.risks.find((x) => x.id === riskId);
    if (r === undefined && own === undefined) return;
    say(
      `Ryzyko: ${own?.title ?? r?.title ?? ''}`,
      `  Co może spotkać osobę: ${own?.harm ?? r?.harm ?? ''}`,
    );
    for (const e of r?.suggestion?.evidence ?? []) say(`  Fakt: ${e}`);
    if (own === undefined && r?.stored?.title === undefined) {
      const applies = await choose('Czy to ryzyko występuje w tej czynności? [tak/nie]', YES_NO);
      if (applies === 'nie') {
        const reason = await prose('Dlaczego nie występuje?', 'powód');
        save(d.assessRisk(a, facts, riskId, { notApplicable: reason }, who));
        return;
      }
    }
    // measures first: the values before and after them are then given side by side
    const measures: d.StoredMeasure[] = [];
    say('  Środki, które zmniejszają to ryzyko: jeden w wierszu. Pusty wiersz kończy listę.');
    for (;;) {
      const text = await line(`  Środek ${measures.length + 1}: `, true);
      if (text === '') break;
      if (!/\p{L}{3}/u.test(text)) {
        say('  To nie nazywa środka. Opisz go słowami, np. „szyfrowanie kopii zapasowych”.');
        continue;
      }
      try {
        d.checkProse(text, 'środek', 400);
      } catch (error) {
        say(`  ${errorMessage(error)}`);
        continue;
      }
      const works = await choose('    Czy ten środek już działa? [tak/nie]', YES_NO);
      if (works === 'tak') {
        measures.push(text);
        continue;
      }
      let due: string | undefined;
      while (due === undefined) due = await day('    Do kiedy ma zacząć działać (RRRR-MM-DD): ');
      let owner: string | undefined;
      while (owner === undefined)
        try {
          owner = t.checkRole(await line('    Kto za niego odpowiada (rola, nie nazwisko): '));
        } catch (error) {
          say(`  ${errorMessage(error)}`);
        }
      measures.push({ text, due, owner });
    }
    if (!scaleShown) {
      say(
        '  Skala od 1 do 4. Prawdopodobieństwo:',
        ...d.LEVELS.map((n) => `    ${n}  ${d.LIKELIHOOD_PL[n]}`),
        '  Waga skutku dla osoby:',
        ...d.LEVELS.map((n) => `    ${n}  ${d.SEVERITY_PL[n]}`),
      );
      scaleShown = true;
    } else say('  Skala jak wyżej: prawdopodobieństwo i waga, każde od 1 (znikome) do 4.');
    const planned = measures.some(d.measurePlanned);
    const working = measures.some((m) => !d.measurePlanned(m));
    for (;;) {
      const [likelihood, severity] = await pair('Przed środkami');
      let now: [d.RiskLevel, d.RiskLevel] | undefined;
      if (planned && working) now = await pair('Dziś, ze środkami, które już działają');
      const [residualLikelihood, residualSeverity] =
        measures.length === 0
          ? [likelihood, severity]
          : await pair(planned ? 'Po wdrożeniu wszystkich środków' : 'Po środkach');
      try {
        save(
          d.assessRisk(
            a,
            facts,
            riskId,
            {
              ...own,
              likelihood,
              severity,
              measures,
              residualLikelihood,
              residualSeverity,
              ...(now !== undefined ? { nowLikelihood: now[0], nowSeverity: now[1] } : {}),
            },
            who,
          ),
        );
        break;
      } catch (error) {
        if (!(error instanceof StonekeepError)) throw error;
        say(`  ${error.message}`, '  Podaj wartości jeszcze raz.');
      }
    }
  };

  const askQuestion = async (key: string): Promise<void> => {
    const { facts, a } = current();
    const q = d.QUESTIONS.find((x) => x.id === key);
    if (q === undefined) return;
    say(`${q.title} (${q.legal})`);
    save(d.answerQuestion(a, facts, key, await prose(q.ask, 'odpowiedź'), who));
  };

  const askItem = async (item: d.StatusItem): Promise<void> => {
    const { status, facts, a } = current();
    const key = item.key;
    if (key.startsWith('rejestr:')) {
      say(`Do uzupełnienia w plikach projektu, nie tutaj: ${item.label}`, '');
      throw new Skip();
    }
    if (key.startsWith('srodek:')) {
      const [, risk = '', no = ''] = key.split(':');
      say(item.label, ...item.why.map((w) => `  ${w}`));
      const done = await choose('Czy ten środek już działa? [tak/nie]', YES_NO);
      if (done === 'tak') save(d.measureDone(a, risk, Number(no)));
      else {
        say('  Oceń ryzyko jeszcze raz i podaj nowy termin.');
        await askRisk(risk);
      }
      return;
    }
    if (key === 'przeglad') {
      say(item.label, '  Termin minął. Pytania o to, czego program nie widzi:');
      const changes: Partial<Record<d.ReviewTopic, 'tak' | 'nie'>> = {};
      for (const q of d.REVIEW_QUESTIONS)
        changes[q.id] = await choose(`${q.ask} [tak/nie]`, YES_NO);
      let until: string | undefined;
      while (until === undefined) until = await day('Dzień następnego przeglądu (RRRR-MM-DD): ');
      save(d.setReview(a, status, until, changes, who));
      return;
    }
    if (key === 'inne-ryzyka') {
      for (;;) {
        const more = await choose('Czy są inne ryzyka dla osób? [tak/nie]', YES_NO);
        if (more === 'nie') {
          const now = current();
          save(d.noOtherRisks(now.a, now.facts, who));
          return;
        }
        const title = await prose('Nazwa ryzyka:', 'nazwa ryzyka');
        const harm = await prose('Co może spotkać osobę?', 'skutek dla osoby');
        await askRisk(d.ownRiskId(current().a), { title, harm });
      }
    }
    const answeredNo =
      key.startsWith('ryzyko:') && a.risks[key.slice(7)]?.notApplicable !== undefined;
    if (item.state !== 'brak' && key !== 'decyzja' && answeredNo) {
      say(
        `Do ponownej odpowiedzi: ${item.label} (${item.by ?? ''}, ${item.on ?? ''})`,
        ...item.why.map((w) => `  - ${w}`),
        `  Dotychczas: nie występuje. ${a.risks[key.slice(7)]?.notApplicable ?? ''}`,
      );
    } else if (item.state !== 'brak' && key === 'iod' && !asDpo && a.dpo?.opinion !== undefined) {
      say(
        `Zalecenia inspektora (${a.dpo.by}, ${a.dpo.on}) dotyczyły poprzedniego stanu oceny.`,
        `  Potwierdza je albo zmienia inspektor: stonekeep dpia potwierdz ${activity} iod --role <rola inspektora>`,
        '',
      );
      throw new Skip();
    } else if (
      key === 'stanowisko' &&
      status.items.some((i) => i.key === 'iod' && i.state !== 'ok')
    ) {
      say('Stanowisko wobec zaleceń inspektora: najpierw inspektor potwierdza zalecenia.', '');
      throw new Skip();
    } else if (item.state !== 'brak' && key !== 'decyzja') {
      say(
        `Do ponownego przejrzenia: ${item.label}${item.by !== undefined ? ` (${item.by}, ${item.on ?? ''})` : ''}`,
        ...item.why.map((w) => `  - ${w}`),
      );
      if (key.startsWith('ryzyko:')) {
        const stored = a.risks[key.slice(7)];
        if (stored?.likelihood !== undefined)
          say(
            `  Dotychczas: przed ${stored.likelihood} / ${stored.severity ?? '?'}, po ${stored.residualLikelihood ?? '?'} / ${stored.residualSeverity ?? '?'}; środki: ${stored.measures.map(d.measureText).join('; ') || 'żadnych'}`,
          );
      } else if (Object.hasOwn(a.answers, key)) say(`  Dotychczas: ${a.answers[key]?.text ?? ''}`);
      else if (key === 'iod') say(`  Dotychczas: ${a.dpo?.opinion ?? 'nie wyznaczono inspektora'}`);
      else if (key === 'stanowisko')
        say(`  Dotychczas: ${a.dpo?.response?.answer ?? ''}. ${a.dpo?.response?.reason ?? ''}`);
      else if (key === 'konsultacje')
        say(
          `  Dotychczas: ${a.priorConsultation?.answer ?? ''}. ${a.priorConsultation?.reason ?? ''}`,
        );
      const again = await choose(
        'Czy dotychczasowa odpowiedź nadal jest prawdziwa? [tak = potwierdzam / nie = podam nową]',
        YES_NO,
      );
      if (again === 'tak') {
        save(d.confirm(a, facts, key, who));
        return;
      }
    }
    if (key === 'potrzeba') {
      const r = status.screening;
      if (r !== undefined) say(`Wstępna ocena: ${d.OUTCOME_PL[r.outcome]} (${r.reason}).`);
      say('To wskazanie, nie rozstrzygnięcie. Decyduje człowiek.');
      const answer = await choose('Czy przeprowadzić ocenę skutków? [tak/nie]', YES_NO);
      const reason = await prose('Uzasadnienie decyzji:', 'uzasadnienie');
      save(d.decideNeed(a, facts, answer, reason, who));
      return;
    }
    if (key.startsWith('ryzyko:')) return askRisk(key.slice(7));
    if (key === 'iod') {
      say('Konsultacja z inspektorem ochrony danych (art. 35 ust. 2 RODO).');
      if (!asDpo) {
        const named = await choose('Czy wyznaczono inspektora ochrony danych? [tak/nie]', YES_NO);
        if (named === 'nie') {
          save(d.setDpo(a, { none: true }, who));
          return;
        }
        say(
          '  Zalecenia wpisuje inspektor w swojej roli, nie osoba, która ocenia i decyduje:',
          `  stonekeep dpia --role IOD   albo   stonekeep dpia iod ${activity} "<zalecenia>" --role IOD`,
          '',
        );
        throw new Skip();
      }
      const text = await prose('Zalecenia inspektora:', 'zalecenia inspektora');
      save(d.setDpo(a, { opinion: text }, who));
      return;
    }
    if (key === 'stanowisko') {
      say(`Zalecenia inspektora (${a.dpo?.by ?? ''}, ${a.dpo?.on ?? ''}): ${a.dpo?.opinion ?? ''}`);
      const answer = await choose('Czy administrator przyjmuje te zalecenia? [tak/nie]', YES_NO);
      const reason = answer === 'nie' ? await prose('Dlaczego nie?', 'uzasadnienie') : undefined;
      save(d.respondToDpo(a, answer, reason, who));
      return;
    }
    if (key === 'konsultacje') {
      say(
        'Uprzednie konsultacje z Prezesem UODO (art. 36 ust. 1 RODO).',
        '  Oceny na dziś (prawdopodobieństwo / waga):',
        ...status.risks.flatMap((r) => {
          const v = r.stored === undefined ? undefined : d.valuesToday(r.stored);
          return v === undefined || r.stored?.notApplicable !== undefined
            ? []
            : [`    ${v.likelihood} / ${v.severity}  ${r.title}`];
        }),
      );
      const answer = await choose(
        'Czy po zastosowaniu środków pozostaje wysokie ryzyko? [tak/nie/? = nie ustalono]',
        YES_NO_OPEN,
      );
      const reason = await prose('Uzasadnienie:', 'uzasadnienie');
      save(d.setPriorConsultation(a, answer, reason, who));
      return;
    }
    if (key === 'decyzja') {
      const blockers = d.blockers(status);
      if (blockers.length > 0) {
        say('Oceny nie można jeszcze zakończyć. Zostało:', ...blockers.map((b) => `  - ${b}`), '');
        throw new Skip();
      }
      const answer = await choose(
        'Wszystkie odpowiedzi są i dotyczą obecnego stanu projektu. Zakończyć ocenę? [tak/nie]',
        YES_NO,
      );
      if (answer === 'nie') throw new Skip();
      let closed = d.close(a, status, who);
      save(closed);
      const until = await day(
        'Dzień następnego przeglądu (art. 35 ust. 11), RRRR-MM-DD (Enter = ustawię później): ',
      );
      if (until !== undefined) {
        closed = d.setReview(closed, current().status, until, undefined, who);
        save(closed);
      }
      return;
    }
    return askQuestion(key);
  };

  const skipped = new Set<string>();
  try {
    for (;;) {
      const { status, facts, a } = current();
      // 1. the pre-check, one question at a time, until a person has decided
      const question =
        a.screening.decision === undefined && !asDpo
          ? status.screening?.questions.find(
              (q) => q.state === 'brak' && !skipped.has(`pytanie:${q.question.id}`),
            )
          : undefined;
      try {
        if (question !== undefined) {
          const left = status.screening?.questions.filter((q) => q.state === 'brak').length ?? 0;
          say(`Wstępna ocena, zostało pytań: ${left}`, `  ${question.question.text}`);
          if (question.hint !== undefined) say(`  Wskazówka: ${question.hint}`);
          skipped.add(`pytanie:${question.question.id}`);
          const answer = await choose('[tak/nie/? = nie ustalono]', YES_NO_OPEN);
          save(d.answerScreening(a, facts, question.question.id, answer, who).assessment);
          if (answer !== 'nie-ustalono') skipped.delete(`pytanie:${question.question.id}`);
          continue;
        }
        const item = status.items.find(
          (i) => i.state !== 'ok' && !skipped.has(i.key) && (!asDpo || i.key === 'iod'),
        );
        if (item === undefined) break;
        skipped.add(item.key);
        try {
          await askItem(item);
        } catch (error) {
          // a refusal of the record (e.g. a decision in the role of the officer) is said and passed over
          if (!(error instanceof StonekeepError)) throw error;
          say(`  ${error.message}`, '');
          throw new Skip();
        }
        // answered: when it comes back, e.g. as "to confirm", it is asked again
        if (current().status.items.find((i) => i.key === item.key)?.state === 'ok')
          skipped.delete(item.key);
      } catch (error) {
        if (!(error instanceof Skip)) throw error;
        say('  Pominięto.', '');
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    say('', 'Koniec na dziś. Odpowiedzi są zapisane; `stonekeep dpia` wróci do tego miejsca.');
    return 0;
  }
  const { status } = current();
  const left = status.items.filter((i) => i.state !== 'ok');
  say(
    '',
    `${activity}: ${stateLine(status)}.`,
    ...(left.length > 0
      ? ['Zostało:', ...left.map((i) => `  - ${i.label} (${d.STATE_PL[i.state]})`)]
      : []),
    `Dokument: stonekeep dpia dokument ${activity} -o ocena-${activity}.html`,
  );
  return 0;
}
