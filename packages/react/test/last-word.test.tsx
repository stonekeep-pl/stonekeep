// @vitest-environment jsdom
/**
 * One question: is `isGranted()` ever true although the visitor's last word in this browser was no?
 * Asked with a browser clock that is wrong, a visitor the backend knows by a session, and a list in the
 * storage that cannot be read.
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
const WAY = `${KEY}.choices`;
const OLD = '0f6f2c1e-6a53-4c0f-9d0c-3f1c6f5d2b7a';
const META = { source: 'banner' };
const PURPOSES = [
  { id: 'analytics', label: 'Analytics' },
  { id: 'marketing', label: 'Marketing' },
];
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** A moment of the backend's own clock. */
const T0 = Date.parse('2026-06-01T10:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
type Purposes = Record<string, { granted: boolean; since?: string }>;

/** What the backend has, per visitor id or per person of a session. */
let ledger: Record<string, Purposes>;
/** The person the backend knows by its own cookie; nothing of it is in the request. */
let session: string | undefined;
/** The clock of the backend. The browser's may show anything. */
let serverClock: number;
/** Whether the backend says since when a decision stands. */
let stamps: boolean;
/** Like the ledger: a withdrawal whose moment is not after the grant is passed over. */
let orders: boolean;
let log: string[];
/** What was sent with each decision. */
let sent: { action: string; occurredAt: string }[];
beforeEach(() => {
  sent = [];
  ledger = {};
  session = undefined;
  serverClock = T0 + 5 * HOUR;
  stamps = true;
  orders = false;
  log = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const shown = (own: Purposes | undefined): Purposes =>
  Object.fromEntries(
    Object.entries(own ?? {}).map(([p, v]) => [
      p,
      stamps && v.since !== undefined
        ? { granted: v.granted, since: v.since }
        : { granted: v.granted },
    ]),
  );

interface Net {
  get: ((right: Response) => Promise<Response>) | undefined;
  post: ((answer: () => Response, action: string) => Promise<Response>) | undefined;
  fetch: typeof fetch;
}
function network(): Net {
  const respond = (init: RequestInit): Promise<Response> => {
    const id = new Headers(init.headers).get(ANONYMOUS_ID_HEADER);
    const who = id ?? session;
    if (init.method === 'GET') {
      log.push(`GET ${id ?? '-'}`);
      const right = json({ purposes: shown(who === undefined ? undefined : ledger[who]) });
      return net.get?.(right) ?? Promise.resolve(right);
    }
    if (typeof init.body !== 'string') throw new Error('the request has no text');
    const { purpose, action, occurredAt } = JSON.parse(init.body) as {
      purpose: string;
      action: string;
      occurredAt: string;
    };
    sent.push({ action, occurredAt });
    log.push(`${action} ${purpose} ${id ?? '-'}`);
    const answer = (): Response => {
      if (who === undefined) return json({ error: 'unknown visitor' }, 400);
      const standing = ledger[who]?.[purpose];
      if (
        orders &&
        action === 'withdrawn' &&
        standing?.granted === true &&
        standing.since !== undefined &&
        Date.parse(occurredAt) <= Date.parse(standing.since)
      )
        return json({ purposes: shown(ledger[who]) });
      serverClock += MINUTE;
      const own = {
        ...ledger[who],
        [purpose]: { granted: action === 'granted', since: iso(serverClock) },
      };
      ledger[who] = own;
      return json({ purposes: shown(own) });
    };
    return net.post?.(answer, action) ?? Promise.resolve(answer());
  };
  const net: Net = {
    get: undefined,
    post: undefined,
    fetch: (_url, init = {}) => respond(init),
  };
  return net;
}
const down = (net: Net): Net => {
  net.post = () => Promise.reject(new TypeError('Failed to fetch'));
  return net;
};
const granted = (who: string) =>
  Object.entries(ledger[who] ?? {})
    .filter(([, v]) => v.granted)
    .map(([p]) => p);
const posts = () => log.filter((l) => !l.startsWith('GET'));
/** Purposes with a no in the storage that the backend has not confirmed. */
const waiting = () =>
  (
    JSON.parse(localStorage.getItem(WAY) ?? '[]') as {
      purpose?: string;
      granted?: boolean;
      confirmed?: boolean;
    }[]
  )
    .filter((c) => c.granted === false && c.confirmed === false)
    .map((c) => c.purpose);

let seen: UseConsentResult;
const Probe = () => {
  seen = useConsent();
  return null;
};
type Kind = 'id' | 'session' | 'session of an anonymous client';
const clientOf = (net: Net, kind: Kind = 'id'): ConsentClient =>
  createConsentClient({
    endpoint: '/c',
    fetch: net.fetch,
    ...(kind === 'session' ? {} : { anonymousId: true }),
  });
/** One page of the shop. */
const open = (net: Net, kind: Kind = 'id') =>
  render(
    <ConsentProvider endpoint="/c" purposes={PURPOSES} client={clientOf(net, kind)}>
      <ConsentBanner />
      <Probe />
    </ConsentProvider>,
  );
const ready = () =>
  waitFor(() => {
    expect(seen.status).toBe('ready');
  });
const both = (since: number): Purposes => ({
  analytics: { granted: true, since: iso(since) },
  marketing: { granted: true, since: iso(since) },
});
/** The visitor says no to analytics while the backend cannot be reached, and leaves the page. */
async function refusedOffline(kind: Kind = 'id'): Promise<void> {
  const net = network();
  const page = open(net, kind);
  await ready();
  expect(seen.isGranted('analytics')).toBe(true);
  down(net);
  await act(async () => {
    await expect(seen.withdraw('analytics')).rejects.toThrow();
  });
  expect(seen.isGranted('analytics')).toBe(false);
  page.unmount();
}
const browserClock = (ms: number): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ms);
};

describe('the clock of the browser decides nothing', () => {
  beforeEach(() => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
  });

  it('an hour behind: the no that did not arrive stands on the next page and is sent again', async () => {
    // ten minutes after the consent, but this clock shows fifty minutes before it
    browserClock(T0 + 10 * MINUTE - HOUR);
    await refusedOffline();
    log.length = 0;
    open(down(network()));
    await ready();
    expect(seen.isGranted('analytics')).toBe(false);
    expect(seen.isGranted('marketing')).toBe(true);
    expect(seen.unsaved).toEqual(['analytics']);
    expect(posts()).toEqual([`withdrawn analytics ${OLD}`]);
    cleanup();
    open(network());
    await ready();
    expect(granted(OLD)).toEqual(['marketing']);
    expect(seen.consents.analytics).toBe(false);
    expect(waiting()).toEqual([]);
  });

  it('an hour ahead: a later yes at the backend ends the no, and nothing is sent over it', async () => {
    browserClock(T0 + 10 * MINUTE + HOUR);
    await refusedOffline();
    // given again on another way twenty minutes after the first one, by the clock of the backend
    ledger[OLD] = { ...ledger[OLD], analytics: { granted: true, since: iso(T0 + 20 * MINUTE) } };
    log.length = 0;
    open(network());
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    expect(posts()).toEqual([]);
    expect(waiting()).toEqual([]);
    expect(granted(OLD)).toEqual(['analytics', 'marketing']);
  });

  it.each([-HOUR, 0, HOUR])(
    'whatever the clock shows (%i ms off), the same grant is the one that was taken back',
    async (off) => {
      browserClock(T0 + 10 * MINUTE + off);
      await refusedOffline();
      browserClock(T0 + 30 * MINUTE - off); // and the clock was set meanwhile
      open(down(network()));
      await ready();
      expect(seen.isGranted('analytics')).toBe(false);
      expect(waiting()).toEqual(['analytics']);
    },
  );

  it.each([
    ['fifty minutes behind', -50 * MINUTE],
    ['a year behind', -365 * 24 * HOUR],
  ])(
    'a clock %s: the no is sent as later than the grant it takes back, so a backend that orders by the moment accepts it',
    async (_name, off) => {
      browserClock(T0 + off);
      open(network());
      await ready();
      await act(() => seen.withdraw('analytics'));
      expect(sent.map((s) => s.action)).toEqual(['withdrawn']);
      expect(Date.parse(sent[0]?.occurredAt ?? '')).toBeGreaterThan(T0);
      // and the same when it is sent again from the next page
      localStorage.clear();
      localStorage.setItem(KEY, OLD);
      ledger[OLD] = both(T0);
      sent.length = 0;
      await refusedOffline();
      open(network());
      await ready();
      expect(sent.map((s) => Date.parse(s.occurredAt) > T0)).toEqual([true, true]);
      expect(granted(OLD)).toEqual(['marketing']);
    },
  );

  it('a clock that is right: the no carries the moment of the click', async () => {
    browserClock(T0 + 10 * MINUTE);
    open(network());
    await ready();
    await act(() => seen.withdraw('analytics'));
    expect(sent).toEqual([{ action: 'withdrawn', occurredAt: iso(T0 + 10 * MINUTE) }]);
  });

  it('a yes of another tab that this page has not read is the grant a later no takes back', async () => {
    const net = network();
    open(net);
    await ready();
    // another tab withdraws and consents again; this page does not hear of it
    const other = clientOf(network());
    await other.record('analytics', 'withdrawn', META);
    await other.record('analytics', 'granted', META);
    down(net);
    await act(async () => {
      await expect(seen.withdraw('analytics')).rejects.toThrow();
    });
    cleanup();
    open(down(network()));
    await ready();
    expect(seen.isGranted('analytics')).toBe(false); // the grant is later than the one this page read
    expect(waiting()).toEqual(['analytics']);
  });
});

