# Consent ledger and React SDK (Stage 4)

## Ledger (`@stonekeep/core/consent`)

The ledger is an append-only SQLite file, accessed through better-sqlite3 in WAL mode with
`synchronous = FULL`. Install that package next to Stonekeep: `npm install better-sqlite3@12`. It is
loaded when a ledger is opened, and `stonekeep evidence verify <file>` works without it. It records consent decisions:

| Column           | Content                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------- |
| `seq`            | 1, 2, 3, … with no gaps                                                                                         |
| `subject`        | `HMAC-SHA256(ledgerKey, subjectId)`. **The raw id is never stored**; a test greps the SQLite file for it        |
| `purpose`        | A short identifier such as `analytics`. Free text is rejected, so no personal data can be smuggled in           |
| `action`         | `granted`, `withdrawn` or `erased`                                                                              |
| `recorded_at`    | ISO 8601 UTC                                                                                                    |
| `policy_version` | An optional identifier                                                                                          |
| `source`         | An optional identifier, such as `banner`                                                                        |
| `content_hash`   | `H(canonicalJSON(content))`                                                                                     |
| `prev_hash`      | The `hash` of the previous entry. For entry 1 this is 64 zeros (`GENESIS_HASH`)                                 |
| `hash`           | `H(canonicalJSON({seq, prevHash, bodyHash}))`, where `bodyHash = H(canonicalJSON({seq, subject, contentHash}))` |

`H` is SHA-256. Canonical JSON means sorted keys and no whitespace.

### Why tampering is detected

- **Triggers.** `UPDATE` and `DELETE` are rejected by SQLite triggers. The one allowed update is an
  erasure redaction, described below.
- **The hash chain.** Every entry links to the one before it. Any edit, reordering, gap or
  insertion breaks the chain.
- **The signed head.** `consent_head` stores `(seq, hash)` with an **HMAC signature** made with the
  ledger secret. A plain hash chain can be recomputed by anyone with write access to the file, and
  deleting the newest entries leaves the remaining chain valid. Both attacks change the head, and
  the attacker can't re-sign it without the secret.
- **Redaction consistency.** A redacted row must have empty content columns and a later `erased`
  event for the same subject. `bodyHash` binds the subject to the entry even after its content is
  gone, so a redacted entry can't be moved to another person.

`ledger.verify()` checks all of the above. `packages/core/test/consent.property.test.ts` uses
fast-check to generate random ledgers and a model of an attacker with write access to the file who
doesn't have the secret. The attacker:

- changes any column
- swaps contents
- permutes `seq`
- deletes rows, with or without closing the gap and rehashing the chain
- truncates the tail
- appends forged entries, with or without moving the head
- redacts entries illegally
- edits the head

Every attack must be detected. Set `STONEKEEP_FC_SCALE=25` to run about 16,000 cases.

The property tests found two real gaps during development, and both are fixed:

1. Content could be written back into a redacted row.
2. A redacted row could be moved to another subject. That gap is why `bodyHash` exists.

Not covered: if an attacker restores an entire older copy of the database, including its valid
signed head, it's a rollback that can't be detected from inside the file. To guard against that,
anchor the head externally, for example by publishing `verify-ledger` output or keeping exported
evidence.

### Evidence (`stonekeep evidence export <subject>`)

The export is a self-contained JSON segment. It runs from the subject's first entry **up to the
current head**, so a later withdrawal can't be quietly omitted.

- The subject's own entries include their content.
- Every other entry in the range appears as `{seq, prevHash, bodyHash, hash, redacted: true}`. That
  reveals neither the other person's pseudonym nor their content, but the chain still verifies.

**Looking changes nothing.** `evidence export` and `evidence verify-ledger` open the ledger read only, so its
checksum stays the same, and a file that may only be read is enough. A ledger that is not there is an error; it is not made.

