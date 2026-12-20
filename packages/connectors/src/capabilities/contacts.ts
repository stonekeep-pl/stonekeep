/**
 * Contact data of the providers that stand in the texts of this program, and whose they are. A text names
 * one only through this list: the check for personal data in a file for the panel knows exactly these.
 */
export const GETRESPONSE_PRIVACY = 'privacy@getresponse.com';

export const PROVIDER_CONTACTS: Readonly<Record<string, string>> = {
  [GETRESPONSE_PRIVACY]: 'adres obsługi GetResponse z instrukcji programu',
};
