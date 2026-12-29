// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANONYMOUS_ID_HEADER,
  ConsentBanner,
  ConsentProvider,
  ConsentSettingsButton,
  CONSENT_TEXTS_EN,
  CONSENT_TEXTS_PL,
  useConsent,
  type ConsentTexts,
  type PurposeDefinition,
} from '../src/index.js';

const ENDPOINT = 'https://app.example.test/api/consent';
const PURPOSES: PurposeDefinition[] = [
  { id: 'necessary', label: 'Necessary', required: true },
  { id: 'analytics', label: 'Analytics', description: 'Anonymous usage statistics' },
  { id: 'marketing', label: 'Marketing' },
];

/** Generic backend: state per visitor, every POST recorded. */
const backend = {
  state: {} as Record<string, { granted: boolean; since: string }>,
  policyVersion: undefined as string | undefined,
  posts: [] as { body: Record<string, unknown>; headers: Headers; url: string }[],
  gets: [] as { url: string; headers: Headers }[],
  failPosts: false,
  latency: 0,
  /** Like a real one with `anonymousId`: without an id or a session it knows nobody. */
  needsId: false,
};

const server = setupServer(
  http.get(ENDPOINT, ({ request }) => {
    backend.gets.push({ url: request.url, headers: request.headers });
    const known = !backend.needsId || request.headers.has(ANONYMOUS_ID_HEADER);
    return HttpResponse.json({
      purposes: known ? backend.state : {},
      ...(backend.policyVersion ? { policyVersion: backend.policyVersion } : {}),
    });
  }),
  http.post(ENDPOINT, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    backend.posts.push({ body, headers: request.headers, url: request.url });
    if (backend.latency) await delay(backend.latency);
    if (backend.failPosts) return HttpResponse.json({ error: 'unavailable' }, { status: 503 });
    backend.state[String(body.purpose)] = {
      granted: body.action === 'granted',
      since: '2026-05-01T00:00:00Z',
    };
    return HttpResponse.json({ purposes: backend.state });
  }),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  backend.state = {};
  backend.policyVersion = undefined;
  backend.posts = [];
  backend.gets = [];
  backend.failPosts = false;
  backend.latency = 0;
  backend.needsId = false;
});

const wrapper =
  (extra: Partial<React.ComponentProps<typeof ConsentProvider>> = {}) =>
  ({ children }: { children: ReactNode }) => (
    <ConsentProvider endpoint={ENDPOINT} purposes={PURPOSES} policyVersion="2026-05" {...extra}>
      {children}
    </ConsentProvider>
  );

describe('useConsent', () => {
  it('loads the current decisions from the endpoint', async () => {
    backend.state = { analytics: { granted: true, since: '2026-01-01T00:00:00Z' } };
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    expect(result.current.status).toBe('loading');
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.consents).toEqual({
      necessary: true,
      analytics: true,
      marketing: undefined,
    });
    expect(result.current.isGranted('analytics')).toBe(true);
    expect(result.current.isGranted('marketing')).toBe(false);
    expect(result.current.needsDecision).toBe(true);
  });

  it('grant() records the decision with policy version and source, optimistically', async () => {
    backend.latency = 80;
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    let done: Promise<void> | undefined;
    act(() => {
      done = result.current.grant('marketing');
    });
    // Visible before the server answered.
    expect(result.current.isGranted('marketing')).toBe(true);
    expect(result.current.pending).toBe(true);
    await act(async () => {
      await done;
    });
    expect(result.current.pending).toBe(false);
    expect(backend.posts.map((p) => p.body)).toEqual([
      {
        purpose: 'marketing',
        action: 'granted',
        source: 'banner',
        policyVersion: '2026-05',
        // the moment and the order of the click, so that a late answer cannot replace a newer choice
        occurredAt: expect.any(String) as unknown,
        sequence: expect.any(Number) as unknown,
      },
    ]);
  });

  it('rolls back and exposes the error when saving fails', async () => {
    backend.failPosts = true;
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    await act(async () => {
      await expect(result.current.grant('analytics')).rejects.toThrow(/HTTP 503/);
    });
    expect(result.current.consents.analytics).toBeUndefined();
    expect(result.current.error?.message).toMatch(/HTTP 503/);
  });

  it('withdraw(), acceptAll() and rejectAll() only send changed, optional purposes', async () => {
    backend.state = { analytics: { granted: true, since: 'x' } };
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    await act(() => result.current.acceptAll());
    expect(backend.posts.map((p) => p.body.purpose)).toEqual(['marketing']); // analytics unchanged, necessary never sent
    await act(() => result.current.rejectAll());
    expect(backend.posts.slice(1).map((p) => [p.body.purpose, p.body.action])).toEqual([
      ['analytics', 'withdrawn'],
      ['marketing', 'withdrawn'],
    ]);
    await act(() => result.current.withdraw('analytics'));
    expect(backend.posts).toHaveLength(3); // already withdrawn: no request
  });

  it('asks again when the stored decisions belong to an older policy version', async () => {
    backend.state = {
      analytics: { granted: true, since: 'x' },
      marketing: { granted: false, since: 'x' },
    };
    backend.policyVersion = '2025-01';
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.needsDecision).toBe(true);
    expect(result.current.consents.analytics).toBeUndefined();
  });

  it('never puts a subject in the URL; a consenting anonymous visitor gets a random id header', async () => {
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper({ anonymousId: true }) });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    await act(() => result.current.grant('analytics'));
    await act(() => result.current.grant('marketing'));
    const ids = backend.posts.map((r) => r.headers.get(ANONYMOUS_ID_HEADER));
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(ids).size).toBe(1); // stable across requests
    expect([...backend.gets, ...backend.posts].every((r) => r.url === ENDPOINT)).toBe(true);
    expect(backend.posts[0]?.body).not.toHaveProperty('subject');
  });

  it('reports load failures', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json({}, { status: 500 })));
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.needsDecision).toBe(false);
  });

  it('throws outside a provider', () => {
    expect(() => renderHook(() => useConsent())).toThrow(/inside <ConsentProvider>/);
  });
});

