import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useConsent, useConsentUi } from './context.js';

export interface ConsentBannerProps {
  title?: string;
  description?: ReactNode;
  acceptLabel?: string;
  rejectLabel?: string;
  customizeLabel?: string;
  saveLabel?: string;
  privacyPolicyUrl?: string;
  /**
   * After the choice a small button stays in the corner and opens the settings again. It is left out
   * where the page has a `<ConsentSettingsButton>`. Set `false` when the site opens the settings in
   * another way: the text then no longer promises a change, so say in `description` how it is done.
   */
  settingsButton?: boolean;
  className?: string;
  /** Drop the built-in inline styles (style it yourself via className / data attributes). */
  unstyled?: boolean;
}

const styles = {
  root: {
    position: 'fixed',
    insetInline: '1rem',
    bottom: '1rem',
    maxWidth: '40rem',
    marginInline: 'auto',
    padding: '1.25rem',
    borderRadius: '0.75rem',
    background: 'var(--stonekeep-banner-bg, #ffffff)',
    color: 'var(--stonekeep-banner-fg, #111827)',
    boxShadow: '0 10px 30px rgba(0,0,0,.15)',
    font: 'inherit',
    zIndex: 2147483000,
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '1rem' },
  // Accept and reject get equal prominence.
  button: {
    flex: '1 1 auto',
    padding: '0.6rem 1rem',
    borderRadius: '0.5rem',
    border: '1px solid currentColor',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    font: 'inherit',
  },
  reopen: {
    position: 'fixed',
    insetInlineStart: '1rem',
    bottom: '1rem',
    padding: '0.4rem 0.8rem',
    borderRadius: '0.5rem',
    border: '1px solid currentColor',
    background: 'var(--stonekeep-banner-bg, #ffffff)',
    color: 'var(--stonekeep-banner-fg, #111827)',
    cursor: 'pointer',
    font: 'inherit',
    zIndex: 2147483000,
  },
  list: { listStyle: 'none', padding: 0, margin: '1rem 0 0', display: 'grid', gap: '0.5rem' },
} satisfies Record<string, CSSProperties>;

/**
 * The question about consent, and later the settings. It is shown while an optional purpose has no
 * decision, or when the visitor opens it again. "Accept all" and "Reject all" are equally prominent.
 *
 * It is a labelled region and not a dialog: it does not block the page, so it takes no focus when
 * the page loads, traps none, and Escape does not answer the question. When the visitor opens it,
 * the focus moves into it, Escape closes it, and the focus goes back to where it came from.
 */