describe.each<Kind>(['session', 'session of an anonymous client'])(
  'a visitor the backend knows by a %s',
  (kind) => {
    beforeEach(() => {
      session = 'person-a';
      ledger['person-a'] = both(T0);
    });

    it('a no that did not arrive holds on the next page, is sent again, and names nobody', async () => {
      await refusedOffline(kind);
      const kept = Object.entries(localStorage)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join('\n');
      expect(kept).not.toContain('person');
      expect(Object.keys(localStorage)).toEqual([WAY]);
      log.length = 0;
      open(down(network()), kind);
      await ready();
      expect(seen.isGranted('analytics')).toBe(false);
      expect(seen.isGranted('marketing')).toBe(true);
      expect(seen.unsaved).toEqual(['analytics']);
      expect(posts()).toEqual(['withdrawn analytics -']);
      expect(screen.getByRole('button', { name: /withdrawal not saved yet/ })).toBeTruthy();
      cleanup();
      open(network(), kind);
      await ready();
      expect(granted('person-a')).toEqual(['marketing']);
      expect(seen.consents.analytics).toBe(false);
      expect(seen.unsaved).toEqual([]);
      expect(localStorage).toHaveLength(0);
    });

    it.each([
      ['later', T0 + HOUR],
      ['earlier', T0 - HOUR],
    ])(
      'another person with a grant %s is neither withheld nor withdrawn, and the no waits for the first one',
      async (_name, since) => {
        await refusedOffline(kind);
        session = 'person-b';
        ledger['person-b'] = both(since);
        log.length = 0;
        open(network(), kind);
        await ready();
        expect(seen.isGranted('analytics')).toBe(true);
        expect(seen.unsaved).toEqual([]);
        expect(posts()).toEqual([]);
        cleanup();
        // the first one comes back to this browser
        session = 'person-a';
        open(down(network()), kind);
        await ready();
        expect(seen.isGranted('analytics')).toBe(false);
        cleanup();
        open(network(), kind);
        await ready();
        expect(granted('person-a')).toEqual(['marketing']);
        expect(granted('person-b')).toEqual(['analytics', 'marketing']);
      },
    );

    it('a newer yes of the same person on another device ends the no here', async () => {
      await refusedOffline(kind);
      ledger['person-a'] = {
        ...ledger['person-a'],
        analytics: { granted: true, since: iso(T0 + 2 * HOUR) },
      };
      log.length = 0;
      open(network(), kind);
      await ready();
      expect(seen.isGranted('analytics')).toBe(true);
      expect(posts()).toEqual([]);
    });

    it('a backend that gives no time: nothing is granted in doubt, and nothing is sent without a click', async () => {
      stamps = false;
      await refusedOffline(kind);
      log.length = 0;
      const user = userEvent.setup();
      open(network(), kind);
      await ready();
      expect(seen.isGranted('analytics')).toBe(false);
      expect(seen.isGranted('marketing')).toBe(true);
      expect(posts()).toEqual([]); // the grant may be somebody else's
      await user.click(screen.getByRole('button', { name: /withdrawal not saved yet/ }));
      await user.click(screen.getByRole('button', { name: 'Reject all' }));
      await waitFor(() => {
        expect(screen.queryByRole('region')).toBeNull();
      });
      expect(granted('person-a')).toEqual([]);
      expect(localStorage).toHaveLength(0);
    });

    it('a backend that gives no time: a yes of the visitor ends the doubt', async () => {
      stamps = false;
      await refusedOffline(kind);
      open(network(), kind);
      await ready();
      await act(() => seen.grant('analytics'));
      expect(seen.isGranted('analytics')).toBe(true);
      expect(localStorage).toHaveLength(0);
    });

    it('a no after news that this page could not read stands against whatever grant comes', async () => {
      const net = network();
      open(net, kind);
      await ready();
      // another tab of the same person withdrew and consented again; the question about it fails
      ledger['person-a'] = {
        ...ledger['person-a'],
        analytics: { granted: true, since: iso(T0 + HOUR) },
      };
      net.get = () => Promise.reject(new TypeError('Failed to fetch'));
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: `${KEY}.changed`, newValue: '1' }));
      });
      await waitFor(() => {
        expect(seen.status).toBe('error');
      });
      down(net);
      await act(async () => {
        await expect(seen.withdraw('analytics')).rejects.toThrow();
      });
      cleanup();
      open(network(), kind);
      await ready();
      expect(seen.isGranted('analytics')).toBe(false);
    });
  },
);

