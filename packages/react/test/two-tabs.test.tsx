// @vitest-environment jsdom
/**
 * A withdrawal is shown as saved only when the backend confirmed it under the id that carries the
 * consent: with two tabs, late and outdated answers, errors and no network.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ANONYMOUS_ID_HEADER,
  ConsentBanner,
  ConsentProvider,
  createConsentClient,
  useConsent,
  type ConsentClient,
  type UseConsentResult,
} from '../src/index.js';

const KEY = 'stonekeep.consentId';
const OLD = '0f6f2c1e-6a53-4c0f-9d0c-3f1c6f5d2b7a';
const META = { source: 'banner' };
const PURPOSES = [
  { id: 'analytics', label: 'Analytics' },
  { id: 'marketing', label: 'Marketing' },
];
type Purposes = Record<string, { granted: boolean }>;

/** What the backend really has, per id, and every request it got. */
let ledger: Record<string, Purposes>;
let log: string[];
beforeEach(() => {
  ledger = {};
  log = [];
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** One tab's way to the backend. `get` and `post` may be replaced by something that goes wrong. */
interface Net {
  get: ((right: Response) => Promise<Response>) | undefined;
  post: ((answer: () => Response) => Promise<Response>) | undefined;
  fetch: typeof fetch;
}
function network(): Net {
  const respond = (init: RequestInit): Promise<Response> => {
    const id = new Headers(init.headers).get(ANONYMOUS_ID_HEADER);
    if (init.method === 'GET') {
      log.push(`GET ${id ?? '-'}`);
      const right = json({ purposes: copy(id === null ? {} : (ledger[id] ?? {})) });
      return net.get?.(right) ?? Promise.resolve(right);
    }
    if (typeof init.body !== 'string') throw new Error('the request has no text');
    const { purpose, action } = JSON.parse(init.body) as { purpose: string; action: string };
    log.push(`${action} ${purpose} ${id ?? '-'}`);
    const answer = (): Response => {
      if (id === null) return json({ error: 'unknown visitor' }, 400);
      const own = { ...ledger[id], [purpose]: { granted: action === 'granted' } };
      ledger[id] = own;
      return json({ purposes: copy(own) });
    };
    return net.post?.(answer) ?? Promise.resolve(answer());
  };
  const net: Net = {
    get: undefined,
    post: undefined,
    fetch: (_url, init = {}) => respond(init),
  };
  return net;
}
const tab = (net = network()): ConsentClient =>
  createConsentClient({ endpoint: '/c', anonymousId: true, fetch: net.fetch });
const granted = (id: string) =>
  Object.entries(ledger[id] ?? {})
    .filter(([, v]) => v.granted)
    .map(([p]) => p);
/** jsdom tells only other windows about the storage, as a browser does. */
const heard = (key: string | null, newValue: string | null = null) => {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
};
function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe('two clients with one storage', () => {
  it('a late answer without a decision does not take the id of the other tab away', async () => {
    localStorage.setItem(KEY, OLD);
    const slow = network();
    const { open, opened } = gate();
    slow.get = async (right) => (await opened, right);
    const loading = tab(slow).load(); // asked before the consent, answered after it
    const b = tab();
    await b.record('analytics', 'granted', META);
    open();
    await loading;
    expect(localStorage.getItem(KEY)).toBe(OLD);

    await b.record('analytics', 'withdrawn', META);
    expect(log.at(-1)).toBe(`withdrawn analytics ${OLD}`);
    expect(granted(OLD)).toEqual([]);
  });

  it('a withdrawal reaches the id of the consent also when it has gone from the storage', async () => {
    const b = tab();
    await b.load();
    await b.record('analytics', 'granted', META);
    const id = localStorage.getItem(KEY) ?? '';
    localStorage.clear();
    const state = await b.record('analytics', 'withdrawn', META);
    expect(state?.purposes.analytics?.granted).toBe(false);
    expect(granted(id)).toEqual([]);
  });

  it('an answer for an id that changed meanwhile is asked for again', async () => {
    const slow = network();
    const { open, opened } = gate();
    slow.get = async (right) => (await opened, right);
    const loading = tab(slow).load();
    await tab().record('marketing', 'granted', META);
    open();
    expect((await loading).purposes).toEqual({ marketing: { granted: true } });
  });

  it('a consent on its way while the other tab withdraws everything keeps its id', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true } };
    const a = tab();
    await a.load();
    const slow = network();
    const { open, opened } = gate();
    slow.post = async (answer) => (await opened, answer());
    const b = tab(slow);
    const granting = b.record('marketing', 'granted', META);
    await a.record('analytics', 'withdrawn', META);
    await a.saved?.({ analytics: false, marketing: false }, META); // it has not heard of the other yet
    open();
    await granting;
    expect(granted(OLD)).toEqual(['marketing']);
    expect(localStorage.getItem(KEY)).toBe(OLD);
    expect((await tab().load()).purposes.marketing?.granted).toBe(true);
  });

  it('does not forget the id when it hears of the other tab in time', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true } };
    const a = tab();
    const stop = a.onChange?.(() => undefined);
    await a.load();
    await a.record('analytics', 'withdrawn', META);
    const net = a.saved?.({ analytics: false, marketing: false }, META);
    heard(`${KEY}.changed`, '1');
    await net;
    expect(localStorage.getItem(KEY)).toBe(OLD);
    stop?.();
  });

  it('a note about a refusal never hides a consent that the backend has', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true } };
    localStorage.setItem(
      `${KEY}.refused`,
      JSON.stringify({ purposes: ['analytics'], since: new Date().toISOString().slice(0, 10) }),
    );
    expect((await tab().load()).purposes.analytics?.granted).toBe(true);
  });

  it('what the page only read is withdrawn by itself before the id goes', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: true } };
    const net = network();
    // an outdated copy: the consent to marketing is not in it yet
    net.get = () =>
      Promise.resolve(
        json({ purposes: { analytics: { granted: true }, marketing: { granted: false } } }),
      );
    const a = tab(net);
    await a.load();
    await a.record('analytics', 'withdrawn', META);
    await a.saved?.({ analytics: false, marketing: false }, META);
    expect(granted(OLD)).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps the id while a purpose is undecided here', async () => {
    localStorage.setItem(KEY, OLD);
    const a = tab();
    await a.load();
    await a.record('analytics', 'withdrawn', META);
    await a.saved?.({ analytics: false, marketing: undefined }, META);
    expect(localStorage.getItem(KEY)).toBe(OLD);
  });
});

