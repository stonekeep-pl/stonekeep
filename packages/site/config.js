// Site settings. Edit before publishing, then run `node packages/site/build.mjs`.
// The build refuses to run while a required field (marked REQUIRED) is empty.
// Only demoEndpoint and contactEmail are inlined into the page; the rest is read at build time.
window.STONEKEEP_SITE = {
  // REQUIRED. Public address of the site, no trailing slash, e.g. 'https://stonekeep.pl'.
  // Used for canonical, Open Graph, sitemap.xml and robots.txt.
  siteUrl: 'https://stonekeep.pl',

  // Where the demo form is POSTed as JSON ({ name, email, company, size, message, source }).
  // Works with any form backend (Formspree, Basin, your own server, an AWS endpoint).
  // While empty, the form tells the visitor to write to contactEmail instead.
  // Lambda + SES stack "stonekeep-demo-form" in eu-north-1 (packages/site/form), e-mails kontakt@stonekeep.pl.
  demoEndpoint: 'https://kny5qbafq6lgymyb3xakxfi3cm0apzkx.lambda-url.eu-north-1.on.aws/',

  // REQUIRED. Public contact address (footer, privacy policy, form fallback). Mailbox hosted at OVH.
  contactEmail: 'kontakt@stonekeep.pl',

  // REQUIRED (name). The data controller shown in the privacy policy and consent text.
  // For a JDG: 'Imię Nazwisko Stonekeep' style business name from CEIDG.
  company: {
    name: 'Sarmat Dzarakhokhov',
    // Decision of the owner: no postal address on the site for now. The build warns instead of stopping, until the last day
    // named here; after it, or without this record, it stops again. The pages say nothing about it.
    addressDecision: { bezAdresu: true, zdecydowano: '2026-12-28', do: '2027-02-28' },
    address: '', // optional, shown in the footer, consent text and privacy policy; e.g. 'ul. Przykładowa 1, 00-001 Warszawa'
    nip: '', // optional; never put a PESEL here, it is not needed on the site
    regon: '',
    krs: '', // only for a company registered in KRS
  },

  // Who the visitor talks to. The "Kto za tym stoi" section is hidden while name is empty.
  founder: {
    name: 'Sarmat Dzarakhokhov',
    role: 'Student Politechniki Warszawskiej, kierunek Cyberbezpieczeństwo', // optional; the line under the name
    bio: 'Stonekeep to mój własny projekt. Uczelnia go nie prowadzi.', // optional; one or two sentences, Polish
    photo: '', // path inside packages/site, e.g. 'img/founder.jpg' (square, at least 400 px)
    linkedin: '',
    github: '',
  },

  // The price of one trial with its protocol, in zł without VAT. The only place with these numbers: the pages take them from here
  // and count the VAT (23%) themselves. After a signed contract lower firstLeft the same day; at 0 everything about the first
  // three orders leaves the page.
  price: {
    first: 1500,
    firstLeft: 3,
    full: 2500,
    tables: 50, // up to so many tables in one PostgreSQL database
    care: 299, // the panel with care, a month, for one application
    careMore: 490, // the same for two applications and more
  },

  // The first block with one real fine and the sentence about it under the lead.
  // false takes both off, nothing else has to change.
  fine: { show: true },

  // What visitors can install today. While `pending` is not empty, everything that only the next
  // version can do carries the mark „w następnej wersji”. Empty `pending` after publishing it to npm.
  release: {
    current: '0.9.0',
    pending: 'tak',
  },

  // Links shown in the navigation, the free-start section and the footer. Empty ones are hidden.
  links: {
    github: 'https://github.com/stonekeep-pl/stonekeep',
    npm: 'https://www.npmjs.com/package/@stonekeep/cli',
    docs: 'https://github.com/stonekeep-pl/stonekeep/tree/main/packages/docs',
  },

  // Cookie-free analytics (no consent banner needed). Leave src empty to load nothing.
  // Plausible: src 'https://plausible.io/js/script.js', domain 'stonekeep.pl'.
  // Umami: src 'https://<your-umami>/script.js', websiteId '<uuid>'.
  analytics: {
    src: '',
    domain: '',
    websiteId: '',
  },

  // Processors named in the privacy policy. Fill in what you actually use.
  privacy: {
    hosting: 'Amazon Web Services EMEA SARL (hosting strony, Amazon CloudFront)', // e.g. 'Cloudflare, Inc. (hosting strony)'
    forms:
      'Amazon Web Services EMEA SARL (obsługa formularza i wysyłka wiadomości, Amazon SES, region Sztokholm)', // e.g. 'Formspree, Inc. (obsługa formularza)'
    email: 'OVH SAS (poczta e-mail)', // e.g. 'Google Ireland Ltd. (poczta e-mail)'
    retentionMonths: 12, // how long demo requests are kept at most after the last message
    // How long the hosting provider keeps the IP addresses of visitors in server logs. REQUIRED for a release:
    // look it up in the settings of the hosting (e.g. the access logs of CloudFront). A number of days,
    // or 0 when no access logs are kept. null = not looked up yet; the build refuses it. Never guess a number.
    hostingLogDays: 0, // CloudFront of stonekeep.pl: standard, real-time and delivered logs are all off (read 2026-12-28)
    updated: '2026-12-28', // date shown on the policy; set it to the day of the release and whenever the policy changes
  },
};
