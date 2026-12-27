/**
 * Companies that a shop in Poland sends data to, by the package it uses or the address it calls. Data and
 * no rules: an entry needs a source, and `services.test.ts` goes over all of them.
 *
 * On 2026-12-20 each package was found under this name in the index of npm or Packagist, which also gave the
 * PHP namespaces. The addresses answered that day, or stand in the connectors of this repository (Stripe,
 * PayU, Przelewy24). What a company does with the data is not known here.
 *
 * The PHP packages of Segment, Mixpanel, PostHog, Bugsnag, Mailgun, Postmark, Resend, Brevo and Mailjet came
 * on 2026-12-27, by the name and the calls that the README of each package gives; nobody looked them up in
 * the index that day.
 */
export interface Service {
  name: string;
  /** For people. */
  label: string;
  kind: 'external_service' | 'analytics';
  npm?: readonly string[];
  /** Package in Packagist and the beginning of its class names. */
  composer?: readonly (readonly [pkg: string, namespace: string])[];
  /** Classes of PHP without a namespace, by their whole name: `Segment::track(…)`, a facade of Laravel. */
  classes?: readonly string[];
  hosts?: readonly RegExp[];
  source: string;
}

export const SERVICES: readonly Service[] = [
  {
    name: 'stripe',
    label: 'Stripe',
    kind: 'external_service',
    npm: ['stripe'],
    composer: [['stripe/stripe-php', 'Stripe\\']],
    hosts: [/^api\.stripe\.com$/],
    source: 'https://docs.stripe.com/api',
  },
  {
    name: 'payu',
    label: 'PayU',
    kind: 'external_service',
    composer: [['openpayu/openpayu', 'OpenPayU']],
    hosts: [/^secure\.(?:snd\.)?payu\.com$/],
    source: 'https://developers.payu.com',
  },
  {
    name: 'przelewy24',
    label: 'Przelewy24',
    kind: 'external_service',
    npm: ['@ingameltd/node-przelewy24'],
    composer: [['mnastalski/przelewy24-php', 'Przelewy24\\']],
    hosts: [/^(?:secure|sandbox)\.przelewy24\.pl$/],
    source: 'https://developers.przelewy24.pl',
  },
  {
    name: 'getresponse',
    label: 'GetResponse',
    kind: 'external_service',
    composer: [['getresponse/sdk-php', 'Getresponse\\Sdk\\']],
    hosts: [/^api\.getresponse\.com$/],
    source: 'https://apidocs.getresponse.com',
  },
  {
    name: 'mailerlite',
    label: 'MailerLite',
    kind: 'external_service',
    npm: ['@mailerlite/mailerlite-nodejs'],
    composer: [['mailerlite/mailerlite-php', 'MailerLite\\']],
    hosts: [/^(?:connect|api)\.mailerlite\.com$/],
    source: 'https://developers.mailerlite.com',
  },
  {
    name: 'mailchimp',
    label: 'Mailchimp',
    kind: 'external_service',
    npm: ['@mailchimp/mailchimp_marketing', '@mailchimp/mailchimp_transactional'],
    composer: [
      ['mailchimp/marketing', 'MailchimpMarketing\\'],
      ['mailchimp/transactional', 'MailchimpTransactional\\'],
    ],
    hosts: [/\.api\.mailchimp\.com$/, /^mandrillapp\.com$/],
    source: 'https://mailchimp.com/developer',
  },
  {
    name: 'smsapi',
    label: 'SMSAPI',
    kind: 'external_service',
    npm: ['smsapi'],
    composer: [['smsapi/php-client', 'Smsapi\\']],
    hosts: [/^api2?\.smsapi\.(?:pl|com)$/],
    source: 'https://www.smsapi.pl/docs',
  },
  {
    name: 'twilio',
    label: 'Twilio',
    kind: 'external_service',
    npm: ['twilio'],
    composer: [['twilio/sdk', 'Twilio\\']],
    hosts: [/^api\.twilio\.com$/],
    source: 'https://www.twilio.com/docs',
  },
  {
    name: 'sendgrid',
    label: 'SendGrid',
    kind: 'external_service',
    npm: ['@sendgrid/mail'],
    composer: [['sendgrid/sendgrid', 'SendGrid']],
    hosts: [/^api\.sendgrid\.com$/],
    source: 'https://www.twilio.com/docs/sendgrid',
  },
  {
    name: 'resend',
    label: 'Resend',
    kind: 'external_service',
    npm: ['resend'],
    composer: [['resend/resend-php', 'Resend\\']],
    classes: ['Resend'],
    hosts: [/^api\.resend\.com$/],
    source: 'https://resend.com/docs',
  },
  {
    name: 'mailgun',
    label: 'Mailgun',
    kind: 'external_service',
    npm: ['mailgun.js'],
    composer: [['mailgun/mailgun-php', 'Mailgun\\']],
    hosts: [/^api\.(?:eu\.)?mailgun\.net$/],
    source: 'https://documentation.mailgun.com',
  },
  {
    name: 'postmark',
    label: 'Postmark',
    kind: 'external_service',
    npm: ['postmark'],
    composer: [['wildbit/postmark-php', 'Postmark\\']],
    hosts: [/^api\.postmarkapp\.com$/],
    source: 'https://postmarkapp.com/developer',
  },
  {
    // the server behind it is named in the settings of the program and not in its code
    name: 'poczta e-mail',
    label: 'poczta e-mail',
    kind: 'external_service',
    npm: ['nodemailer'],
    composer: [['phpmailer/phpmailer', 'PHPMailer\\']],
    source: 'https://nodemailer.com',
  },
  {
    name: 'sentry',
    label: 'Sentry',
    kind: 'external_service',
    npm: ['@sentry/node', '@sentry/browser', '@sentry/nextjs', '@sentry/react'],
    composer: [
      ['sentry/sentry', 'Sentry\\'],
      ['sentry/sentry-laravel', 'Sentry\\Laravel\\'],
    ],
    classes: ['Sentry'],
    source: 'https://docs.sentry.io',
  },
  {
    name: 'bugsnag',
    label: 'Bugsnag',
    kind: 'external_service',
    composer: [['bugsnag/bugsnag', 'Bugsnag\\']],
    classes: ['Bugsnag'],
    source: 'https://docs.bugsnag.com/platforms/php/other/',
  },
  {
    name: 'brevo',
    label: 'Brevo',
    kind: 'external_service',
    composer: [
      ['getbrevo/brevo-php', 'Brevo\\Client\\'],
      ['sendinblue/api-v3-sdk', 'SendinBlue\\Client\\'],
    ],
    hosts: [/^api\.brevo\.com$/],
    source: 'https://developers.brevo.com',
  },
  {
    name: 'mailjet',
    label: 'Mailjet',
    kind: 'external_service',
    composer: [['mailjet/mailjet-apiv3-php', 'Mailjet\\']],
    source: 'https://dev.mailjet.com',
  },
  {
    // the same names as the packages of JavaScript have in `analyticsCall`
    name: 'segment',
    label: 'Segment',
    kind: 'analytics',
    composer: [['segmentio/analytics-php', 'Segment\\']],
    classes: ['Segment'],
    source: 'https://segment.com/docs/connections/sources/catalog/libraries/server/php/',
  },
  {
    name: 'mixpanel',
    label: 'Mixpanel',
    kind: 'analytics',
    // its classes have no namespace: `Mixpanel`, `Producers_MixpanelPeople`
    composer: [['mixpanel/mixpanel-php', 'Mixpanel']],
    source: 'https://docs.mixpanel.com/docs/tracking-methods/sdks/php',
  },
  {
    name: 'posthog',
    label: 'PostHog',
    kind: 'analytics',
    composer: [['posthog/posthog-php', 'PostHog\\']],
    classes: ['PostHog'],
    source: 'https://posthog.com/docs/libraries/php',
  },
  {
    name: 'google-analytics',
    label: 'Google Analytics',
    kind: 'analytics',
    npm: ['react-ga4'],
    hosts: [/(?:^|\.)google-analytics\.com$/],
    source: 'https://developers.google.com/analytics',
  },
  {
    name: 'meta',
    label: 'Meta',
    kind: 'analytics',
    npm: ['facebook-nodejs-business-sdk'],
    composer: [['facebook/php-business-sdk', 'FacebookAds\\']],
    hosts: [/^graph\.facebook\.com$/, /^connect\.facebook\.net$/],
    source: 'https://developers.facebook.com/docs/marketing-api/conversions-api',
  },
];