describe('an anonymous visitor', () => {
  const ID = 'stonekeep.consentId';
  const visit = async () => {
    const hook = renderHook(() => useConsent(), { wrapper: wrapper({ anonymousId: true }) });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    return hook;
  };
  const sentIds = () =>
    [...backend.gets, ...backend.posts].map((r) => r.headers.get(ANONYMOUS_ID_HEADER));
  beforeEach(() => {
    backend.needsId = true;
  });

  it('leaves nothing behind before a choice: no id stored, none sent', async () => {
    const { result } = await visit();
    expect(result.current.needsDecision).toBe(true);
    expect(localStorage).toHaveLength(0);
    expect(sentIds()).toEqual([null]);
  });

  it('refuses without becoming recognisable, and is not asked again', async () => {
    const first = await visit();
    await act(() => first.result.current.rejectAll());
    expect(first.result.current.needsDecision).toBe(false);
    first.unmount();

    const { result } = await visit();
    expect(result.current.consents).toMatchObject({ analytics: false, marketing: false });
    expect(result.current.needsDecision).toBe(false);
    expect(backend.posts).toEqual([]);
    expect(sentIds()).toEqual([null, null]);
    // Only what everybody has who refused that day.
    expect(Object.keys(localStorage)).toEqual([`${ID}.refused`]);
    expect(JSON.parse(localStorage.getItem(`${ID}.refused`) ?? '')).toEqual({
      purposes: ['analytics', 'marketing'],
      since: new Date().toISOString().slice(0, 10),
      policyVersion: '2026-05',
    });
  });

  it('is asked again after a new policy version and after half a year', async () => {
    const refused = (since: string, policyVersion: string) => {
      localStorage.setItem(
        `${ID}.refused`,
        JSON.stringify({ purposes: ['analytics', 'marketing'], since, policyVersion }),
      );
    };
    const today = new Date().toISOString().slice(0, 10);
    for (const [since, version, asks] of [
      [today, '2026-05', false],
      [today, '2025-01', true],
      ['2020-01-01', '2026-05', true],
      ['kiedyś', '2026-05', true],
    ] as const) {
      refused(since, version);
      const { result, unmount } = await visit();
      expect(result.current.needsDecision, `${since} ${version}`).toBe(asks);
      unmount();
    }
  });

  it('gets an id with the first consent; the refusals of that moment share it', async () => {
    const first = await visit();
    await act(() => first.result.current.save({ analytics: false, marketing: true }));
    const id = localStorage.getItem(ID);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(backend.posts.map((p) => [p.body.purpose, p.body.action])).toEqual([
      ['marketing', 'granted'],
      ['analytics', 'withdrawn'],
    ]);
    expect(backend.posts.map((p) => p.headers.get(ANONYMOUS_ID_HEADER))).toEqual([id, id]);
    first.unmount();
    expect((await visit()).result.current.consents).toMatchObject({
      analytics: false,
      marketing: true,
    });
    expect(sentIds().filter((v) => v !== null)).toHaveLength(3);
  });

  it('withdraws under the id, which is then forgotten', async () => {
    const first = await visit();
    await act(() => first.result.current.acceptAll());
    const id = localStorage.getItem(ID);
    await act(() => first.result.current.rejectAll());
    expect(backend.posts.slice(2).map((p) => p.body.action)).toEqual(['withdrawn', 'withdrawn']);
    expect(backend.posts.slice(2).map((p) => p.headers.get(ANONYMOUS_ID_HEADER))).toEqual([id, id]);
    expect(localStorage.getItem(ID)).toBeNull();
    first.unmount();
    const { result } = await visit();
    expect(backend.gets[1]?.headers.get(ANONYMOUS_ID_HEADER)).toBeNull();
    expect(result.current.needsDecision).toBe(false);
  });

  it('keeps the id when the withdrawal did not arrive', async () => {
    const { result } = await visit();
    await act(() => result.current.acceptAll());
    backend.failPosts = true;
    await act(async () => {
      await expect(result.current.rejectAll()).rejects.toThrow(/HTTP 503/);
    });
    expect(localStorage.getItem(ID)).not.toBeNull();
    // the ledger still has the consent, but the visitor said no: this page stops using it
    expect(result.current.consents.analytics).toBe(true);
    expect(result.current.isGranted('analytics')).toBe(false);
    expect(result.current.unsaved).toEqual(['analytics', 'marketing']);
    backend.failPosts = false;
    await act(() => result.current.rejectAll());
    expect(result.current.unsaved).toEqual([]);
  });

  it('a later consent replaces the refusal kept in the browser', async () => {
    const first = await visit();
    await act(() => first.result.current.rejectAll());
    await act(() => first.result.current.grant('analytics'));
    first.unmount();
    expect((await visit()).result.current.consents).toMatchObject({
      analytics: true,
      marketing: false,
    });
  });

  it('withdraws at the server when a session, and not an id, identified the visitor', async () => {
    backend.needsId = false;
    backend.state = { analytics: { granted: true, since: 'x' } };
    const { result } = await visit();
    await act(() => result.current.rejectAll());
    expect(backend.posts.map((p) => p.body.action)).toEqual(['withdrawn', 'withdrawn']);
    expect(sentIds()).toEqual([null, null, null]);
    expect(localStorage).toHaveLength(0);
  });

  it('does not send an id that the SDK did not make', async () => {
    for (const made of ['aaaaaaaaaaaaaaaa', 'anna-kowalska-1990', '42']) {
      localStorage.setItem(ID, made);
      (await visit()).unmount();
    }
    expect(sentIds()).toEqual([null, null, null]);
  });

  it('keeps an id of 0.9.0: an answer without a decision is no proof that there is none', async () => {
    const old = '0f6f2c1e-6a53-4c0f-9d0c-3f1c6f5d2b7a';
    localStorage.setItem(ID, old);
    const { result } = await visit();
    expect(localStorage.getItem(ID)).toBe(old);
    await act(() => result.current.rejectAll()); // now the backend has confirmed each withdrawal
    expect(backend.posts.map((p) => [p.body.action, p.headers.get(ANONYMOUS_ID_HEADER)])).toEqual([
      ['withdrawn', old],
      ['withdrawn', old],
    ]);
    expect(localStorage.getItem(ID)).toBeNull();
  });

  it('can refuse without storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const { result } = await visit();
    await act(() => result.current.rejectAll());
    expect(result.current.needsDecision).toBe(false);
    expect(backend.posts).toEqual([]);
    setItem.mockRestore();
  });
});