**A ledger of 0.9.0** gets three columns, an index and a new version of its append-only trigger with the first entry
that is written into it, for example by `stonekeep delete --apply`, and not before. The file as it was stays beside it as
`<ledger>.kopia-0.9.0`, and the command says so. Earlier entries, their hashes and the signed head of that moment verify
in both files. When the first entry cannot be written, nothing changes and no copy stays. The copy still holds what an erasure removed from the ledger: delete it when `verify-ledger` has confirmed
the ledger. In your own program, `onUpgrade` tells you the name of the copy.

`verifyEvidence()` and `stonekeep evidence verify <file>` check the format, the chain links,
disclosed contents, subject ownership, that the segment ends at the head, and the derived status
summary. Checking the head's MAC requires the ledger secret, so `stonekeep evidence verify-ledger`
does that on the full ledger.

### Erasure hook

When `consent:` is set in `stonekeep.connector.yaml`, `stonekeep delete --apply` adds a
`consent-ledger` step. It runs **after** the database erasure has succeeded:

```yaml
consent:
  ledger: stonekeep-consent.db # relative to the config file
  secretEnv: STONEKEEP_LEDGER_SECRET # >= 32 characters
```

The step:

1. Appends an `erased` event for the subject.
2. Redacts the purpose, action, timestamp, policy version and source of the subject's earlier
   entries. Their hashes and the subject HMAC stay, so the chain still verifies and the log keeps
   **only the hashed id and the erasure event** as proof.

The step is idempotent. In a dry run it only counts what it would redact. If the database erasure
failed, the step is reported as `skipped`.

### Events that arrive twice or late

A queue may deliver an event again, or an older one after a newer one. Give `record` what the source
knows:

```ts
ledger.record({
  subject: user.id,
  purpose: 'marketing',
  action: 'granted',
  eventId: event.id, // recorded once per person and purpose
  occurredAt: event.createdAt, // the state follows this time, not the order of arrival
});
```

- The same `eventId` returns the entry that is already there. The opposite decision under one id is an
  error.
- A late older event is recorded and does not change the state. At the same moment `sequence` decides, and
  without it the withdrawal.
- `occurredAt` may be only a day, e.g. `2026-12-16` from a paper form. A day has no hour, so a withdrawal
  counts until its end and a consent from its beginning (Polish time): on the same day the withdrawal wins.
  Other notations such as `16.12.2026` are refused, because `Date` would swap day and month.
- A consent without `occurredAt` gives way to every withdrawal that arrives later with a time of its own:
  nobody knows when that consent was really given. Pass `occurredAt` with consents you import.
- A time in the future counts as now, so a wrong clock cannot grant a consent in advance.
- After an erasure neither the same event nor one from before it brings the person back, and such an
  event is not stored.
- Only a keyed mark of the event id is kept, also after an erasure.

Without `occurredAt` and `eventId` an event delivered again still looks like a new decision. The React SDK
does not send them: add them on your server when you receive the request. A ledger with such entries cannot
be verified by 0.9.0, which reports them as modified.

### Which key to use

Record consents under the **same key the database has** (`subject.key` in the connector config), spelled the
same way. The ledger keeps only a hash, so it cannot search for similar keys.

- The spellings of one UUID (letter case, braces, no hyphens) are one person, also in older entries.
- Keys such as `042` and `42`, or `Anna@x.pl` and `anna@x.pl`, can be two customers, so they are never
  joined. When `delete` finds consents under the lower-case, trimmed or zero-less form of the key, it names
  them (`consent_entry_similar_key`) and the request stays open until a person has looked. A form it cannot
  guess, such as other capital letters than the key has, is not found.

## React SDK (`@stonekeep/react`)