export const serviceOfPackage = (pkg: string): Service | undefined =>
  SERVICES.find((s) => s.npm?.includes(pkg));

export const serviceOfHost = (host: string): Service | undefined =>
  SERVICES.find((s) => s.hosts?.some((h) => h.test(host)));

/** `\Stripe\Customer`, `Sentry\captureMessage`: by the beginning of the full name. */
export function serviceOfClass(name: string): Service | undefined {
  const full = name.replace(/^\\/, '').toLowerCase();
  return SERVICES.find(
    (s) =>
      s.composer?.some(([, namespace]) => full.startsWith(namespace.toLowerCase())) === true ||
      s.classes?.some((c) => c.toLowerCase() === full) === true,
  );
}

/**
 * Packages that work on what they are given and send it nowhere, or keep it in the database of the program.
 * Everything else that is imported and gets personal data is named as an unknown recipient.
 */
const HELPERS =
  /^(?:node:.*|@types\/.*|lodash(?:[./-].*)?|ramda|underscore|validator|joi|yup|zod|ajv(?:-.*)?|superstruct|valibot|class-(?:validator|transformer)|libphonenumber-js|google-libphonenumber|email-validator|he|qs|query-string|querystring|slugify|uuid|nanoid|ulid|dayjs|date-fns(?:-tz)?|moment(?:-timezone)?|luxon|bcrypt(?:js)?|argon2|crypto-js|jsonwebtoken|jose|react(?:-.*)?|preact|vue(?:-.*)?|svelte(?:\/.*)?|solid-js|next(?:\/.*)?|nuxt|@angular\/.*|rxjs|express(?:-.*)?|fastify|koa(?:-.*)?|hono|@nestjs\/.*|@hapi\/.*|cors|helmet|multer|body-parser|cookie(?:-.*)?|i18next(?:-.*)?|handlebars|mustache|ejs|pug|nunjucks|mjml|marked|sanitize-html|dompurify|csv-.*|papaparse|xlsx|exceljs|pdfkit|pdf-lib|puppeteer|sharp|typeorm|sequelize|mongoose|mongodb|knex|kysely|drizzle-orm(?:\/.*)?|@prisma\/.*|pg|mysql2?|better-sqlite3|sqlite3|redis|ioredis|immer|zustand|redux|@reduxjs\/.*|vitest|jest|@jest\/.*|chai|sinon|supertest|@faker-js\/.*|commander|yargs|chalk|ora|dotenv|assert|events|path|url|util)$/;
export const isHelper = (pkg: string): boolean => HELPERS.test(pkg);

/** The same for classes of PHP, by the first part of their name. */
const PHP_HELPERS =
  /^\\?(?:illuminate|laravel|symfony|doctrine|carbon|psr|ramsey|monolog|twig|cake|yii|laminas|league|nette|faker|phpunit|app|tests)\\/i;
export const isPhpHelper = (name: string): boolean => PHP_HELPERS.test(name);