describe('a list in the storage that cannot be read', () => {
  const DAMAGED: [string, string][] = [
    ['no JSON', '[{"id":"0f6f2c1e'],
    ['an object', '{"analytics":false}'],
    ['a word', '"no"'],
    [
      'an item without order and confirmation',
      JSON.stringify([
        { id: OLD, purpose: 'analytics', granted: false, at: iso(T0), source: 'banner' },
      ]),
    ],
    [
      'one readable item beside one that is not',
      JSON.stringify([
        {
          id: OLD,
          purpose: 'marketing',
          granted: true,
          at: iso(T0),
          seq: T0,
          source: 'banner',
          confirmed: true,
        },
        null,
      ]),
    ],
  ];

  it.each(DAMAGED)(
    '%s: nothing optional is granted until the visitor chooses again',
    async (_name, raw) => {
      localStorage.setItem(KEY, OLD);
      ledger[OLD] = both(T0);
      localStorage.setItem(WAY, raw);
      open(network());
      await ready();
      expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
      expect(seen.needsDecision).toBe(true);
      expect(screen.getByRole('region')).toBeTruthy(); // the question is asked again
      expect(posts()).toEqual([]);
      cleanup();
      // the doubt does not end with the page that found it
      open(network());
      await ready();
      expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
      // one answer ends it for that purpose only
      await act(() => seen.grant('analytics'));
      expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([true, false]);
      cleanup();
      open(network());
      await ready();
      expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([true, false]);
      expect(seen.needsDecision).toBe(true);
      await act(() => seen.acceptAll());
      cleanup();
      open(network());
      await ready();
      expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([true, true]);
      expect(seen.needsDecision).toBe(false);
      const list = JSON.parse(localStorage.getItem(WAY) ?? 'null') as { purpose: string }[];
      expect(list.map((c) => c.purpose).sort()).toEqual(['analytics', 'marketing']);
    },
  );

  it('a no of the visitor is recorded, and then the doubt is over', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    localStorage.setItem(WAY, '{');
    const user = userEvent.setup();
    open(network());
    await ready();
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(granted(OLD)).toEqual([]);
    expect(localStorage.getItem(WAY)).toBeNull();
  });

  it('holds for a visitor known by a session too', async () => {
    session = 'person-a';
    ledger['person-a'] = both(T0);
    localStorage.setItem(WAY, 'null,');
    open(network(), 'session');
    await ready();
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
    expect(seen.needsDecision).toBe(true);
    await act(() => seen.save({ analytics: true, marketing: false }));
    cleanup();
    open(network(), 'session');
    await ready();
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([true, false]);
    expect(seen.needsDecision).toBe(false);
    expect(localStorage).toHaveLength(0);
  });
});