**Before you put the banner in:** after the choice it leaves a button "Ustawienia prywatności" fixed in the bottom left
corner, about 210 by 40 px, and it lies over whatever your page has there: a fixed footer or bottom bar, a chat button, a
cookie of another tool. It cannot make room by itself without guessing what on your page matters, so decide it now: put
`<ConsentSettingsButton />` into your footer or bar (as below), use your own link with `useConsentSettingsLink()`, or move
the button with `settingsButton="bottom-right"`, `"top-left"` or `"top-right"`. See [Changing the choice later](#consentbanner).

```tsx
import {
  ConsentBanner,
  ConsentProvider,
  ConsentSettingsButton,
  useConsent,
} from '@stonekeep/react';

const purposes = [
  { id: 'necessary', label: 'Niezbędne', required: true },
  { id: 'analytics', label: 'Statystyka', description: 'Które strony są czytane' },
  { id: 'marketing', label: 'Reklama' },
];

<ConsentProvider endpoint="/api/consent" purposes={purposes} policyVersion="2026-05" language="pl">
  <ConsentBanner privacyPolicyUrl="/prywatnosc" />
  <App />
  <footer>
    <ConsentSettingsButton />
  </footer>
</ConsentProvider>;

function AnalyticsLoader() {
  const { isGranted } = useConsent();
  return isGranted('analytics') ? <Analytics /> : null;
}
```

Keep `purposes` outside the component (or in `useMemo`): a new list loads the state again.

### What `useConsent()` returns

| Field                                | Meaning                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `status`                             | `'loading'`, `'ready'` or `'error'`                                          |
| `consents`                           | `{ [purpose]: true / false / undefined }`. `undefined` means not decided yet |
| `isGranted(p)`                       | Whether purpose `p` is granted                                               |
| `needsDecision`                      | Whether the question is still open                                           |
| `pending`                            | Whether a save is in flight                                                  |
| `error`                              | The last error, if any                                                       |
| `grant(p)` / `withdraw(p)`           | Record a decision for one purpose or a list of purposes                      |
| `acceptAll()` / `rejectAll()`        | Record a decision for every optional purpose                                 |
| `save(choices)`                      | Apply several decisions at once                                              |
| `refresh()`                          | Reload the current state from the backend                                    |
| `openSettings()` / `closeSettings()` | Show the choices again in `<ConsentBanner>`, or hide them                    |
| `settingsOpen`                       | Whether the visitor opened them                                              |
| `unsaved`                            | Withdrawals that the backend has not confirmed; they already count here      |

### Behaviour

- **Optimistic updates.** Changes show immediately. If any request fails, they roll back and
  `error` is set.
- **Changed purposes only.** Only purposes whose value actually changed are sent. Required purposes
  are always on and never recorded.
- **Policy versions.** If the stored decisions were made under a different `policyVersion`, the
  visitor is asked again.
- **Only `true` and `false` are decisions.** Anything else the server gives as `granted`, such as `"yes"`, `1`
  or `null`, means that the visitor is asked again, and until then nothing is granted.

### `<ConsentBanner>`

- It's rendered while a decision is missing, and when the visitor opens the settings.
- **Accept all** and **Reject all** are equally prominent.
- **Customize** shows per-purpose checkboxes. Required purposes are locked on.
- A failed save shows an alert and leaves the banner open.
- The button that opens the settings stays when the backend cannot be reached, so a visitor can say no then as well. That no
  counts at once and is sent when the backend is back.
- Style it with `className`, the CSS variables `--stonekeep-banner-*`, or `unstyled`.

**Changing the choice later.** Withdrawing has to be as easy as consenting (art. 7(3) RODO), and the text says that
the choice can be changed, so the banner keeps that promise itself: after the choice a small button,
`Ustawienia prywatności`, stays in the corner. It opens the same question with the current state, and one
click on **Reject all** withdraws everything.

The button is fixed in the bottom left corner and lies over whatever the page has there, such as a bar with links at the
bottom. You can move it, or put the settings where they cover nothing:

- `settingsButton="bottom-right"`, `"top-left"` or `"top-right"` moves the button to another corner.
- `<ConsentSettingsButton>` in your footer or bottom bar is an ordinary button in that place; the corner stays empty.
- For a link of your own, call `useConsentSettingsLink()`. It returns the function that opens the settings, and while
  that component is on the page the corner stays empty:

  ```tsx
  function PrivacyLink() {
    const open = useConsentSettingsLink();
    return (
      <a
        href="#prywatnosc"
        onClick={(e) => {
          e.preventDefault();
          open();
        }}
      >
        Ustawienia prywatności
      </a>
    );
  }
  ```

- The banner has to be on the page too, because it shows the settings. With `settingsButton={false}` and none of the
  above its text promises no change; then say in `description` where the settings are.

**Seen in a browser.** A person checked the banner of linia-20 in Chromium only, at 390 and 1900 px, in a light and a dark
theme: nothing stored or sent before a choice, refusal, consent, withdrawal, keyboard and focus were right; the corner button
covering a fixed bottom bar and the blue link (1.56:1) were found there and are repaired. Firefox and Safari were not tried.
A run of the withdrawal that waits for the backend in a real Chromium then found three states in which a consent counted
although the visitor had said no: a browser clock that is an hour wrong, a visitor known by a session, and a list in the storage
that could not be read. They are repaired as described under [What is stored in the browser](#what-is-stored-in-the-browser),
and a second run in Chromium with the real ledger confirmed the repairs: bad answers, both races, clocks an hour and a year
wrong, two people with `since`. What that run still found is repaired in jsdom only: a no that knew no grant and that the
ledger passed over, and a tab that got no news of a no.

**Colours.** Text, links, the error and the buttons take `--stonekeep-banner-fg` on `--stonekeep-banner-bg`, so a dark
theme needs only these two. A link can have its own `--stonekeep-banner-link`, and the error its own
`--stonekeep-banner-error`; choose colours with at least 4.5:1 against the background. A test computes this for the light
defaults and for a dark theme.

**Keyboard and screen reader.** The banner is a labelled region (`role="region"`), not a dialog, because it does not
block the page:

- When the page loads it does not take the focus, and Tab leaves it like any other part of the page. Escape does nothing:
  closing a question is neither a yes nor a no.
- When the visitor opens the settings, the focus moves to the heading. Escape or **Close** closes them without a
  change, and the focus goes back to the button that opened them.
- Put `<ConsentBanner>` before the content, as in the example. It is at the bottom of the screen anyway, and a keyboard
  then reaches it first.

**Texts.** `language="pl"` and `language="en"` (the default) have all texts ready, and the components set their `lang`
attribute. Replace any of them with `texts={{ title: '…' }}` on the provider; `CONSENT_TEXTS_PL` lists them all. For
another language give all of them, because the missing ones are English. Names and descriptions of purposes are yours.

### What is stored in the browser

Without `anonymousId` nothing stays stored while every choice arrives. The backend knows the visitor from its own session.
Only a withdrawal that did not arrive is kept until it has (see [A visitor known by a session](#a-visitor-known-by-a-session)).

With `anonymousId` (for visitors without an account; switch it off for a signed-in one, e.g. `anonymousId={!user}`):

| When                          | What is in `localStorage`                                                                                                      | How long                                                                                                                                 | Why                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Before a choice               | Nothing. The state is asked for without an id                                                                                  |                                                                                                                                          | There is nothing to prove yet                                                                                       |
| After refusing everything     | `stonekeep.consentId.refused`: the refused purposes, the day and the policy version. No id, and nothing is sent to the server  | 180 days, or until the policy version changes or the visitor consents. The note is removed on the first visit after that                 | So that the question does not come back on every page. Everybody who refused that day has the same note             |
| After consenting to a purpose | `stonekeep.consentId`: a random UUID, sent in the header `x-stonekeep-consent-id` with every request to the endpoint           | Until everything is withdrawn or the visitor clears the browser. It has no end date; a new `policyVersion` asks again, under the same id | The controller has to be able to show the consent (art. 7(1) RODO), and the visitor has to be able to withdraw it   |
| After any choice              | `stonekeep.consentId.choices`: per purpose the last choice, its id, moment, order, source and whether the backend confirmed it | While the id is; a no that was not confirmed until the backend confirms it, a newer consent, another id or a later grant there           | A late answer must not replace the visitor's last word, and the next page must not use a consent that was withdrawn |
| After withdrawing everything  | The withdrawal is recorded under the id, then the id is removed and the note of a refusal takes its place                      | As for a refusal                                                                                                                         | Somebody who withdrew is recognisable no longer than somebody who never agreed                                      |

`storageKey` changes the names. **Without storage** (private mode, site data blocked) everything above lives in the open page
only: the id too, so a withdrawal after a consent of this page always goes to the backend under that id. On the next page
nothing is known in the browser: then the backend is asked, and when it knows the visitor (by a cookie or a session) and says
granted, a withdrawal goes out as well. "Nothing to withdraw" is concluded only from an answer of the backend.

The server learns of a refusal only when it already knows the visitor, by a session or an earlier consent. Do not
count refusals with this endpoint.

**A withdrawal is shown as saved only when the backend confirmed it** under the id that carries the consent. Without a
network, after an error or after an answer that does not show the decision, the choice goes back, the settings open with an
error, and the same buttons repeat it. **The no counts at once:** `isGranted()` is `false` from the click on, also when the
withdrawal does not arrive, so scripts stop. `consents` keeps saying what the backend has, and `unsaved` lists those withdrawals.

**One list of what the visitor said last.** With `anonymousId` the browser keeps in `stonekeep.consentId.choices` the last
choice per purpose and id: yes or no, the moment by the clock of the browser, an order number that no tab repeats (milliseconds,
or one more than the newest choice), the source, and whether the backend has confirmed it. Nothing else.

- **A late answer.** Tab 1 says yes and its answer is slow, tab 2 says no and its answer comes first. When the yes is confirmed
  after a newer no, the client sends that no again with its own moment and order. Tab 1 then shows nothing granted, and no
  error, because nobody did wrong.
- **A no on its way.** A no that the backend has not confirmed is a withdrawal on its way:
  - On the next page and in the other tabs these purposes are not granted and are in `unsaved`. Each page sends the
    withdrawal again once when it loads, without a click.
  - It goes when the backend confirms it, when the visitor consents again, when it belongs to an id that is no longer the one in
    the browser, and when the backend shows a later grant than the one the no took back.
  - **The two clocks are never compared.** The clock of a browser can be wrong by hours, so the moment of the click says nothing
    about a `since` of the backend. With the no the browser keeps the `since` (and the policy version) of the grant it takes
    back, as the backend itself gave it. The same `since` in a later answer is the same grant: the no stands and is sent again.
    A later `since` is a newer yes, given on another way: the no is over and is not sent over it. An earlier one is an old
    answer, and a grant without a time, or one whose time cannot be compared, is in doubt: then the no stands too.
  - A no that knows no grant (said while the backend could not be read, or after a consent that was confirmed with `204`)
    stands until the backend confirms it or the visitor consents again. It is sent with the moment of the browser's clock,
    because nobody knows which grant it follows. A backend that orders by the moment may pass it over when that clock is
    behind, and answer that the consent still stands. The SDK does not guess which came first, since a real later yes of
    another device has to win. It stops sending that no and asks the visitor again, as after a list that could not be read:
    until the answer the purpose is not granted, and the new answer knows the grant and arrives. So after a no that was said
    while the backend could not be read, a yes on another device does not silence the banner here: it asks once more, on the
    side of the no.
  - When that fails as well, the banner does not come back by itself on every page: the no is already in force, and a shop should
    not be covered on each page for it. The button that opens the settings says "withdrawal not saved yet" (the corner button and
    `<ConsentSettingsButton>`; a link of your own can read `unsaved`). In the settings the message says it and the buttons repeat it.
  - A tab whose no was overtaken by a yes of another tab shows the consent again as soon as it hears of it, without a reload.
  - Without storage the no holds in this page only, and the message says "this page" and no more.

#### A visitor known by a session

Signed in without `anonymousId`, or with it when the backend answers a request without an id with decisions, the browser cannot
tell whose session the next page has. A no that did not arrive is kept all the same, in `stonekeep.consentId.choices`, without
anything that says who it was: the purpose, the moment, the order, the source, and the `since` and policy version of the grant it
takes back. The grant is what recognises it:

| The next page finds                          | What happens                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------- |
| The same grant (the same `since`)            | Not granted, in `unsaved`, and the withdrawal is sent again once                      |
| Another grant, earlier or later              | Granted, and nothing is sent: it is a newer yes, or another person who signed in here |
| A grant without `since`, or the no knew none | Not granted and in `unsaved`, but nothing is sent: the grant may be somebody else's   |
| No grant                                     | Nothing to do                                                                         |

- So nobody's consent is withdrawn for somebody else, and with `since` nobody's is withheld for somebody else either. The note
  waits until the grant it belongs to is shown again and its withdrawal has arrived; a yes of the visitor for a purpose that is
  held here ends it too. At most 16 such notes are kept, the oldest goes first.
- **A backend without `since` cannot be made safe for two people in one browser.** In doubt the purpose is not used, the
  settings button says "withdrawal not saved yet", and the visitor at the screen decides: a no is sent, a yes ends the doubt.
  Only a choice in this browser ends it. A later yes given elsewhere does not: without `since` the browser cannot see that the
  grant is a new one, so the note of one person keeps holding the purpose back for everybody in this browser, also for another
  person with a newer consent. When the visitor who says yes here is the second person, the first person's no is forgotten.
  Give `since`.
- A no said after another tab changed something, and before this page could read the backend again, knows no grant and is
  treated like the third row.

#### A list that cannot be read

When `stonekeep.consentId.choices` is there but is not what the SDK writes (no JSON, not a list, or a single item it does not
know), a no may have been lost with it. Then nothing optional is granted: the purposes that the backend shows as granted count
as undecided, the banner asks again, and each purpose counts again from the moment the visitor has answered for it. The list is
replaced by a mark of this doubt, which goes when every purpose has an answer. Clearing the storage is different: then
nothing is known in the browser, and the backend is asked.

**A first consent that the backend refused** (an error answer) takes its id away again, when the id was made for it and no
consent stands or may stand under it: none confirmed, none on its way, none without an answer. A no that the settings saved
at the same moment under the new id takes nothing back and goes with it. When the answer did not come at all, the id stays:
the backend may have the consent.

**An id is never removed because an answer names no consent.** The answer may be older than the consent: from another tab, a
cache or a read replica. The id goes only after the backend has confirmed the withdrawal of every optional purpose in one go; where this
page has only read that a purpose is refused, it sends that withdrawal too. So an id that 0.9.0 made before any choice stays
in the browser and is sent with the question about the state, although nothing may be recorded under it. An unused id that
stays is the smaller evil than a consent that nobody can withdraw any more. It goes when the visitor refuses.

**Several tabs.** A tab reads the list again whenever `isGranted()` is asked, so a no of another tab counts there at once,
whether it arrived or not, also when no `storage` event came. When the tab gets the focus or is shown again, `unsaved` and
the settings button follow, and a no in the list that this tab has not loaded yet makes it ask the backend again; otherwise
the focus asks nothing. A yes after that no wins: one of this browser stands in the list in its place, one of another
device ends the no as soon as the backend shows it. A yes of another tab that overtook a no which this tab itself could not
store needs the event or a reload: until then the tab errs on the side of the no. For a visitor known by a session a no that
arrived leaves nothing in the browser, so a tab that hears nothing shows it after a reload. The id is read again before every request. A tab that saves something writes `stonekeep.consentId.changed`
and removes it at once, also without `anonymousId`; the others hear it and ask the backend again. When two tabs save at the same moment, the
id stays, and both show what the backend answers.

**What the id proves.** That the same browser profile made the requests, and no more. Anybody at that
computer can read, copy or change it, and a copied id works in another browser. So it shows "a browser with this id agreed on this day",
never who the person was. The SDK ignores a stored value that it did not make itself (`aaaaaaaaaaaaaaaa`), but it
cannot tell a copied UUID from its own. Whoever knows the id of a visitor can see and change the decisions of that visitor,
as the visitor can, and nothing else, **as long as the backend uses the id for nothing else**: do not join it with
orders, accounts or statistics, and do not use it as a key of a customer.

### Backend protocol

| Request          | Body / response                                                                        |
| ---------------- | -------------------------------------------------------------------------------------- |
| `GET {endpoint}` | Response: `{ purposes: { [id]: { granted, since, policyVersion? } }, policyVersion? }` |

`since` names the decision: the same text in every answer while the same decision stands, and a later moment for a later
decision, in the order in which the backend itself puts its decisions. The SDK recognises a grant by it and compares two of
them only with each other (see above). Without it a withdrawal that did not arrive cannot give way to a newer consent, and two
people in one browser cannot be told apart. `ledger.status()` gives it: the `occurredAt` of the decision, or the moment it was
recorded.

| Request           | Body / response                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `POST {endpoint}` | Body: `{ purpose, action: 'granted' \| 'withdrawn', policyVersion?, source, occurredAt, sequence }` |

`occurredAt` is the moment of the click by the clock of the browser, `sequence` its order among all tabs of that browser.
A withdrawal that knows the grant it takes back is never sent as earlier than that grant: when the clock of the browser shows
a moment before the `since` of that grant, `occurredAt` is one millisecond after it, so a backend that orders by the moment
accepts the no. A withdrawal that knows no grant carries the moment of the browser's clock (see "A no on its way").
**Never let an earlier decision of a visitor replace a later one:** order the decisions of one visitor by `occurredAt`, then
`sequence`, not by the moment they arrive. The ledger of Stonekeep does that when you pass both, as below. **A backend
that keeps the last arrival instead is not repaired by the SDK.** A no that arrives late, from a slow answer or sent again from a
later page, can end over a newer yes there, and it stays so: the SDK sends the newer choice again only when a tab that is
still open sees the late answer, and it cannot see a yes of another device at all. That errs on the side of the withdrawal,
and the visitor can consent again, but only a backend that orders the decisions itself, by `occurredAt` and `sequence`, gets
it right.

Answer a `POST` with the new state, as for `GET`, or with `204`. Anything else, such as `{ "ok": true }`, `202` or a page, is no
confirmation: the visitor gets an error. Read the state from the primary database after a write, and send
`Cache-Control: no-store`.

A `GET` from somebody the backend does not know is normal. Answer `{ "purposes": {} }`, not an error, and do
not make a cookie for it. `policyVersion` of a single decision goes before the one of the whole answer.

**The SDK never sends a subject id**, in the URL or anywhere else. The backend identifies the caller
from its own session cookie or `Authorization` header, and a visitor without an account by the header
`x-stonekeep-consent-id`. Anybody can write anything into that header. Used as it is, the number or the UUID of a customer in it
would record a consent for that customer, so pass it through `anonymousSubject`, which accepts only ids of the SDK
and keeps visitors apart from the people of your database:

```ts
import { ConsentLedger, anonymousSubject } from '@stonekeep/core/consent';

const ledger = ConsentLedger.open('stonekeep-consent.db', { secret: process.env.LEDGER_SECRET });

// Express; `session` is how your application knows who is signed in.
const who = (req) => req.session?.userId ?? anonymousSubject(req.get('x-stonekeep-consent-id'));

app.get('/api/consent', (req, res) => {
  const subject = who(req);
  res.json({ purposes: subject === undefined ? {} : ledger.status(subject).purposes });
});

app.post('/api/consent', (req, res) => {
  const subject = who(req);
  if (subject === undefined) return res.status(400).json({ error: 'unknown visitor' });
  const { purpose, action, policyVersion, occurredAt, sequence } = req.body;
  // The moment and the order of the click: an answer that arrives late does not replace a newer choice.
  ledger.record({
    subject,
    purpose,
    action,
    policyVersion,
    occurredAt,
    sequence,
    source: 'banner',
  });
  return res.json({ purposes: ledger.status(subject).purposes });
});
```

This route belongs to your application. The Stonekeep server does not have it: its `POST /consent/records` and
`POST /consent/query` take an API key and the subject in the body, so call them from your backend, never from a browser.
See `packages/docs/server.md`.
