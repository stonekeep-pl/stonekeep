# Stonekeep promo site

Static site (HTML, CSS, JS) in Polish. No dependencies; Node 20+ only.

| Command                                                             | What it does                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node packages/site/serve.mjs`                                      | Preview on port 4173 (or `PORT=...`), templates filled from `config.js` on every request                                                                                                                      |
| `node packages/site/build.mjs`                                      | Publishable build in `packages/site/dist` (stops while a required field is empty)                                                                                                                             |
| `node packages/site/build.mjs --draft`                              | Preview build: allows empty fields, blocks indexing (`noindex`, `Disallow: /`)                                                                                                                                |
| `node --test packages/site/test/static.test.mjs`                    | Links, ids, structured data, headings, labels, marks for what is not published yet                                                                                                                            |
| `node --test packages/site/test/blok1.test.mjs`                     | The one event of the first block: a pure function of time that never runs back and ends on the open still; where the stone and the light stand in every window                                                |
| `node packages/site/test/blok1-przegladarka.mjs --url <address>`    | The first block in a browser: one screen, ordinary flow, the states of the event, both stills, no script, reduced motion, no WebGL, keyboard order, layout shift, foreign hosts, print (needs `STONEKEEP_PLAYWRIGHT` and Edge) |
| `node packages/site/test/scenariusze.mjs --dist packages/site/dist` | Keyboard, focus, reduced motion, contrast, hand-over to WebGL, flicker, windows, form without sending (needs `STONEKEEP_PLAYWRIGHT` with playwright-core and axe-core, and Edge; run it without a time limit) |
| `node packages/site/test/weryfikacja.mjs`                           | Breaks a test page on purpose and checks that the scenarios notice                                                                                                                                            |
| `node examples/sklep-wisla/demo.mjs --out packages/site/przyklad`   | Writes the example pages again (delete the folder first)                                                                                                                                                      |
| `node packages/site/brand/make-images.mjs`                          | Re-renders `og-przekroj.png` and the `znak-*.png` icons (needs Edge or Chrome)                                                                                                                                |

## Published version and next version

`release.current` in `config.js` is the version visitors get from npm. While `release.pending` is not empty, blocks in
`<!--if:release.pending-->` mark what only the next version can do; `<!--ifnot:release.pending-->` holds the variant for
later. Empty `pending` only after the new version is on npm. How the site is uploaded and rolled back:
[site-release.md](../../docs/stonekeep/site-release.md).

## Before publishing

Fill in [`config.js`](config.js):

- **Required:** `siteUrl`, `contactEmail`, `company.name` (`company.address` is optional). They feed canonical, Open
  Graph, the sitemap, the footer, the consent text and the privacy policy.
- `demoEndpoint`: URL that receives the demo form as JSON (Formspree, Basin or your own server). While
  it is empty, a submitted form tells the visitor nothing was sent and offers an e-mail link instead.
- `analytics`: cookie-free Plausible or Umami. Events: `CTA` (with `where`), `Copy command`,
  `Demo request`, `Demo request failed`. Form contents never go to analytics.
- `links`, `founder`, `privacy`: optional; empty ones hide their links or sections.

Have a lawyer or DPO check [`polityka-prywatnosci.html`](polityka-prywatnosci.html) before going live.

Then upload `dist/` to any static host (Cloudflare Pages, Netlify, GitHub Pages, nginx) with
compression on (brotli or gzip), and submit `sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## Demo form backend

[`form/template.yaml`](form/template.yaml) is a CloudFormation stack: a Lambda function URL that accepts
the form only from `https://stonekeep.pl`, checks and trims the fields, and e-mails them through Amazon SES
to one verified address (Reply-To is the visitor). Nothing is stored, the body is never logged, logs are kept
14 days. Test the code with `node packages/site/form/test.mjs`. Deploy or update:

```bash
aws cloudformation deploy --region eu-north-1 --stack-name stonekeep-demo-form --template-file packages/site/form/template.yaml --capabilities CAPABILITY_IAM --parameter-overrides ToEmail=kontakt@stonekeep.pl
```

SES e-mails a verification link to `ToEmail` on the first deploy; the form only works after it is clicked.
The account is in the SES sandbox (200 messages a day), which is enough because it only mails itself.

## Templates

Pages use a tiny syntax, implemented in [`render.mjs`](render.mjs): `{{a.b}}` inserts an escaped config
value, `<!--if:a.b-->…<!--/if:a.b-->` keeps a block only when the value is set, `<!--jsonld-->` becomes
the JSON-LD (Organization, SoftwareApplication, FAQPage built from the FAQ section).

Fonts are self-hosted in `fonts/` (SIL OFL 1.1, licences included), so no visitor IP goes to Google.

## The first block

`index.html` carries the whole text and works without JavaScript. The first block is one window high and stands in the
ordinary flow: nothing pins it and nothing reads the scroll. `blok1-dane.js` holds the one event as a pure function of
time (the stone stands whole, a hairline runs down, the stone gives, light falls through) and the frame of the picture
for every window; `blok1.js` plays it once on the canvas of `scena/` (WebGL 2; numbers and decisions are in
[`scena/POZA.md`](scena/POZA.md)). Two stills from `kadry/` are the same poses made by the same renderer: the open
stone is the picture of the page (no script, reduced motion, no WebGL 2, a slow device), the whole one lies over it
only until the event. The skin of the stone is baked into the files of `scena/`: one set for wide screens (limit
875 KB), one for phones (390 KB); `static.test.mjs` holds both.

`style.css`, `main.js`, `og.png`, `favicon.svg`, `icon-*.png`, `apple-touch-icon.png` and `fonts/fonts.css` belong to
the previous design. The build does not publish them, and a release must not overwrite or delete them online: older pages still use
files of the same name.
