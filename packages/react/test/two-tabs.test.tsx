// @vitest-environment jsdom
/**
 * A withdrawal is shown as saved only when the backend confirmed it under the id that carries the
 * consent: with two tabs, late and outdated answers, errors and no network.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
type Purposes = Record<string, { granted: boolean; since?: string }>;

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
      /could not be saved yet. Neither this page nor the next ones in this browser use the consent/,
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

describe('a withdrawal on its way', () => {
  const WAY = `${KEY}.choices`;
  /** Purposes with a no that the backend has not confirmed. */
  const waiting = () =>
    (
      JSON.parse(localStorage.getItem(WAY) ?? '[]') as {
        purpose: string;
        granted: boolean;
        confirmed: boolean;
      }[]
    )
      .filter((c) => !c.granted && !c.confirmed)
      .map((c) => c.purpose);
  let seen: UseConsentResult;
  const Probe = () => {
    seen = useConsent();
    return null;
  };
  /** One page of the shop: a provider with the banner and its own client. */
  const open = (net: Net) =>
    render(
      <ConsentProvider endpoint="/c" purposes={PURPOSES} client={tab(net)}>
        <ConsentBanner />
        <Probe />
      </ConsentProvider>,
    );
  const ready = () =>
    waitFor(() => {
      expect(seen.status).toBe('ready');
    });
  const down = (net: Net) => {
    net.post = () => Promise.reject(new TypeError('Failed to fetch'));
  };
  /**
   * The visitor says no to analytics while the backend cannot be reached, and leaves the page.
   * `since`: since when the backend says that the consent to analytics stands.
   */
  async function refusedOffline(since?: string): Promise<void> {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = {
      analytics: { granted: true, ...(since === undefined ? {} : { since }) },
      marketing: { granted: true },
    };
    const net = network();
    const page = open(net);
    await ready();
    down(net);
    await act(async () => {
      await expect(seen.withdraw('analytics')).rejects.toThrow();
    });
    page.unmount();
  }
  const posts = () => log.filter((l) => !l.startsWith('GET'));

  it('holds on the next page, and is sent again there without a click', async () => {
    await refusedOffline();
    expect(JSON.parse(localStorage.getItem(WAY) ?? '[]')).toEqual([
      expect.objectContaining({
        id: OLD,
        purpose: 'analytics',
        granted: false,
        source: 'banner',
        confirmed: false,
      }),
    ]);
    log.length = 0;
    open(network());
    await ready();
    expect(posts()).toEqual([`withdrawn analytics ${OLD}`]);
    expect(granted(OLD)).toEqual(['marketing']);
    expect(seen.consents.analytics).toBe(false);
    expect(seen.unsaved).toEqual([]);
    expect(waiting()).toEqual([]);
  });

  it('when it fails again: not granted, and the corner button says so, without the banner', async () => {
    await refusedOffline();
    const net = network();
    down(net);
    open(net);
    await ready();
    expect(seen.isGranted('analytics')).toBe(false);
    expect(seen.isGranted('marketing')).toBe(true);
    expect(seen.unsaved).toEqual(['analytics']);
    expect(screen.queryByRole('region')).toBeNull();
    const corner = screen.getByRole('button', { name: /withdrawal not saved yet/ });
    await userEvent.setup().click(corner);
    expect(screen.getByRole('region')).toBeTruthy(); // where the same buttons repeat it
    // and only once per page, also when the page asks the backend again
    await act(() => seen.refresh());
    expect(posts().filter((p) => p.startsWith('withdrawn'))).toHaveLength(2);
  });

  it('holds in the other tab at once', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true } };
    const net = network();
    open(net);
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    // another tab of the same browser keeps a no that has not arrived
    localStorage.setItem(
      WAY,
      JSON.stringify([
        {
          id: OLD,
          purpose: 'analytics',
          granted: false,
          at: new Date().toISOString(),
          seq: Date.now(),
          source: 'banner',
          confirmed: false,
        },
      ]),
    );
    down(net);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: WAY, newValue: '[]' }));
    });
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(false);
    });
  });

  it('gives way to a newer consent of the visitor', async () => {
    await refusedOffline();
    const net = network();
    down(net);
    open(net);
    await ready();
    net.post = undefined;
    await act(() => seen.grant('analytics'));
    expect(waiting()).toEqual([]);
    cleanup();
    log.length = 0;
    open(network());
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    expect(posts()).toEqual([]);
  });

  // The grant is recognised by the `since` that the backend itself gave, and two of them are compared
  // with each other. The clock of the browser is in none of these rows: it may be wrong by hours.
  const GIVEN = Date.parse('2026-06-01T10:00:00.000Z');
  const backendTime = (ms: number | undefined) =>
    ms === undefined ? undefined : new Date(ms).toISOString();
  it.each<[string, number | undefined, number | undefined, boolean]>([
    ['the grant that the no took back: the no stands', GIVEN, GIVEN, false],
    [
      'a grant an hour later than that one: a newer yes, the no is over',
      GIVEN,
      GIVEN + 3_600_000,
      true,
    ],
    ['a grant a minute later than that one: a newer yes too', GIVEN, GIVEN + 60_000, true],
    ['an older grant than that one: an old answer, the no stands', GIVEN, GIVEN - 3_600_000, false],
    ['a grant without a time: in doubt the no stands', undefined, undefined, false],
    [
      'a time where the no knew none: in doubt the no stands',
      undefined,
      Date.now() + 3_600_000,
      false,
    ],
    ['no time where the no knew one: in doubt the no stands', GIVEN, undefined, false],
  ])('the backend shows %s', async (_name, taken, shown, newer) => {
    await refusedOffline(backendTime(taken));
    const since = backendTime(shown);
    ledger[OLD] = {
      ...ledger[OLD],
      analytics: { granted: true, ...(since === undefined ? {} : { since }) },
    };
    const net = network();
    down(net);
    log.length = 0;
    open(net);
    await ready();
    expect(seen.isGranted('analytics')).toBe(newer);
    expect(posts()).toHaveLength(newer ? 0 : 1);
    expect(waiting()).toEqual(newer ? [] : ['analytics']);
  });

  it('goes when it belongs to another id', async () => {
    await refusedOffline();
    const other = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    localStorage.setItem(KEY, other);
    ledger[other] = { analytics: { granted: true } };
    log.length = 0;
    open(network());
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    expect(posts()).toEqual([]);
    expect(localStorage.getItem(WAY)).toBeNull();
  });

  it('without storage holds in this page only, and the message says no more', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: false } };
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    try {
      const net = network();
      const user = userEvent.setup();
      open(net);
      await ready();
      down(net);
      await user.click(screen.getByRole('button', { name: 'Privacy settings' }));
      await user.click(screen.getByRole('button', { name: 'Reject all' }));
      const alert = (await screen.findByRole('alert')).textContent;
      expect(alert).toMatch(/This page does not use the consent any more/);
      expect(alert).not.toMatch(/next/);
      expect(seen.isGranted('analytics')).toBe(false);
      cleanup();
      open(network());
      await ready();
      expect(seen.isGranted('analytics')).toBe(true); // the next page knows nothing of it
    } finally {
      setItem.mockRestore();
    }
  });

  it('two pages that send it again at once end in one state', async () => {
    await refusedOffline();
    log.length = 0;
    const [one, two] = await Promise.all([tab().load(), tab().load()]);
    // each page sends it at most once; whether the second still finds it depends on timing
    expect(posts().length).toBeGreaterThanOrEqual(1);
    expect(posts().length).toBeLessThanOrEqual(2);
    expect(new Set(posts())).toEqual(new Set([`withdrawn analytics ${OLD}`]));
    expect([one.purposes.analytics?.granted, two.purposes.analytics?.granted]).toEqual([
      false,
      false,
    ]);
    expect(granted(OLD)).toEqual(['marketing']);
    expect(waiting()).toEqual([]);
  });
});