describe('what the real ledger and a second tab showed', () => {
  it('a no that knew no grant and that the backend passes over is asked again, and then arrives', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    orders = true;
    browserClock(T0 - 50 * MINUTE);
    // the page loads while the backend cannot be read, and the visitor says no
    const net = down(network());
    net.get = () => Promise.reject(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    open(net);
    await waitFor(() => {
      expect(seen.status).toBe('error');
    });
    await user.click(screen.getByRole('button', { name: 'Privacy settings' }));
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    await screen.findByRole('alert');
    cleanup();
    // the backend is back, takes the no as older than the grant and keeps the grant
    log.length = 0;
    open(network());
    await ready();
    expect(posts()).toHaveLength(2);
    expect(granted(OLD)).toEqual(['analytics', 'marketing']);
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
    expect(seen.needsDecision).toBe(true);
    cleanup();
    // not sent again on every page: the visitor is asked
    log.length = 0;
    open(network());
    await ready();
    expect(posts()).toEqual([]);
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(granted(OLD)).toEqual([]); // this no knows the grant
    cleanup();
    log.length = 0;
    open(network());
    await ready();
    expect(posts()).toEqual([]);
    expect(seen.needsDecision).toBe(false);
  });

  it('asked again after a no that was passed over, a yes of the visitor counts', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    orders = true;
    browserClock(T0 - 50 * MINUTE);
    const net = down(network());
    net.get = () => Promise.reject(new TypeError('Failed to fetch'));
    open(net);
    await waitFor(() => {
      expect(seen.status).toBe('error');
    });
    await act(async () => {
      await expect(seen.withdraw('analytics')).rejects.toThrow();
    });
    cleanup();
    open(network());
    await ready();
    expect(seen.needsDecision).toBe(true);
    expect(seen.isGranted('marketing')).toBe(true); // nobody said no to it
    await act(() => seen.grant('analytics'));
    cleanup();
    open(network());
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    expect(seen.needsDecision).toBe(false);
  });

  const noOfAnotherTab = (): void => {
    localStorage.setItem(
      WAY,
      JSON.stringify([
        {
          id: OLD,
          purpose: 'analytics',
          granted: false,
          at: iso(Date.now()),
          seq: Date.now(),
          source: 'banner',
          confirmed: false,
        },
      ]),
    );
  };

  it('a no of another tab counts when isGranted is asked, also without any news of it', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    open(network());
    await ready();
    expect(seen.isGranted('analytics')).toBe(true);
    noOfAnotherTab(); // and no `storage` event reaches this tab
    expect(seen.isGranted('analytics')).toBe(false);
    expect(seen.isGranted('marketing')).toBe(true);
  });

  it.each([
    ['the window gets the focus', () => window.dispatchEvent(new Event('focus'))],
    ['the tab is shown again', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('a no of another tab is shown when %s', async (_name, happens) => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    open(network());
    await ready();
    noOfAnotherTab();
    act(() => {
      happens();
    });
    expect(seen.unsaved).toEqual(['analytics']);
    expect(screen.getByRole('button', { name: /withdrawal not saved yet/ })).toBeTruthy();
  });
});

