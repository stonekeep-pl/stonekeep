/** Every text the components show, apart from the purposes, which the site writes itself. */
export interface ConsentTexts {
  title: string;
  description: string;
  /** Follows the description, but only where the site shows a button that opens the settings. */
  changeHint: string;
  privacyPolicy: string;
  acceptAll: string;
  rejectAll: string;
  customize: string;
  save: string;
  close: string;
  /** Name of the list of purposes, for a screen reader. */
  purposes: string;
  /** Stands after the name of a required purpose. */
  alwaysOn: string;
  saveFailed: string;
  /** Instead of `saveFailed` when a withdrawal did not arrive and holds in this page only. */
  withdrawalFailed: string;
  /** When the browser keeps the withdrawal and sends it again from the next page. */
  withdrawalPending: string;
  /** The button that opens the settings, while a withdrawal waits for the backend. */
  settingsUnsaved: string;
  /** The button that opens the settings again. */
  settings: string;
}

export const CONSENT_TEXTS_EN: ConsentTexts = {
  title: 'Your privacy choices',
  description: 'We use optional cookies and similar technologies only with your consent.',
  changeHint: 'You can change your choice at any time.',
  privacyPolicy: 'Privacy policy',
  acceptAll: 'Accept all',
  rejectAll: 'Reject all',
  customize: 'Customize',
  save: 'Save choices',
  close: 'Close',
  purposes: 'Consent purposes',
  alwaysOn: '(always on)',
  saveFailed: 'Your choice could not be saved. Please try again.',
  withdrawalFailed:
    'Your withdrawal could not be saved. This page does not use the consent any more; please try again so that it is recorded.',
  withdrawalPending:
    'Your withdrawal could not be saved yet. Neither this page nor the next ones in this browser use the consent; the withdrawal is sent again with the next page, or now with a button below.',
  settingsUnsaved: 'Privacy settings (withdrawal not saved yet)',
  settings: 'Privacy settings',
};

export const CONSENT_TEXTS_PL: ConsentTexts = {
  title: 'Twoja prywatność',
  description: 'Opcjonalnych plików cookie i podobnych technologii używamy tylko za Twoją zgodą.',
  changeHint: 'W każdej chwili możesz zmienić wybór albo wycofać zgodę.',
  privacyPolicy: 'Polityka prywatności',
  acceptAll: 'Zgadzam się na wszystko',
  rejectAll: 'Odrzucam wszystko',
  customize: 'Wybieram cele',
  save: 'Zapisz wybór',
  close: 'Zamknij',
  purposes: 'Cele, na które możesz się zgodzić',
  alwaysOn: '(zawsze włączone)',
  saveFailed: 'Nie udało się zapisać wyboru. Spróbuj jeszcze raz.',
  withdrawalFailed:
    'Nie udało się zapisać wycofania zgody. Ta strona już z niej nie korzysta; spróbuj jeszcze raz, żeby wycofanie zostało zapisane.',
  withdrawalPending:
    'Wycofania zgody nie udało się jeszcze zapisać. Ani ta, ani kolejne strony w tej przeglądarce z niej nie korzystają; wycofanie zostanie wysłane ponownie z następną stroną albo teraz, przyciskiem poniżej.',
  settingsUnsaved: 'Ustawienia prywatności (wycofanie jeszcze niezapisane)',
  settings: 'Ustawienia prywatności',
};

export const consentTexts = (language: string): ConsentTexts =>
  /^pl(?:-|$)/i.test(language) ? CONSENT_TEXTS_PL : CONSENT_TEXTS_EN;
