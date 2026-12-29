/**
 * `stonekeep audyt` without a subcommand. On a terminal it leads a person through the control points of
 * one area or of all: the question, what the project shows, the result, the evidence, and for a point
 * that is not fulfilled the finding with its corrective action. Every answer is written to
 * `stonekeep.audyt.yaml` the moment it is given, and the next start goes on where the last one ended.
 * A step of several questions (a result with its evidence, a finding with its five) is written after its
 * last question: stopping in the middle (`k`, Ctrl+C) loses only what was typed in that step, and the
 * guide prints exactly that, so that nothing is lost unseen.
 *
 * Enter alone never answers anything that states a fact or a judgement: the question comes again. It
 * only leaves the choice of the area, which judges nothing.
 *
 * In a pipe or in CI there is nobody to ask: the state and the next command are printed.
 */
import { audit as a, errorMessage, stamps, transparency as t } from '@stonekeep/core';
import { factLines, type Loaded } from './audyt-command.js';
import { Interrupted, interrupted } from './hint.js';
import type { Io } from './index.js';

export interface AuditGuideHost {
  io: Io;
  today: string;
  /** `--role`, when it was given: the guide then does not ask for it. */
  role: string | undefined;
  /** The project and the answers as they are on the disk now. */
  load: () => Loaded;
  save: (file: a.AuditFile) => void;
}

/** The next command, for a reader who cannot be asked. */
export function nextStep(status: a.AuditStatus): string | undefined {
  const late = status.findings.find((f) => f.state === 'po-terminie');
  if (late !== undefined)
    return `stonekeep audyt wykonano ${late.id} --dowod "…" --role <rola>   albo   stonekeep audyt termin ${late.id} <data> --reason "…" --role <rola>`;
  const old = status.controls.find(
    (s) => s.state === 'nieaktualne' || s.state === 'do-potwierdzenia',
  );
  if (old !== undefined)
    return old.answer?.result === 'nie-dotyczy'
      ? `stonekeep audyt ocen ${old.control.id} nie-dotyczy --reason "…" --role <rola>   (albo inny wynik)`
      : `stonekeep audyt potwierdz ${old.control.id} --role <rola>   albo nowa ocena: stonekeep audyt ocen ${old.control.id} …`;
  const bare = status.controls.find((s) => s.needsFinding);
  if (bare !== undefined)
    return `stonekeep audyt ustalenie ${bare.control.id} "<co stwierdzono>" --waga duza|srednia|mala --dzialanie "…" --odpowiada <rola> --termin <data> --role <rola>`;
  const open = status.controls.find((s) => s.state === 'brak');
  if (open !== undefined)
    return `stonekeep audyt punkt ${open.control.id}   potem   stonekeep audyt ocen ${open.control.id} spelnione|czesciowo|niespelnione|nie-dotyczy --dowod "…" --role <rola>`;
  if (status.state !== 'zakonczony') return 'stonekeep audyt zakoncz --role <rola>';
  if (status.reviewUntil === undefined) return 'stonekeep audyt przeglad --do <data> --role <rola>';
  return undefined;
}

/** The state of the audit and what to do next. */
export function overview(status: a.AuditStatus): string {
  const count = (state: a.ItemState): number =>
    status.controls.filter((s) => s.state === state).length;
  const late = status.findings.filter((f) => f.state === 'po-terminie').length;
  const open = status.findings.filter((f) => f.state === 'otwarte').length;
  const out = [
    `Audyt ochrony danych: stan na ${status.today}`,
    `  ${a.auditStateText(status)}`,
    `  punkty kontrolne: ${status.controls.length}; bez odpowiedzi: ${count('brak')}, do ponownego przejrzenia: ${count('nieaktualne') + count('do-potwierdzenia')}`,
    `  działania naprawcze: w toku ${open}, po terminie ${late}`,
  ];
  if (status.reviewUntil !== undefined)
    out.push(
      `  następny audyt: do ${status.reviewUntil}${status.reviewPassed ? ' (termin minął)' : ''}`,
    );
  const next = nextStep(status);
  if (next !== undefined) out.push(`  następny krok: ${next}`);
  out.push(
    '',
    'Na terminalu `stonekeep audyt` prowadzi przez punkty po kolei. Wszystkie polecenia: stonekeep audyt --help',
  );
  return `${out.join('\n')}\n`;
}