export function ConsentBanner(props: ConsentBannerProps): ReactNode {
  const { texts, language, buttonPlaced, opener, saveFailed } = useConsentUi();
  const {
    title = texts.title,
    description,
    acceptLabel = texts.acceptAll,
    rejectLabel = texts.rejectAll,
    customizeLabel = texts.customize,
    saveLabel = texts.save,
    privacyPolicyUrl,
    settingsButton = true,
    className,
    unstyled = false,
  } = props;
  const consent = useConsent();
  const { settingsOpen, closeSettings, needsDecision } = consent;
  const [customizing, setCustomizing] = useState(false);
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const titleId = useId();
  const descId = useId();
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);
  /** The focus was inside when the visitor finished, and would be lost with the banner. */
  const focusBack = useRef(false);

  // It stays until the answer of the server, so that an error finds the banner and the focus.
  const open = needsDecision || settingsOpen || saving;
  const ownButton = settingsButton && !buttonPlaced;
  const showList = customizing || (settingsOpen && !needsDecision);

  useEffect(() => {
    // After a failed save the focus is on the button that repeats it.
    if (settingsOpen && root.current?.contains(document.activeElement) !== true)
      heading.current?.focus();
  }, [settingsOpen]);
  useEffect(() => {
    if (customizing) list.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
  }, [customizing]);
  useEffect(() => {
    if (open) return;
    setCustomizing(false);
    setDraft({});
    if (!focusBack.current) return;
    focusBack.current = false;
    const from = opener.current;
    if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus();
    else reopen.current?.focus();
    opener.current = null;
  }, [open, opener]);

  const s = (style: CSSProperties): CSSProperties | undefined => (unstyled ? undefined : style);
  if (!open)
    return ownButton && consent.status === 'ready' && consent.purposes.some((p) => !p.required) ? (
      <button
        ref={reopen}
        type="button"
        lang={language}
        data-stonekeep-settings=""
        style={s(styles.reopen)}
        onClick={consent.openSettings}
      >
        {texts.settings}
      </button>
    ) : null;

  const optional = consent.purposes.filter((p) => !p.required);
  const leave = (): void => {
    focusBack.current = root.current?.contains(document.activeElement) === true;
    closeSettings();
  };
  const run = (action: () => Promise<void>) => () => {
    if (saving || consent.pending) return;
    setSaving(true);
    action()
      .then(leave)
      // Errors are surfaced through `consent.error`.
      .catch(() => undefined)
      .finally(() => {
        setSaving(false);
      });
  };
  // `aria-disabled` and not `disabled`, which would drop the focus while the choice is saved.
  const busy = saving || consent.pending;
  const isChosen = (id: string): boolean => draft[id] ?? consent.consents[id] ?? false;

  return (
    <section
      ref={root}
      lang={language}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className={className}
      data-stonekeep-banner=""
      style={s(styles.root)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && settingsOpen && !saving) leave();
      }}
    >
      <h2
        ref={heading}
        id={titleId}
        tabIndex={-1}
        style={s({ margin: 0, fontSize: '1.1rem', outline: 'none' })}
      >
        {title}
      </h2>
      <div id={descId} style={s({ marginTop: '0.5rem' })}>
        {description ?? (
          <>
            {texts.description}
            {settingsButton || buttonPlaced ? ` ${texts.changeHint}` : null}
          </>
        )}
        {privacyPolicyUrl ? (
          <>
            {' '}
            <a href={privacyPolicyUrl}>{texts.privacyPolicy}</a>
          </>
        ) : null}
      </div>

      {showList ? (
        <ul ref={list} style={s(styles.list)} aria-label={texts.purposes}>
          {consent.purposes.map((p) => (
            <li key={p.id}>
              <label style={s({ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' })}>
                <input
                  type="checkbox"
                  name={p.id}
                  checked={p.required === true || isChosen(p.id)}
                  disabled={p.required === true}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, [p.id]: e.target.checked }));
                  }}
                />
                <span>
                  <strong>{p.label}</strong>
                  {p.required ? ` ${texts.alwaysOn}` : null}
                  {p.description ? (
                    <span style={s({ display: 'block', opacity: 0.8 })}>{p.description}</span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}

      {saveFailed ? (
        <p
          role="alert"
          style={s({ color: 'var(--stonekeep-banner-error, #b91c1c)', margin: '0.75rem 0 0' })}
        >
          {texts.saveFailed}
        </p>
      ) : null}

      <div style={s(styles.actions)}>
        <button
          key="reject"
          type="button"
          style={s(styles.button)}
          aria-disabled={busy}
          onClick={run(() => consent.rejectAll())}
        >
          {rejectLabel}
        </button>
        {showList ? (
          <button
            key="save"
            type="button"
            style={s(styles.button)}
            aria-disabled={busy}
            onClick={run(() =>
              consent.save(Object.fromEntries(optional.map((p) => [p.id, isChosen(p.id)]))),
            )}
          >
            {saveLabel}
          </button>
        ) : (
          <button
            key="customize"
            type="button"
            style={s(styles.button)}
            onClick={() => {
              setCustomizing(true);
            }}
          >
            {customizeLabel}
          </button>
        )}
        <button
          key="accept"
          type="button"
          style={s(styles.button)}
          aria-disabled={busy}
          onClick={run(() => consent.acceptAll())}
        >
          {acceptLabel}
        </button>
        {settingsOpen && !needsDecision ? (
          <button key="close" type="button" style={s(styles.button)} onClick={leave}>
            {texts.close}
          </button>
        ) : null}
      </div>
    </section>
  );
}

export interface ConsentSettingsButtonProps {
  /** Default: the text `settings` in the language of the provider. */
  children?: ReactNode;
  className?: string;
}

/**
 * Opens the settings again, e.g. in the footer of every page. `<ConsentBanner>` must be on the page
 * too: it shows them, and leaves out its own button in the corner when this one is there.
 */
export function ConsentSettingsButton(props: ConsentSettingsButtonProps): ReactNode {
  const { openSettings } = useConsent();
  const { texts, language, placeButton } = useConsentUi();
  useEffect(placeButton, [placeButton]);
  return (
    <button
      type="button"
      className={props.className}
      data-stonekeep-settings=""
      {...(props.children === undefined ? { lang: language } : {})}
      onClick={openSettings}
    >
      {props.children ?? texts.settings}
    </button>
  );
}