describe('an answer of the server', () => {
  it.each([['yes'], ['false'], [1], [0], [null], [{}], [[]]])(
    'granted: %j is no decision, so the question stays',
    async (granted) => {
      backend.state = {
        analytics: { granted, since: 'x' } as never,
        marketing: { granted: false, since: 'x' },
      };
      const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
      await waitFor(() => {
        expect(result.current.status).toBe('ready');
      });
      expect(result.current.consents.analytics).toBeUndefined();
      expect(result.current.consents.marketing).toBe(false);
      expect(result.current.isGranted('analytics')).toBe(false);
      expect(result.current.needsDecision).toBe(true);
    },
  );

  it('a purpose that is not an object is no decision either', async () => {
    backend.state = { analytics: null as never, marketing: true as never };
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.needsDecision).toBe(true);
  });

  it('takes the policy version of a single decision when it has one', async () => {
    backend.policyVersion = '2026-05';
    backend.state = {
      analytics: { granted: true, since: 'x', policyVersion: '2025-01' } as never,
      marketing: { granted: true, since: 'x' },
    };
    const { result } = renderHook(() => useConsent(), { wrapper: wrapper() });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.consents).toMatchObject({ analytics: undefined, marketing: true });
  });
});

describe('changing the choice later', () => {
  const PROMISE = /change your choice at any time/;
  const page = (props: React.ComponentProps<typeof ConsentBanner> = {}, footer?: ReactNode) =>
    render(
      <ConsentProvider endpoint={ENDPOINT} purposes={PURPOSES}>
        <ConsentBanner {...props} />
        <main>
          <a href="/shop">Shop</a>
        </main>
        {footer}
      </ConsentProvider>,
    );
  const decided = (granted: boolean) => {
    backend.state = {
      analytics: { granted, since: 'x' },
      marketing: { granted, since: 'x' },
    };
  };

  it('the banner leaves a button, and withdrawing everything takes two clicks', async () => {
    const user = userEvent.setup();
    page();
    expect((await screen.findByRole('region')).textContent).toMatch(PROMISE);
    expect(screen.queryByRole('button', { name: 'Privacy settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Accept all' }));
    const settings = await screen.findByRole('button', { name: 'Privacy settings' });
    await user.click(settings);
    const box = screen.getByRole('checkbox', { name: /Analytics/ });
    expect((box as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(backend.state.analytics?.granted).toBe(false);
    expect(backend.state.marketing?.granted).toBe(false);
  });

  it('a button placed by the site replaces the one in the corner', async () => {
    decided(true);
    const user = userEvent.setup();
    page({}, <ConsentSettingsButton>Cookies</ConsentSettingsButton>);
    await waitFor(() => {
      expect(backend.gets).toHaveLength(1);
    });
    await user.click(await screen.findByRole('button', { name: 'Cookies' }));
    expect(screen.getByRole('region')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cookies']);
  });

  it('promises nothing when there is no button', async () => {
    page({ settingsButton: false });
    const banner = await screen.findByRole('region');
    expect(banner.textContent).toMatch(/only with your consent/);
    expect(banner.textContent).not.toMatch(PROMISE);
  });

  it('promises it again when the site placed its own button', async () => {
    page({ settingsButton: false }, <ConsentSettingsButton />);
    expect((await screen.findByRole('region')).textContent).toMatch(PROMISE);
  });
});

describe('focus and keyboard', () => {
  const page = () =>
    render(
      <ConsentProvider endpoint={ENDPOINT} purposes={PURPOSES}>
        <ConsentBanner />
        <a href="/shop">Shop</a>
      </ConsentProvider>,
    );
  const label = () => document.activeElement?.textContent;

  it('is a region that neither takes the focus nor blocks the page, and Escape is no answer', async () => {
    const user = userEvent.setup();
    page();
    const banner = await screen.findByRole('region', { name: 'Your privacy choices' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(banner.hasAttribute('aria-modal')).toBe(false);
    expect(document.activeElement).toBe(document.body);
    for (let i = 0; i < 4; i++) await user.tab();
    expect(label()).toBe('Shop'); // out of the banner, no trap
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /Analytics/ }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('region')).toBeTruthy();
    expect(backend.posts).toEqual([]);
  });

  it('opened by the visitor it takes the focus, Escape closes it and gives the focus back', async () => {
    const user = userEvent.setup();
    page();
    await user.click(await screen.findByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(label()).toBe('Privacy settings'); // not lost with the banner
    });
    await user.keyboard('{Enter}');
    expect(document.activeElement?.tagName).toBe('H2');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region')).toBeNull();
    expect(label()).toBe('Privacy settings');
    expect(backend.posts).toHaveLength(2);
  });

  it('keeps the banner and the focus while a save fails', async () => {
    backend.failPosts = true;
    backend.latency = 30;
    const user = userEvent.setup();
    page();
    const reject = await screen.findByRole('button', { name: 'Reject all' });
    await user.click(reject);
    expect(document.activeElement).toBe(reject);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(reject);
  });
});

describe('texts', () => {
  const page = (props: Partial<React.ComponentProps<typeof ConsentProvider>>) =>
    render(
      <ConsentProvider
        endpoint={ENDPOINT}
        purposes={[
          { id: 'necessary', label: 'Niezbędne', required: true },
          { id: 'analytics', label: 'Statystyka' },
        ]}
        {...props}
      >
        <ConsentBanner privacyPolicyUrl="/prywatnosc" />
      </ConsentProvider>,
    );

  it('are Polish from end to end, with the language set', async () => {
    backend.failPosts = true;
    const user = userEvent.setup();
    page({ language: 'pl' });
    const banner = await screen.findByRole('region', { name: 'Twoja prywatność' });
    expect(banner.lang).toBe('pl');
    await user.click(screen.getByRole('button', { name: 'Wybieram cele' }));
    await user.click(screen.getByRole('button', { name: 'Odrzucam wszystko' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nie udało się/);
    expect(screen.getByRole('link', { name: 'Polityka prywatności' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Cele, na które możesz się zgodzić' })).toBeTruthy();
    const english = new Set(Object.values(CONSENT_TEXTS_EN));
    for (const text of Object.values(CONSENT_TEXTS_PL)) expect(english.has(text)).toBe(false);
    for (const text of english) expect(banner.textContent).not.toContain(text);
  });

  it('can all be replaced', async () => {
    const texts = Object.fromEntries(
      Object.keys(CONSENT_TEXTS_EN).map((k) => [k, `<${k}>`]),
    ) as unknown as ConsentTexts;
    backend.failPosts = true;
    const user = userEvent.setup();
    page({ language: 'de', texts });
    const banner = await screen.findByRole('region', { name: '<title>' });
    expect(banner.lang).toBe('de');
    await user.click(screen.getByRole('button', { name: '<customize>' }));
    await user.click(screen.getByRole('button', { name: '<save>' }));
    await screen.findByText('<saveFailed>');
    for (const text of Object.values(CONSENT_TEXTS_EN))
      expect(banner.outerHTML).not.toContain(text);
  });
});

describe('<ConsentBanner>', () => {
  const renderBanner = () =>
    render(
      <ConsentProvider endpoint={ENDPOINT} purposes={PURPOSES} policyVersion="2026-05">
        <ConsentBanner privacyPolicyUrl="/privacy" />
      </ConsentProvider>,
    );

  it('shows a labelled region with equally prominent accept and reject buttons', async () => {
    renderBanner();
    const banner = await screen.findByRole('region', { name: 'Your privacy choices' });
    expect(within(banner).getByRole('button', { name: 'Accept all' })).toBeTruthy();
    expect(within(banner).getByRole('button', { name: 'Reject all' })).toBeTruthy();
    expect(within(banner).getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
  });

  it('Accept all records every optional purpose and hides the banner', async () => {
    const user = userEvent.setup();
    renderBanner();
    await user.click(await screen.findByRole('button', { name: 'Accept all' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(backend.posts.map((p) => [p.body.purpose, p.body.action])).toEqual([
      ['analytics', 'granted'],
      ['marketing', 'granted'],
    ]);
  });

  it('Customize lets the visitor choose per purpose; necessary stays locked on', async () => {
    const user = userEvent.setup();
    renderBanner();
    await user.click(await screen.findByRole('button', { name: 'Customize' }));
    const necessary = screen.getByRole('checkbox', { name: /Necessary/ });
    expect((necessary as HTMLInputElement).checked).toBe(true);
    expect((necessary as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: /Analytics/ }));
    await user.click(screen.getByRole('button', { name: 'Save choices' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(backend.state).toEqual({
      analytics: expect.objectContaining({ granted: true }) as unknown,
      marketing: expect.objectContaining({ granted: false }) as unknown,
    });
  });

  it('stays open with an error message when saving fails', async () => {
    backend.failPosts = true;
    const user = userEvent.setup();
    renderBanner();
    await user.click(await screen.findByRole('button', { name: 'Reject all' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be saved/);
    expect(screen.getByRole('region')).toBeTruthy();
  });

  it('does not render once every optional purpose is decided', async () => {
    backend.state = {
      analytics: { granted: false, since: 'x' },
      marketing: { granted: true, since: 'x' },
    };
    renderBanner();
    await waitFor(() => {
      expect(backend.gets).toHaveLength(1);
    });
    await act(async () => {
      await delay(10);
    });
    expect(screen.queryByRole('region')).toBeNull();
  });
});