describe('what counts as a confirmation', () => {
  it.each<[string, () => Response, boolean]>([
    ['204', () => new Response(null, { status: 204 }), true],
    ['the new state', () => json({ purposes: { analytics: { granted: false } } }), true],
    ['the old state', () => json({ purposes: { analytics: { granted: true } } }), false],
    ['a state without the purpose', () => json({ purposes: {} }), false],
    ['a page instead of an answer', () => new Response('<!doctype html>'), false],
    ['202, accepted for later', () => new Response(null, { status: 202 }), false],
  ])('%s', async (_name, answer, confirms) => {
    localStorage.setItem(KEY, OLD);
    const net = network();
    net.post = () => Promise.resolve(answer());
    const sent = tab(net).record('analytics', 'withdrawn', META);
    if (confirms) expect((await sent)?.purposes.analytics?.granted).toBe(false);
    else await expect(sent).rejects.toThrow(/did not confirm/);
  });
});

describe('what the visitor sees', () => {
  let seen: UseConsentResult;
  const Probe = () => {
    seen = useConsent();
    return null;
  };
  const page = (client: ConsentClient) =>
    render(
      <ConsentProvider endpoint="/c" purposes={PURPOSES} client={client}>
        <ConsentBanner />
        <Probe />
      </ConsentProvider>,
    );
  const ready = () =>
    waitFor(() => {
      expect(seen.status).toBe('ready');
    });
  const consented = () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: true } };
  };

  it.each<[string, (answer: () => Response) => Promise<Response>]>([
    ['without a network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['when the server fails', () => Promise.resolve(json({}, 503))],
    ['when the server confirms nothing', () => Promise.resolve(json({ ok: true }))],
  ])('a withdrawal %s is an error, and the same button repeats it', async (_name, broken) => {
    consented();
    const net = network();
    const user = userEvent.setup();
    page(tab(net));
    await ready();
    net.post = broken;
    await user.click(screen.getByRole('button', { name: 'Privacy settings' }));
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /withdrawal could not be saved. This page does not use the consent/,
    );
    expect(seen.consents).toEqual({ analytics: true, marketing: true }); // what the backend knows
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
    expect(localStorage.getItem(KEY)).toBe(OLD);

    net.post = undefined;
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(granted(OLD)).toEqual([]);
    expect(seen.consents).toEqual({ analytics: false, marketing: false });
  });

  it('a client that answers `undefined` has saved nothing, also for a control of the site', async () => {
    page({
      load: () =>
        Promise.resolve({
          purposes: { analytics: { granted: true }, marketing: { granted: false } },
        }),
      record: () => Promise.resolve(undefined),
    });
    await ready();
    await act(async () => {
      await expect(seen.withdraw('analytics')).rejects.toThrow(/did not confirm/);
    });
    expect(seen.consents.analytics).toBe(true);
    expect(seen.isGranted('analytics')).toBe(false); // the visitor said no
    expect(screen.getByRole('alert')).toBeTruthy(); // the settings open, with the buttons to repeat
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('of two withdrawals only the confirmed one is shown', async () => {
    consented();
    const net = network();
    page(tab(net));
    await ready();
    let n = 0;
    net.post = (answer) => Promise.resolve(++n === 1 ? answer() : json({}, 503));
    await act(async () => {
      await expect(seen.rejectAll()).rejects.toThrow(/503/);
    });
    expect(seen.consents).toEqual({ analytics: false, marketing: true });
    expect(seen.isGranted('marketing')).toBe(false);
    expect(seen.unsaved).toEqual(['marketing']);
    expect(granted(OLD)).toEqual(['marketing']);
  });

  it('an answer that comes after a newer choice does not replace it', async () => {
    localStorage.setItem(KEY, OLD);
    const net = network();
    const { open, opened } = gate();
    net.get = async (right) => (await opened, right);
    page(tab(net));
    await act(() => seen.grant('analytics')); // before the page knows anything
    net.get = undefined;
    await act(async () => {
      open();
      await opened;
    });
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    expect(localStorage.getItem(KEY)).toBe(OLD);
  });

  it('an outdated answer does not undo a choice of this page', async () => {
    localStorage.setItem(KEY, OLD);
    const net = network();
    page(tab(net));
    await ready();
    await act(() => seen.acceptAll());
    net.get = () => Promise.resolve(json({ purposes: { analytics: { granted: false } } }));
    await act(() => seen.refresh());
    expect(seen.consents).toEqual({ analytics: true, marketing: true });
    await act(() => seen.rejectAll());
    expect(granted(OLD)).toEqual([]);
  });

  it('hears of the other tab, and then leaves no withdrawal out as unchanged', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: false }, marketing: { granted: false } };
    const net = network();
    page(tab(net));
    await ready();
    expect(seen.needsDecision).toBe(false);
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: false } };
    act(() => {
      heard(`${KEY}.changed`, '1');
    });
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(true);
    });

    // and when the news does not come through: what is shown is in doubt, so everything is sent
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: true } };
    net.get = () => Promise.reject(new TypeError('Failed to fetch'));
    act(() => {
      heard(`${KEY}.changed`, '1');
    });
    await waitFor(() => {
      expect(seen.status).toBe('error');
    });
    await act(() => seen.rejectAll());
    expect(granted(OLD)).toEqual([]);
  });
});