/** The person wants to stop here. Everything answered so far is on the disk. */
class Stop extends Error {}
/** Not now: go on with the next point. */
class Skip extends Error {}

/** What was typed in a step that is not written yet, in the words of the questions. */
const unsaved = (draft: readonly string[]): string =>
  `Nie zapisano tego, co wpisano w niedokończonym kroku (krok zapisuje się po ostatnim pytaniu): ${draft.join('; ')}.`;

export async function runAuditGuide(host: AuditGuideHost): Promise<number> {
  const draft: string[] = [];
  try {
    return await guide(host, draft);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    // Ctrl+C: every finished step was written the moment it ended; the open one is printed back
    return interrupted(
      host.io,
      draft.length === 0
        ? 'Odpowiedzi podane do tej chwili są zapisane.'
        : `Odpowiedzi z zakończonych kroków są zapisane. ${unsaved(draft)}`,
    );
  }
}

const RESULT_KEYS = {
  s: 'spelnione',
  spelnione: 'spelnione',
  spełnione: 'spelnione',
  c: 'czesciowo',
  czesciowo: 'czesciowo',
  częściowo: 'czesciowo',
  n: 'niespelnione',
  niespelnione: 'niespelnione',
  niespełnione: 'niespelnione',
  x: 'nie-dotyczy',
  'nie-dotyczy': 'nie-dotyczy',
  'nie dotyczy': 'nie-dotyczy',
} as const;
const SEVERITY_KEYS = {
  d: 'duza',
  duza: 'duza',
  duża: 'duza',
  s: 'srednia',
  srednia: 'srednia',
  średnia: 'srednia',
  m: 'mala',
  mala: 'mala',
  mała: 'mala',
} as const;
const YES_NO = { t: 'tak', tak: 'tak', n: 'nie', nie: 'nie' } as const;

