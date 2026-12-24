import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ConsentRequestError,
  ConsentSupersededError,
  createConsentClient,
  decisionOf,
  type ConsentClient,
  type ConsentClientOptions,
  type ConsentState,
} from './client.js';
import { consentTexts, type ConsentTexts } from './texts.js';

export interface PurposeDefinition {
  /** Machine id sent to the backend, e.g. `analytics`. */
  id: string;
  label: string;
  description?: string;
  /** Strictly necessary: always on, never asked for, never recorded. */
  required?: boolean;
}

export type ConsentStatus = 'loading' | 'ready' | 'error';

export interface UseConsentResult {
  status: ConsentStatus;
  /** Last request error (loading or saving). Cleared on the next successful save. */
  error: Error | undefined;
  purposes: readonly PurposeDefinition[];
  /** `true` granted, `false` refused/withdrawn, `undefined` not decided yet. */
  consents: Readonly<Record<string, boolean | undefined>>;
  /**
   * Whether scripts of this purpose may run now. `false` also while a withdrawal waits for the
   * backend or did not arrive: the visitor has said no.
   */
  isGranted(purpose: string): boolean;
  /** Purposes whose withdrawal the backend has not confirmed yet. `consents` still shows them granted. */
  unsaved: readonly string[];
  /** Some optional purpose has no decision yet (show the banner). */
  needsDecision: boolean;
  /** A save is in flight. */
  pending: boolean;
  grant(purpose: string | readonly string[]): Promise<void>;
  withdraw(purpose: string | readonly string[]): Promise<void>;
  acceptAll(): Promise<void>;
  rejectAll(): Promise<void>;
  /** Apply several decisions at once, e.g. from a preferences form. */
  save(choices: Readonly<Record<string, boolean>>): Promise<void>;
  refresh(): Promise<void>;
  /** The visitor asked to see the choices again. `<ConsentBanner>` shows them. */
  settingsOpen: boolean;
  /** Show the choices again, e.g. from a link in the footer. */
  openSettings: () => void;
  closeSettings: () => void;
}

const ConsentContext = createContext<UseConsentResult | null>(null);

/** What the parts of this package tell each other. Not part of the public hook. */
interface ConsentUi {
  texts: ConsentTexts;
  language: string;
  /** The site placed a `<ConsentSettingsButton>` of its own. */
  buttonPlaced: boolean;
  placeButton: () => () => void;
  /** What had the focus when the settings were opened. */
  opener: { current: Element | null };
  /** The last choice was not confirmed by the backend, and the visitor has not answered since. */
  saveFailed: boolean;
  /** The browser keeps the unconfirmed withdrawals for the next pages; otherwise they hold in this page. */
  keptAway: boolean;
}

const ConsentUiContext = createContext<ConsentUi | null>(null);

export interface ConsentProviderProps extends ConsentClientOptions {
  purposes: readonly PurposeDefinition[];
  /** Policy version recorded with each decision. A newer version re-asks for consent. */
  policyVersion?: string;
  /** Recorded as `source` with each decision. Default `banner`. */
  source?: string;
  /** Language of the texts and of their `lang` attribute: `pl` and `en` are built in. Default `en`. */
  language?: string;
  /** Own texts. For a language other than `pl` and `en` give all of them. */
  texts?: Partial<ConsentTexts>;
  /** Inject a client (tests, custom transports). */
  client?: ConsentClient;
  children?: ReactNode;
}

function toConsents(
  state: ConsentState,
  purposes: readonly PurposeDefinition[],
  policyVersion: string | undefined,
): Record<string, boolean | undefined> {
  const out: Record<string, boolean | undefined> = {};
  for (const p of purposes) {
    const decision = p.required ? true : decisionOf(state, p.id);
    const version = state.purposes[p.id]?.policyVersion ?? state.policyVersion;
    const stale = policyVersion !== undefined && version !== undefined && version !== policyVersion;
    out[p.id] = stale && !p.required ? undefined : decision;
  }
  return out;
}