describe('a tab that gets no news of the other tab', () => {
  const focus = (): void => {
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
  };
  /** This tab shows the consent; the other tab knows the same grant. */
  async function twoTabs(): Promise<ConsentClient> {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    open(network());
    await ready();
    const other = clientOf(network());
    await other.load();
    log.length = 0;
    return other;
  }

  it('a no of the other tab that arrived counts at once, and is shown as saved after the focus', async () => {
    const other = await twoTabs();
    await other.record('analytics', 'withdrawn', META);
    expect(granted(OLD)).toEqual(['marketing']);
    expect(seen.isGranted('analytics')).toBe(false);
    expect(seen.isGranted('marketing')).toBe(true);
    focus();
    await waitFor(() => {
      expect(seen.consents.analytics).toBe(false);
    });
    expect(seen.unsaved).toEqual([]);
    expect(seen.needsDecision).toBe(false);
    expect(screen.getByRole('button', { name: 'Privacy settings' })).toBeTruthy();
    expect(posts()).toEqual([`withdrawn analytics ${OLD}`]); // nothing is sent a second time
  });

  it('a yes of the other tab after its no wins here too', async () => {
    const other = await twoTabs();
    await other.record('analytics', 'withdrawn', META);
    expect(seen.isGranted('analytics')).toBe(false);
    await other.record('analytics', 'granted', META);
    expect(seen.isGranted('analytics')).toBe(true);
    focus();
    await waitFor(() => {
      expect(log.filter((l) => l.startsWith('GET')).length).toBeLessThanOrEqual(1);
      expect(seen.isGranted('analytics')).toBe(true);
    });
    expect(granted(OLD)).toEqual(['analytics', 'marketing']);
  });

  it('a later yes of another device wins as soon as the backend shows it', async () => {
    const other = await twoTabs();
    await other.record('analytics', 'withdrawn', META);
    // given again elsewhere, later by the order of the backend
    ledger[OLD] = { ...ledger[OLD], analytics: { granted: true, since: iso(T0 + HOUR) } };
    log.length = 0;
    focus();
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(true);
    });
    expect(posts()).toEqual([]);
    expect(waiting()).toEqual([]);
  });

  it('in an ordinary state the focus asks nobody and nothing', async () => {
    await twoTabs();
    focus();
    await act(async () => {
      await Promise.resolve();
    });
    expect(log).toEqual([]);
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([true, true]);
    expect(seen.needsDecision).toBe(false);
  });
});

