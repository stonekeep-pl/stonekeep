/**
 * Names of columns in a table of customers, as shops call them (collected by the cloud, 24.12.2026): which
 * of them hold a second number the customer is called by. No row is safe because of a name: a number that
 * is compared in the wrong place is walled off by its value (`keysFor`, `otherKeys`). The names decide
 * what is asked, and a real second number may never be passed over in silence.
 */
import { expect, it } from 'vitest';
import { keysFor, secondNumber } from '../src/engine/her-keys.js';

/** Something else: a group, a firm, a list, an address, another person. */
export const SOMETHING_ELSE = `
  customer_group_id grupa_klienta_id cg_id tier_id loyalty_tier_id poziom_lojalnosci_id segment_id
  segment_klienta_id typ_klienta_id kategoria_klienta_id membership_id plan_id subscription_plan_id risk_id
  company_id firma_id comp_id organization_id org_id tenant_id workspace_id team_id department_id
  website_id sales_channel_id kanal_sprzedazy_id default_channel_id warehouse_id magazyn_id price_list_id
  pricelist_id cennik_id pl_id price_level_id grupa_cenowa_id tax_class_id tax_group_id sales_rep_id
  salesperson_id account_manager_id handlowiec_id opiekun_id przedstawiciel_id sprzedawca_id rep_id sp_id
  referrer_id referred_by_id affiliate_id polecajacy_id partner_id reseller_id aff_id parent_id
  parent_customer_id konto_nadrzedne_id nadrzedny_id platnik_id payer_id address_id
  default_billing_address_id default_shipping_address_id billing_address_id shipping_address_id adres_id
  adres_dostawy_id adres_rozliczeniowy_id bill_addr_id ship_addr_id stage_id pipeline_id lead_source_id
  zrodlo_pozyskania_id campaign_id kampania_id payment_method_id default_payment_method_id
  forma_platnosci_id shipping_method_id sposob_dostawy_id cart_id last_order_id avatar_id image_id cntry_id
  group_id grupa_id store_id shop_id sklep_id channel_id status_id source_id oddzial_id branch_id
  country_id kraj_id region_id wojewodztwo_id state_id province_id lang_id language_id jezyk_id locale_id
  currency_id waluta_id gender_id id_default_group id_customer_group id_grupy id_company id_firmy
  id_country id_kraju id_lang id_jezyka id_currency id_waluty id_shop id_shop_group id_cennika id_handlowca
  id_opiekuna id_polecajacego id_adresu id_risk id_gender grp cust_grp group grupa firma company firm org
  kraj country lang curr referred_by ref_by default_billing default_shipping def_bill def_ship
`
  .trim()
  .split(/\s+/);

/** A number of the customer herself at another system, on a card, in an old shop. */
export const SECOND_NUMBERS = `
  kod_klienta nr_konta_klienta symbol_kontrahenta kod_kontrahenta nr_kontrahenta id_kontrahenta id_subiekt
  id_w_erp id_zewnetrzny identyfikator_zewnetrzny external_ref external_reference id_importu id_migracji
  reference ref numer_karty nr_karty nr_karty_stalego_klienta barcode kod_kreskowy login username handle
  user_login allegro_login customer_number customer_no customer_code customer_nr account_number account_no
  client_number client_no user_number numer_klienta nr_klienta klient_nr klient_kod external_id ext_id
  external_customer_id zewnetrzny_id legacy_id old_id legacy_customer_id stary_id poprzedni_id import_id
  migration_id source_customer_id erp_id erp_code erp_customer_id crm_id crm_contact_id hubspot_id
  salesforce_id sf_id accounting_id accounting_number symfonia_id optima_id subiekt_id enova_id wfirma_id
  fakturownia_id ifirma_id comarch_id sage_id xero_id quickbooks_id sap_id sap_number navision_id
  debtor_number stripe_customer_id stripe_id paypal_payer_id braintree_id przelewy24_id payu_id shopify_id
  shopify_customer_id woo_id woocommerce_id presta_id magento_id baselinker_id id_baselinker allegro_id
  id_allegro ebay_id amazon_id google_id facebook_id apple_id oauth_id sso_id auth0_id firebase_uid
  keycloak_id uuid guid public_id global_id customer_uuid user_uuid loyalty_card_number loyalty_number
  card_number card_no member_number membership_number numer_czlonkowski nr_legitymacji mailchimp_id
  klaviyo_id subscriber_id nr_abonenta numer_abonenta nr_umowy numer_ewidencyjny ref_no
`
  .trim()
  .split(/\s+/);

it('146 names of something else: none is a number of hers', () => {
  expect(SOMETHING_ELSE).toHaveLength(146);
  expect(SOMETHING_ELSE.filter((n) => secondNumber(n) !== 'none')).toEqual([]);
});

it('124 names of a second number: none is passed over, and only vague ones are asked about apart', () => {
  expect(SECOND_NUMBERS).toHaveLength(124);
  expect(SECOND_NUMBERS.filter((n) => secondNumber(n) === 'none')).toEqual([]);
  expect(SECOND_NUMBERS.filter((n) => secondNumber(n) === 'weak')).toEqual([
    'reference',
    'ref',
    'barcode',
    'handle',
    'source_customer_id',
  ]);
});

it.each([
  'nr_domu',
  'phone_no',
  'kod_pocztowy',
  'zip_code',
  'reset_code',
  'kod_rabatowy',
  'country_code',
])('%s is a number, but not of a person', (name) => expect(secondNumber(name)).toBe('none'));

it('a name that no list knows is asked about, unless the table allows the value once', () => {
  expect(secondNumber('xyz_id')).toBe('weak');
  expect(secondNumber('xyz_id', true)).toBe('strong');
  // Not where a table of that name is there: then it is a key to it.
  expect(secondNumber('xyz_id', true, ['xyzs'])).toBe('none');
});

it('a column is compared with one column of hers, never with all her numbers', () => {
  const hers = [
    { column: 'id', own: true as const },
    { column: 'stary_id' },
    { column: 'nr' },
    { column: 'crm_id' },
    { column: 'uuid' },
    { column: 'nr_karty' },
  ];
  const of = (column: string): string[] => keysFor(hers, column).map((k) => k.column);
  expect(of('klient_id')).toEqual(['id']);
  expect(of('id_klienta')).toEqual(['id']);
  expect(of('autor_id')).toEqual(['id']);
  expect(of('stary_id')).toEqual(['stary_id']);
  expect(of('klient_crm_id')).toEqual(['crm_id']);
  expect(of('klient_nr')).toEqual(['nr']);
  expect(of('nr_klienta')).toEqual(['nr']);
  expect(of('klient_uuid')).toEqual(['uuid']);
  expect(of('nr_karty')).toEqual(['nr_karty']);
});