export function ConsentProvider(props: ConsentProviderProps): ReactNode {
  const {
    purposes,
    policyVersion,
    source = 'banner',
    language = 'en',
    texts,
    children,
    client: injected,
    endpoint,
    headers,
    credentials,
    anonymousId,
    storageKey,
    fetch,
  } = props;
  const client = useMemo(
    () =>
      injected ??
      createConsentClient({
        endpoint,
        ...(headers !== undefined ? { headers } : {}),
        ...(credentials !== undefined ? { credentials } : {}),
        ...(anonymousId !== undefined ? { anonymousId } : {}),
        ...(storageKey !== undefined ? { storageKey } : {}),
        ...(fetch !== undefined ? { fetch } : {}),
      }),
    [injected, endpoint, headers, credentials, anonymousId, storageKey, fetch],
  );
  const [status, setStatus] = useState<ConsentStatus>('loading');
  const [error, setError] = useState<Error | undefined>(undefined);
  const [consents, setConsents] = useState<Record<string, boolean | undefined>>(() =>
    toConsents({ purposes: {} }, purposes, undefined),
  );
  const [pending, setPending] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  /**
   * Withdrawn by the visitor in this page, not (yet) confirmed by the backend, and not kept by the
   * client: a no that the client keeps is in `away`, where a newer yes of another tab can end it.
   */
  const [withheld, setWithheld] = useState<ReadonlySet<string>>(new Set());
  /** Withdrawals on their way that the browser keeps for the next pages too (see the client). */
  const [away, setAway] = useState<readonly string[]>([]);
  /** Withdrawn here or on its way: the same as `withheld` and `away`, readable inside `save`. */
  const withheldNow = useRef<ReadonlySet<string>>(new Set());
  withheldNow.current = new Set([...withheld, ...away]);
  const readAway = useCallback(() => {
    const kept = client.withdrawing?.() ?? [];
    setAway(kept);
    setWithheld((here) =>
      kept.some((p) => here.has(p)) ? new Set([...here].filter((p) => !kept.includes(p))) : here,
    );
  }, [client]);
  const [placedButtons, setPlacedButtons] = useState(0);
  const opener = useRef<Element | null>(null);
  const latest = useRef(consents);
  latest.current = consents;

  /** Counts the beginnings and ends of saves: an answer to an older question does not replace them. */
  const saves = useRef(0);
  const running = useRef(0);
  const loads = useRef(0);
  const loadAgain = useRef(false);
  /** What is shown may not be what the backend has, so a save leaves nothing out as "unchanged". */
  const unsure = useRef(false);

  const refresh = useCallback(async () => {
    const turn = ++loads.current;
    const before = saves.current;
    try {
      const state = await client.load();
      if (turn !== loads.current) return; // a later question is on its way
      if (saves.current !== before) {
        if (running.current > 0) loadAgain.current = true;
        else await refresh();
        return;
      }
      const loaded = toConsents(state, purposes, policyVersion);
      unsure.current = purposes.some(
        ({ id }) => latest.current[id] !== undefined && latest.current[id] !== loaded[id],
      );
      setConsents(loaded);
      readAway();
      setStatus('ready');
      setError(undefined);
    } catch (e) {
      if (turn !== loads.current) return;
      unsure.current = true;
      setError(e instanceof Error ? e : new Error('Failed to load consent'));
      setStatus('error');
    }
  }, [client, purposes, policyVersion, readAway]);

  // A tab does not always hear of a no of another tab: it looks again when the visitor comes back.
  // A no in the list for a consent that this tab still shows is newer than what it loaded, so the
  // backend is asked again; it also knows of a later yes. Otherwise nothing is asked.
  useEffect(() => {
    const look = (): void => {
      readAway();
      if (client.refused?.().some((p) => latest.current[p] === true)) void refresh();
    };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [client, readAway, refresh]);

  useEffect(() => {
    void refresh();
    return client.onChange?.(() => {
      unsure.current = true;
      void refresh();
    });
  }, [client, refresh]);

  const save = useCallback(
    async (choices: Readonly<Record<string, boolean>>) => {
      const known = new Map(purposes.map((p) => [p.id, p]));
      const changes = Object.entries(choices).filter(([id, granted]) => {
        const def = known.get(id);
        return (
          def !== undefined &&
          !def.required &&
          // a no on its way is no consent here, whatever the backend still shows
          (unsure.current || latest.current[id] !== granted || withheldNow.current.has(id))
        );
      });
      if (changes.length === 0) return;
      // Consents first: an anonymous visitor gets an id with the first of them, and the refusals
      // saved at the same moment belong to the same id.
      changes.sort(([, a], [, b]) => Number(b) - Number(a));
      const previous = latest.current;
      const meta = { source, ...(policyVersion !== undefined ? { policyVersion } : {}) };
      setSaveFailed(false);
      // Optimistic update; what the backend does not confirm goes back.
      setConsents({ ...previous, ...Object.fromEntries(changes) });
      const changeWithheld = (add: readonly string[], remove: readonly string[]): void => {
        setWithheld((before) => new Set([...before, ...add].filter((p) => !remove.includes(p))));
      };
      // A no counts at once; a yes only when it has arrived.
      changeWithheld(
        changes.filter(([, granted]) => !granted).map(([id]) => id),
        [],
      );
      setPending((n) => n + 1);
      saves.current++;
      running.current++;
      try {
        const results = await Promise.allSettled(
          changes.map(async ([id, granted]) => {
            const state = await client.record(id, granted ? 'granted' : 'withdrawn', meta);
            if (state === undefined || decisionOf(state, id) !== granted)
              throw new ConsentRequestError('Consent service did not confirm the decision');
          }),
        );
        const after = {
          ...latest.current,
          ...Object.fromEntries(
            changes.map(([id, granted], i) => [
              id,
              results[i]?.status === 'fulfilled' ? granted : previous[id],
            ]),
          ),
        };
        latest.current = after;
        setConsents(after);
        const arrived = changes.filter((_, i) => results[i]?.status === 'fulfilled');
        changeWithheld(
          [],
          arrived.map(([id]) => id),
        );
        const failed = results.filter((r) => r.status === 'rejected');
        // Replaced by a newer choice of the visitor in another tab: that one counts, nobody did wrong.
        const real = failed.find((r) => !(r.reason instanceof ConsentSupersededError));
        if (real !== undefined) throw real.reason;
        if (failed.length > 0) {
          loadAgain.current = true;
          return;
        }
        setError(undefined);
        await client.saved?.(
          Object.fromEntries(purposes.filter((p) => !p.required).map((p) => [p.id, after[p.id]])),
          meta,
        );
      } catch (e) {
        const problem = e instanceof Error ? e : new Error('Failed to save consent');
        unsure.current = true;
        setError(problem);
        setSaveFailed(true);
        // The visitor has to see it, also when a control of the site started the save. In the
        // settings every button repeats it.
        opener.current ??= document.activeElement;
        setSettingsOpen(true);
        throw problem;
      } finally {
        saves.current++;
        running.current--;
        setPending((n) => n - 1);
        readAway();
        if (loadAgain.current && running.current === 0) {
          loadAgain.current = false;
          void refresh();
        }
      }
    },
    [client, purposes, policyVersion, source, refresh, readAway],
  );

  const openSettings = useCallback(() => {
    opener.current = document.activeElement;
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSaveFailed(false);
  }, []);
  const placeButton = useCallback(() => {
    setPlacedButtons((n) => n + 1);
    return () => {
      setPlacedButtons((n) => n - 1);
    };
  }, []);

  const value = useMemo<UseConsentResult>(() => {
    const list = (p: string | readonly string[]): readonly string[] =>
      typeof p === 'string' ? [p] : p;
    const optional = purposes.filter((p) => !p.required).map((p) => p.id);
    return {
      status,
      error,
      purposes,
      consents,
      // Asked of the client each time: a no of another tab counts also when no news of it came.
      isGranted: (purpose) =>
        consents[purpose] === true &&
        !withheld.has(purpose) &&
        !(client.withdrawing?.() ?? away).includes(purpose) &&
        client.refused?.().includes(purpose) !== true,
      unsaved: purposes
        .filter((p) => (withheld.has(p.id) || away.includes(p.id)) && consents[p.id] === true)
        .map((p) => p.id),
      needsDecision: status === 'ready' && optional.some((id) => consents[id] === undefined),
      pending: pending > 0,
      grant: (p) => save(Object.fromEntries(list(p).map((id) => [id, true]))),
      withdraw: (p) => save(Object.fromEntries(list(p).map((id) => [id, false]))),
      acceptAll: () => save(Object.fromEntries(optional.map((id) => [id, true]))),
      rejectAll: () => save(Object.fromEntries(optional.map((id) => [id, false]))),
      save,
      refresh,
      settingsOpen,
      openSettings,
      closeSettings,
    };
  }, [
    client,
    status,
    error,
    purposes,
    consents,
    withheld,
    away,
    pending,
    save,
    refresh,
    settingsOpen,
    openSettings,
    closeSettings,
  ]);

  const ui = useMemo<ConsentUi>(
    () => ({
      texts: { ...consentTexts(language), ...texts },
      language,
      buttonPlaced: placedButtons > 0,
      placeButton,
      opener,
      saveFailed,
      keptAway: away.length > 0,
    }),
    [language, texts, placedButtons, placeButton, saveFailed, away],
  );

  return (
    <ConsentContext.Provider value={value}>
      <ConsentUiContext.Provider value={ui}>{children}</ConsentUiContext.Provider>
    </ConsentContext.Provider>
  );
}

/** Read and change the visitor's consent. Must be used inside `<ConsentProvider>`. */
export function useConsent(): UseConsentResult {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error('useConsent must be used inside <ConsentProvider>');
  return ctx;
}

export function useConsentUi(): ConsentUi {
  const ui = useContext(ConsentUiContext);
  if (!ui) throw new Error('This component must be used inside <ConsentProvider>');
  return ui;
}