describe('smaller findings of the real browser', () => {
  it('a no that a yes of another tab overtook is over in this tab without a reload', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    const net = network();
    open(net);
    await ready();
    down(net);
    await act(async () => {
      await expect(seen.withdraw('analytics')).rejects.toThrow();
    });
    expect(seen.unsaved).toEqual(['analytics']);
    await clientOf(network()).record('analytics', 'granted', META); // the other tab
    net.post = undefined;
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: WAY, newValue: '[]' }));
    });
    // `isGranted` asks the browser each time; the words on the page follow when the backend has answered
    await waitFor(() => {
      expect(seen.isGranted('analytics')).toBe(true);
      expect(seen.unsaved).toEqual([]);
    });
    act(() => {
      seen.closeSettings();
    });
    expect(screen.getByRole('button', { name: 'Privacy settings' })).toBeTruthy();
  });

  it.each<[string, (action: string) => boolean]>([
    ['and the no of the same save arrives', (action) => action === 'granted'],
    ['and the no of the same save is refused too', () => true],
  ])('a first consent that the backend refuses leaves no id, %s', async (_name, refuses) => {
    const net = network();
    net.post = (answer, action) => Promise.resolve(refuses(action) ? json({}, 503) : answer());
    open(net);
    await ready();
    await act(async () => {
      await expect(seen.save({ analytics: false, marketing: true })).rejects.toThrow(/503/);
    });
    expect(posts().map((p) => p.split(' ')[0])).toEqual(['granted', 'withdrawn']);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(WAY)).toBeNull();
    expect(seen.isGranted('marketing')).toBe(false);
  });

  it('two first consents that the backend refuses leave no id either', async () => {
    const net = network();
    net.post = () => Promise.resolve(json({}, 503));
    open(net);
    await ready();
    await act(async () => {
      await expect(seen.acceptAll()).rejects.toThrow(/503/);
    });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(WAY)).toBeNull();
  });

  it('an id that carries a consent stays when a later consent is refused', async () => {
    const net = network();
    open(net);
    await ready();
    await act(() => seen.grant('analytics'));
    const id = localStorage.getItem(KEY);
    net.post = () => Promise.resolve(json({}, 503));
    await act(async () => {
      await expect(seen.grant('marketing')).rejects.toThrow(/503/);
    });
    expect(id).not.toBeNull();
    expect(localStorage.getItem(KEY)).toBe(id);
  });

  it('the settings button stays while the backend is down, and a no said then arrives later', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    const net = down(network());
    net.get = () => Promise.reject(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    open(net);
    await waitFor(() => {
      expect(seen.status).toBe('error');
    });
    await user.click(screen.getByRole('button', { name: 'Privacy settings' }));
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(waiting().sort()).toEqual(['analytics', 'marketing']);
    cleanup();
    open(network());
    await ready();
    expect(granted(OLD)).toEqual([]);
    expect([seen.isGranted('analytics'), seen.isGranted('marketing')]).toEqual([false, false]);
  });

  it('the settings button stays when the backend goes down after the page was ready', async () => {
    localStorage.setItem(KEY, OLD);
    ledger[OLD] = both(T0);
    const net = network();
    open(net);
    await ready();
    net.get = () => Promise.reject(new TypeError('Failed to fetch'));
    await act(async () => {
      await seen.refresh();
    });
    expect(seen.status).toBe('error');
    expect(screen.getByRole('button', { name: 'Privacy settings' })).toBeTruthy();
  });
});