describe('the last word of the visitor', () => {
  let seen: UseConsentResult;
  const Probe = () => {
    seen = useConsent();
    return null;
  };
  const open = (net: Net) =>
    render(
      <ConsentProvider endpoint="/c" purposes={PURPOSES} client={tab(net)}>
        <ConsentBanner />
        <Probe />
      </ConsentProvider>,
    );
  const ready = () =>
    waitFor(() => {
      expect(seen.status).toBe('ready');
    });
  const bodies: Record<string, unknown>[] = [];
  /** A network that also keeps what was sent. */
  const recording = (): Net => {
    const net = network();
    const plain = net.fetch;
    net.fetch = (url, init = {}) => {
      if (typeof init.body === 'string')
        bodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return plain(url, init);
    };
    return net;
  };
  beforeEach(() => {
    bodies.length = 0;
  });

  it('travels with each decision: the moment and an order that no tab repeats', async () => {
    const a = tab(recording());
    await a.load();
    await a.record('analytics', 'granted', META);
    await a.record('analytics', 'withdrawn', META);
    const [yes, no] = bodies;
    expect(Date.parse(String(yes?.occurredAt))).toBeLessThanOrEqual(Date.now());
    expect(Number(no?.sequence)).toBeGreaterThan(Number(yes?.sequence));
  });

  it('a yes that the backend applies after a newer no of another tab is undone', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: false } };
    const slow = network();
    const { open: answer, opened } = gate();
    // the backend applies the yes when its answer finally goes out, after the no
    slow.post = async (apply) => (await opened, apply());
    const one = tab(slow);
    const two = tab();
    await one.load();
    await two.load();
    const yes = one.record('analytics', 'granted', META);
    await two.record('analytics', 'withdrawn', META);
    answer();
    await expect(yes).rejects.toThrow(/newer choice/);
    expect(granted(OLD)).toEqual([]); // the visitor's last word
    expect((await tab().load()).purposes.analytics?.granted).toBe(false);
  });

  it('in the page: the slow yes shows no error and no consent', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: false }, marketing: { granted: false } };
    const slow = network();
    const { open: answer, opened } = gate();
    slow.post = async (apply) => (await opened, apply());
    open(slow);
    await ready();
    let saving: Promise<void> | undefined;
    act(() => {
      saving = seen.grant('analytics');
    });
    await tab().record('analytics', 'withdrawn', META); // another tab
    await act(async () => {
      answer();
      await saving;
    });
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(false);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(granted(OLD)).toEqual([]);
  });

  describe('without storage', () => {
    const blocked = () => {
      const spies = (['getItem', 'setItem', 'removeItem'] as const).map((m) =>
        vi.spyOn(Storage.prototype, m).mockImplementation(() => {
          throw new DOMException('denied', 'SecurityError');
        }),
      );
      return () => {
        for (const s of spies) s.mockRestore();
      };
    };

    it('a withdrawal after a consent of this page is sent, under the id of that consent', async () => {
      const restore = blocked();
      try {
        open(network());
        await ready();
        await act(() => seen.grant('analytics'));
        const id = log.find((l) => l.startsWith('granted'))?.split(' ')[2] ?? '';
        expect(id).toMatch(/^[0-9a-f-]{32,36}$/);
        await act(() => seen.withdraw('analytics'));
        expect(log.at(-1)).toBe(`withdrawn analytics ${id}`);
        expect(granted(id)).toEqual([]);
        expect(seen.isGranted('analytics')).toBe(false);
      } finally {
        restore();
      }
    });

    it('after a reload it asks the backend, and withdraws what a cookie of the backend knows', async () => {
      const net = network();
      // the backend knows this visitor by its own cookie, not by the id
      let cookie: Purposes = { analytics: { granted: true } };
      net.get = () => Promise.resolve(json({ purposes: copy(cookie) }));
      net.post = () => {
        cookie = { analytics: { granted: false } };
        return Promise.resolve(json({ purposes: copy(cookie) }));
      };
      const restore = blocked();
      try {
        open(net);
        await ready();
        expect(seen.isGranted('analytics')).toBe(true);
        await act(() => seen.withdraw('analytics'));
        expect(log.filter((l) => l.startsWith('withdrawn'))).toHaveLength(1);
        expect(cookie.analytics?.granted).toBe(false);
      } finally {
        restore();
      }
    });
  });

  it.each<[string, (apply: () => Response) => Promise<Response>, boolean]>([
    ['refused by the backend: the new id goes', () => Promise.resolve(json({}, 503)), false],
    [
      'without an answer: the backend may have it, so the id stays',
      () => Promise.reject(new TypeError('Failed to fetch')),
      true,
    ],
  ])('a first consent %s', async (_name, broken, stays) => {
    const net = network();
    net.post = broken;
    const a = tab(net);
    await a.load();
    await expect(a.record('analytics', 'granted', META)).rejects.toThrow();
    expect(localStorage.getItem(KEY) !== null).toBe(stays);
  });

  it('a no that failed in one tab stops the consent in the other at once', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = { analytics: { granted: true }, marketing: { granted: false } };
    const here = network();
    open(here);
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    const there = network();
    there.post = () => Promise.reject(new TypeError('Failed to fetch'));
    here.post = there.post; // this page cannot reach it either
    const other = tab(there);
    await other.load();
    await expect(other.record('analytics', 'withdrawn', META)).rejects.toThrow();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: `${KEY}.choices`, newValue: '[]' }));
    });
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(false);
    });
    expect(seen.unsaved).toEqual(['analytics']);
  });
});
