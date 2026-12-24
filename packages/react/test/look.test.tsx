// @vitest-environment jsdom
/**
 * What a person with a real browser found: the corner button lay over the bottom bar of a shop, and
 * the link to the privacy policy kept the blue of the browser on a dark banner (1.56:1).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConsentBanner,
  ConsentProvider,
  useConsentSettingsLink,
  type ConsentBannerProps,
  type ConsentClient,
} from '../src/index.js';

afterEach(cleanup);

const PURPOSES = [
  { id: 'necessary', label: 'Niezbędne', required: true },
  { id: 'analytics', label: 'Statystyka' },
];
const client = (decided: boolean, fail = false): ConsentClient => ({
  load: () => Promise.resolve({ purposes: decided ? { analytics: { granted: true } } : {} }),
  record: (purpose, action) =>
    fail
      ? Promise.reject(new Error('503'))
      : Promise.resolve({ purposes: { [purpose]: { granted: action === 'granted' } } }),
});
const page = (props: ConsentBannerProps, extra: ReactNode = null, decided = true, fail = false) =>
  render(
    <ConsentProvider endpoint="/c" purposes={PURPOSES} language="pl" client={client(decided, fail)}>
      <ConsentBanner privacyPolicyUrl="/polityka" {...props} />
      {extra}
    </ConsentProvider>,
  );
const settings = () => screen.findByRole('button', { name: 'Ustawienia prywatności' });

describe('the button after the choice', () => {
  it.each([
    [undefined, { insetInlineStart: '1rem', bottom: '1rem' }],
    ['bottom-right', { insetInlineEnd: '1rem', bottom: '1rem' }],
    ['top-left', { insetInlineStart: '1rem', top: '1rem' }],
    ['top-right', { insetInlineEnd: '1rem', top: '1rem' }],
  ] as const)('can stand in another corner: %s', async (corner, place) => {
    page(corner === undefined ? {} : { settingsButton: corner });
    const style = (await settings()).style;
    for (const [side, value] of Object.entries(place))
      expect(style.getPropertyValue(side.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))).toBe(
        value,
      );
    for (const side of ['top', 'bottom', 'inset-inline-start', 'inset-inline-end'])
      if (!Object.keys(place).some((k) => k.toLowerCase() === side.replaceAll('-', '')))
        expect(style.getPropertyValue(side)).toBe('');
  });

  it('gives way to a link of the shop, and the banner still promises the change', async () => {
    function Footer() {
      const open = useConsentSettingsLink();
      return (
        <footer>
          <a
            href="#prywatnosc"
            onClick={(e) => {
              e.preventDefault();
              open();
            }}
          >
            Cookies
          </a>
        </footer>
      );
    }
    const user = userEvent.setup();
    page({ settingsButton: false }, <Footer />, false);
    expect((await screen.findByRole('region')).textContent).toMatch(/W każdej chwili możesz/);
    await user.click(screen.getByRole('button', { name: 'Odrzucam wszystko' }));
    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
    expect(document.querySelector('[data-stonekeep-settings]')).toBeNull(); // nothing in a corner
    await user.click(screen.getByRole('link', { name: 'Cookies' }));
    expect(screen.getByRole('region')).toBeTruthy();
  });
});

/** Relative luminance and contrast ratio of WCAG 2.2. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = (hex.replace('#', '').match(/../g) ?? []).map((h) => {
    const v = parseInt(h, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

/**
 * The colour a browser gives an element: its inline `color`, with `var()` resolved against the
 * variables of the theme, `inherit` from its parent, and the colour of a browser where nothing is
 * set (blue for a link, black for text). jsdom keeps `var()` as text, so it is resolved here.
 */
function resolve(value: string, theme: Record<string, string>): string | undefined {
  const m = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value.trim());
  if (m === null) return value.trim();
  const own = theme[m[1] ?? ''];
  return own ?? (m[2] === undefined ? undefined : resolve(m[2], theme));
}
function colourOf(
  el: Element,
  theme: Record<string, string>,
  what: 'color' | 'background',
): string {
  for (let e: Element | null = el; e !== null; e = e.parentElement) {
    const raw = (e as HTMLElement).style.getPropertyValue(what);
    const value = raw === '' ? undefined : resolve(raw, theme);
    if (value !== undefined && !['inherit', 'transparent', 'currentcolor'].includes(value))
      return value;
    if (what === 'color' && raw === '' && e.tagName === 'A') return '#0000ee'; // a browser's link
  }
  return what === 'color' ? '#000000' : '#ffffff';
}

describe('colours', () => {
  const THEMES: Record<string, Record<string, string>> = {
    light: {},
    // the dark page of the probe: only background and text set, as a shop would do
    dark: { '--stonekeep-banner-bg': '#1f2937', '--stonekeep-banner-fg': '#f9fafb' },
    'dark with its own link and error colours': {
      '--stonekeep-banner-bg': '#1f2937',
      '--stonekeep-banner-fg': '#f9fafb',
      '--stonekeep-banner-link': '#93c5fd',
      '--stonekeep-banner-error': '#fca5a5',
    },
  };

  it.each(Object.entries(THEMES))(
    'every text of the banner reads at least 4.5:1 (%s)',
    async (_name, theme) => {
      const user = userEvent.setup();
      page({}, null, true, true);
      await user.click(await settings());
      await user.click(screen.getByRole('button', { name: 'Odrzucam wszystko' }));
      await screen.findByRole('alert');
      const banner = screen.getByRole('region');
      const texts = [
        screen.getByRole('link', { name: 'Polityka prywatności' }),
        screen.getByRole('alert'),
        banner.querySelector('h2'),
        ...screen.getAllByRole('button'),
        ...banner.querySelectorAll('label'),
      ].filter((e): e is HTMLElement => e !== null);
      expect(texts.length).toBeGreaterThan(6);
      for (const el of texts) {
        const ratio = contrast(colourOf(el, theme, 'color'), colourOf(el, theme, 'background'));
        expect(ratio, `${el.tagName} "${el.textContent}"`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('the test sees what the person saw: a link without a colour of its own', () => {
    const a = document.createElement('a');
    document.body.append(a);
    const box = document.createElement('section');
    box.style.background = 'var(--stonekeep-banner-bg, #ffffff)';
    box.append(a);
    document.body.append(box);
    expect(
      contrast(
        colourOf(a, THEMES.dark ?? {}, 'color'),
        colourOf(a, THEMES.dark ?? {}, 'background'),
      ),
    ).toBeLessThan(2);
  });
});