async function guide(host: AuditGuideHost, draft: string[]): Promise<number> {
  const { io } = host;
  const ask = io.ask;
  if (ask === undefined) {
    io.stdout(overview(host.load().status));
    return 0;
  }
  const say = (...lines: string[]): void => io.stdout(`${lines.join('\n')}\n`);
  /** A question as a few words, for the list of what was typed and not written. */
  const short = (prompt: string): string =>
    prompt
      .replace(/\s*[[(].*$/s, '')
      .replace(/[:?]\s*$/, '')
      .trim();
  const typed = <T extends string>(prompt: string, value: T): T => {
    draft.push(`${short(prompt)}: „${value}”`);
    return value;
  };

  /** A line typed by the person; `k` stops and `p` skips, wherever they are typed. */
  const line = async (prompt: string): Promise<string> => {
    const answer = (await ask(prompt)).trim();
    if (/^(k|koniec)$/i.test(answer)) throw new Stop();
    if (/^(p|pomi[nń])$/i.test(answer)) throw new Skip();
    return answer;
  };
  /** One of the given answers. Enter asks again: it is no answer, and no answer is the default. */
  const choose = async <T extends string>(
    prompt: string,
    options: Readonly<Record<string, T>>,
  ): Promise<T> => {
    for (;;) {
      const answer = (await line(`${prompt} `)).toLowerCase();
      if (Object.hasOwn(options, answer)) return typed(prompt, options[answer] as T);
      say(
        answer === ''
          ? '  Enter to nie odpowiedź. Wpisz jedną z podanych, p (pomiń ten punkt) albo k (koniec na dziś).'
          : `  Nie rozumiem „${answer}”. Wpisz jedną z podanych odpowiedzi, p (pomiń) albo k (koniec).`,
      );
    }
  };
  /** A text of the person; an empty one asks again. */
  const prose = async (prompt: string, what: string): Promise<string> => {
    for (;;) {
      const answer = await line(`${prompt}\n> `);
      if (answer === '') {
        say('  Pusta odpowiedź nie jest zapisywana. Wpisz tekst, p (pomiń) albo k (koniec).');
        continue;
      }
      try {
        return typed(prompt, a.checkProse(answer, what));
      } catch (error) {
        say(`  ${errorMessage(error)}`);
      }
    }
  };
  const roleOf = async (prompt: string): Promise<string> => {
    for (;;) {
      const answer = await line(prompt);
      if (answer === '') {
        say('  Enter to nie odpowiedź. Wpisz rolę, p (pomiń) albo k (koniec).');
        continue;
      }
      try {
        return typed(prompt, t.checkRole(answer));
      } catch (error) {
        say(`  ${errorMessage(error)}`);
      }
    }
  };
  /** A day that is still to come. Enter asks again: no day is assumed. */
  const day = async (prompt: string): Promise<string> => {
    for (;;) {
      const answer = await line(prompt);
      if (answer === '') {
        say('  Enter to nie odpowiedź. Wpisz dzień RRRR-MM-DD, p (pomiń) albo k (koniec).');
        continue;
      }
      try {
        const value = t.checkDate(answer, 'data');
        if (value > host.today) return typed(prompt, value);
        say('  Ten dzień już był. Podaj dzień, który dopiero nadejdzie.');
      } catch (error) {
        say(`  ${errorMessage(error)}`);
      }
    }
  };

  let loaded = host.load();
  const reload = (): Loaded => (loaded = host.load());
  const save = (file: a.AuditFile): void => {
    host.save(file);
    draft.length = 0;
    reload();
    say('  Zapisano.', '');
  };
  /** The step was left: what was typed in it is printed back, not kept. */
  const dropped = (): string[] => {
    const lines = draft.length === 0 ? [] : [`  ${unsaved(draft)}`];
    draft.length = 0;
    return lines;
  };
  const waiting = (s: a.ControlStatus): boolean => s.state !== 'ok' || s.needsFinding;

  // --- the role and the area -------------------------------------------------------------------
  say(
    'Audyt ochrony danych, punkt po punkcie.',
    'Fakty program bierze z projektu i pokazuje z plikiem i wierszem. Wynik każdego punktu podajesz ty.',
    'Każda odpowiedź jest zapisywana od razu. W każdej chwili: k = koniec na dziś, p = pomiń punkt.',
    '',
  );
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
  const who: a.Who = { by: role, on: host.today };

  // an area without points (the firm's own, before the first one) is not offered
  const areas = a.AREAS.filter((area) =>
    loaded.status.controls.some((s) => s.control.area === area.id),
  );
  areas.forEach((area, i) => {
    const left = loaded.status.controls.filter((s) => s.control.area === area.id && waiting(s));
    say(`  ${i + 1}. ${area.title}: do zrobienia ${left.length}`);
  });
  let area: a.AreaId | undefined;
  for (;;) {
    const answer = (
      await ask(`\nKtóry obszar? [1-${areas.length}, Enter = wszystkie po kolei, k = wyjście] `)
    ).trim();
    if (/^k$/i.test(answer)) return 0;
    if (answer === '') break;
    const found = areas[Number(answer) - 1] ?? areas.find((x) => x.id === answer);
    if (found !== undefined) {
      area = found.id;
      break;
    }
    say('  Wpisz numer z listy.');
  }
  const inScope = (s: a.ControlStatus): boolean => area === undefined || s.control.area === area;
  const todo = loaded.status.controls.filter((s) => inScope(s) && waiting(s)).length;
  // points that one answer about the scope of their area can close
  const gated = loaded.status.controls.filter(
    (s) =>
      inScope(s) &&
      waiting(s) &&
      s.control.gate !== true &&
      loaded.status.controls.some(
        (g) => g.control.gate === true && g.control.area === s.control.area && g.state === 'brak',
      ),
  ).length;
  say(
    '',
    `Punktów do zrobienia: ${todo}. Na punkt przypadają dwa pytania: wynik i dowód albo uzasadnienie.`,
    `Każdy punkt z wynikiem „częściowo” albo „niespełnione” to pięć pytań więcej: co stwierdzono, waga, działanie, kto odpowiada, termin.`,
    `Najmniej to ${todo * 2 + 2} pytań, razem z pytaniem o zakończenie i o dzień następnego audytu. Gdyby co czwarty punkt wymagał ustalenia, byłoby ich około ${todo * 2 + 2 + Math.ceil(todo / 4) * 5}.`,
    ...(gated > 0
      ? [
          `W obszarze o przetwarzaniu dla innych pierwsze pytanie dotyczy zakresu: odpowiedź „nie dotyczy” zamyka pozostałe ${gated} punktów obszaru, czyli ${gated * 2} pytań mniej.`,
        ]
      : []),
    'Przerwać można po każdym pytaniu; zapisane jest wszystko do ostatniego zakończonego kroku.',
    '',
  );

  // --- the steps -------------------------------------------------------------------------------
  const askFinding = async (id: string): Promise<void> => {
    say(
      '  Ustalenie i działanie naprawcze: pięć pytań. Ustalenie zapisuje się po piątym; przerwane wcześniej nie jest zapisane, a program pokaże, co wpisano.',
    );
    const text = await prose('Co stwierdzono?', 'opis tego, co stwierdzono');
    const severity = await choose(
      'Waga ustalenia [d = duża / s = średnia / m = mała]:',
      SEVERITY_KEYS,
    );
    const action = await prose('Działanie naprawcze: co trzeba zrobić?', 'działanie naprawcze');
    const owner = await roleOf('Kto odpowiada za wykonanie (rola): ');
    const due = await day('Termin wykonania (RRRR-MM-DD): ');
    const added = a.addFinding(loaded.file, id, { severity, text, action, owner, due }, who);
    say(`  Ustalenie ${added.id}.`);
    save(added.file);
  };

  const askControl = async (id: string): Promise<void> => {
    const s = loaded.status.controls.find((x) => x.control.id === id);
    if (s === undefined) return;
    const k = s.control;
    say(
      a.areaTitle(k.area),
      `${k.id}: ${k.question}`,
      `  Źródło: ${k.legal} (${a.KIND_PL[k.kind]})`,
      `  Dlaczego: ${k.why}`,
      `  Co jest dowodem: ${k.evidence}`,
      ...(k.notApplicable !== undefined ? [`  Zwykle nie dotyczy: ${k.notApplicable}`] : []),
      ...factLines(s, 6),
    );
    if (k.aboutOfficer === true && a.isOfficerRole(who.by))
      say(
        '  Uwaga: to punkt o inspektorze ochrony danych, a twoja rola to inspektor. To ocena własnej pozycji (art. 38 ust. 6 RODO o konflikcie interesów). Lepiej, żeby ocenił go ktoś inny: p = pomiń. Jeśli odpowiesz, raport to pokaże.',
      );
    else if (k.aboutOfficer === true && stamps.isBareInspector(who.by))
      say(`  Uwaga: to punkt o inspektorze ochrony danych, a ${stamps.BARE_INSPECTOR_PL}`);
    if (s.state === 'ok' && s.needsFinding) {
      say(`  Wynik: ${a.RESULT_PL[s.answer?.result ?? 'niespelnione']}. Brakuje ustalenia.`);
      await askFinding(k.id);
      return;
    }
    if (s.answer !== undefined && s.state !== 'ok') {
      say(
        `  Dotychczas: ${a.RESULT_PL[s.answer.result]} (${s.answer.by}, ${s.answer.on})${s.answer.evidence !== undefined ? `. Dowód: ${s.answer.evidence}` : ''}${s.answer.note !== undefined ? `. ${s.answer.note}` : ''}`,
        ...s.why.map((w) => `  ! ${w}`),
      );
      if (s.answer.result === 'nie-dotyczy')
        say('  Wynik „nie dotyczy” po zmianie podaje się od nowa, z uzasadnieniem.');
      else {
        const still = await choose(
          'Czy dotychczasowa odpowiedź nadal jest prawdziwa? [tak = potwierdzam / nie = podam nową]',
          YES_NO,
        );
        if (still === 'tak') {
          save(a.confirmControl(loaded.file, loaded.evidence, k.id, who));
          return;
        }
      }
    }
    for (;;) {
      const result = await choose(
        'Wynik [s = spełnione / c = częściowo / n = niespełnione / x = nie dotyczy]:',
        RESULT_KEYS,
      );
      const text =
        result === 'nie-dotyczy'
          ? await prose('Dlaczego punkt nie dotyczy firmy?', 'uzasadnienie')
          : result === 'niespelnione'
            ? undefined
            : await prose('Dowód: gdzie jest i co pokazuje?', 'dowód');
      try {
        save(
          a.answerControl(
            loaded.file,
            loaded.evidence,
            k.id,
            result === 'nie-dotyczy' ? { result, note: text } : { result, evidence: text },
            who,
          ),
        );
      } catch (error) {
        // e.g. "fulfilled" beside an action nobody accepted as done
        say(`  ${errorMessage(error)}`);
        draft.length = 0;
        continue;
      }
      break;
    }
    const now = loaded.status.controls.find((x) => x.control.id === k.id);
    for (const text of now?.against ?? [])
      say(
        `  Uwaga: ${text}. Odpowiedź zapisano: ocena należy do ciebie, ale raport pokaże to w skrócie.`,
        '',
      );
    if (k.gate === true) {
      const taken = loaded.status.controls.filter((x) => x.inherited === k.id);
      if (taken.length > 0)
        say(
          `  Ta odpowiedź dotyczy całego obszaru: wynik „nie dotyczy” mają też pozostałe punkty (${taken.length}). O nie program już nie zapyta.`,
          '',
        );
    }
    if (now?.needsFinding === true) await askFinding(k.id);
  };

  const skipped = new Set<string>();
  try {
    for (;;) {
      const next = loaded.status.controls.find(
        (s) => inScope(s) && waiting(s) && !skipped.has(s.control.id),
      );
      if (next === undefined) break;
      skipped.add(next.control.id);
      try {
        await askControl(next.control.id);
        const after = loaded.status.controls.find((s) => s.control.id === next.control.id);
        if (after !== undefined && !waiting(after)) skipped.delete(next.control.id);
      } catch (error) {
        if (!(error instanceof Skip)) throw error;
        say('  Pominięto.', ...dropped(), '');
      }
    }

    // actions past their deadline: done, or a new day with a reason
    for (const f of loaded.status.findings.filter((x) => x.state === 'po-terminie')) {
      try {
        say(
          `Działanie po terminie: ${f.id} (termin ${f.finding.due}, odpowiada ${f.finding.owner})`,
          `  ${f.finding.action}`,
        );
        const done = await choose('Czy działanie zostało wykonane? [tak/nie]', YES_NO);
        if (done === 'tak') {
          if (f.finding.owner === who.by)
            say(
              '  Przyjmujesz wykonanie jako ta sama rola, która działanie wykonywała. Raport to pokaże.',
            );
          const proof = await prose(
            'Dowód wykonania: co zrobiono i gdzie to widać?',
            'dowód wykonania',
          );
          save(a.acceptFinding(loaded.file, f.id, proof, who));
        } else {
          const due = await day('Nowy termin (RRRR-MM-DD): ');
          const reason = await prose('Powód zmiany terminu:', 'powód zmiany terminu');
          save(a.postponeFinding(loaded.file, f.id, due, reason, who));
        }
      } catch (error) {
        if (!(error instanceof Skip)) throw error;
        say('  Pominięto.', ...dropped(), '');
      }
    }

    // the closing and the day of the next audit
    try {
      if (loaded.status.blockers.length === 0 && loaded.status.state !== 'zakonczony') {
        const { decides } = loaded;
        // closing is a decision of the controller: the guide asks only the role that takes it
        if (decides === undefined)
          say(
            'Każdy punkt ma aktualną odpowiedź. Zakończyć może rola, która decyduje w imieniu administratora, a rejestr czynności jej jeszcze nie podaje: stonekeep dpia decyduje "<rola>", potem stonekeep audyt zakoncz --role <rola>',
          );
        else if (decides !== null && !stamps.sameRole(decides, who.by))
          say(
            `Każdy punkt ma aktualną odpowiedź. Audyt zamyka rola, która decyduje w imieniu administratora („${decides}”): stonekeep audyt zakoncz --role "${decides}"`,
          );
        else {
          const answer = await choose(
            'Każdy punkt ma aktualną odpowiedź. Zakończyć audyt? [tak/nie]',
            YES_NO,
          );
          if (answer === 'tak') save(a.closeAudit(loaded.file, loaded.status, who, decides));
        }
      }
      if (loaded.status.state === 'zakonczony' && loaded.status.reviewUntil === undefined)
        save(
          a.setReview(
            loaded.file,
            loaded.status,
            await day('Dzień następnego audytu (RRRR-MM-DD, p = ustawię później): '),
            who,
          ),
        );
    } catch (error) {
      if (!(error instanceof Skip)) throw error;
      say('  Pominięto.', ...dropped(), '');
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    say(
      '',
      'Koniec na dziś. Odpowiedzi z zakończonych kroków są zapisane; `stonekeep audyt` wróci do tego miejsca.',
      ...dropped(),
    );
    return 0;
  }

  const { status } = loaded;
  say(
    '',
    `Przegląd: ${a.auditStateText(status)}. ${a.OWN_REVIEW_NOTE}`,
    ...(status.blockers.length > 0 ? ['Zostało:', ...status.blockers.map((b) => `  - ${b}`)] : []),
    'Raport: stonekeep audyt raport -o audyt.html',
  );
  return 0;
}
