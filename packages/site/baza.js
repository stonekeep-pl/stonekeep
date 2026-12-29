// The home page is complete without this file: the three views of the table are radio buttons and CSS, the form opens the mail
// program. Here only the form (the same fields, endpoint and answers as in przekroj.js) and the cookie-free event names.
const $ = (s, r = document) => r.querySelector(s);
let cfg = {};
try {
  cfg = JSON.parse($('#site-config').textContent);
} catch {
  /* no config: the form falls back to the e-mail address */
}

// Never pass form contents here: only event names and coarse, non-personal properties.
function track(name, props) {
  try {
    if (typeof window.plausible === 'function')
      window.plausible(name, props ? { props } : undefined);
    else if (typeof window.umami?.track === 'function') window.umami.track(name, props);
  } catch {
    /* analytics must never break the page */
  }
}
// the proofs moved to a page of their own on 28.12.2026; links to their old places are still out there
const PRZENIESIONE = [
  'protokol',
  'kopia',
  'porownanie',
  'polecenia',
  'roznice',
  'dowod-a',
  'dowod-b',
  'baza',
  'w-celina',
  'funkcje',
  'zasada',
  'jak',
  'raport',
  'wiecej',
  'mozliwosci',
  'uslugi',
  'sposoby',
];
function przeniesione() {
  const cel = location.hash.slice(1);
  if (PRZENIESIONE.includes(cel)) location.replace(`proba-krok-po-kroku.html#${cel}`);
}
addEventListener('hashchange', przeniesione);
przeniesione();
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-cta]');
  if (a) track('CTA', { where: a.dataset.cta });
});

// an address that leads into a closed part of the page opens it
function otworz() {
  const cel =
    location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (!cel) return;
  let zmiana = false;
  for (let d = cel.closest('details'); d; d = d.parentElement.closest('details')) {
    zmiana ||= !d.open;
    d.open = true;
  }
  if (zmiana) cel.scrollIntoView();
}
addEventListener('hashchange', otworz);
otworz();

const form = $('#demoForm');
const msg = $('#formMsg');
const submit = $('#demoSubmit');
const [name, email] = ['#f-name', '#f-email'].map((s) => $(s));
form.noValidate = true; // the messages below replace the ones of the browser

// the message stands under its own field; #formMsg says it aloud and shows only what belongs to no field
const errorOf = (field) => field && $('#' + field.id.replace('f-', 'e-'));
function clear(field) {
  field.removeAttribute('aria-invalid');
  const box = errorOf(field);
  box.hidden = true;
  box.textContent = '';
}
function fail(text, field) {
  msg.textContent = text;
  msg.classList.toggle('sr', !!field);
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    const box = errorOf(field);
    box.textContent = text;
    box.hidden = false;
    field.focus();
  }
  return false;
}
[name, email].forEach((f) => f.addEventListener('input', () => clear(f)));

function validate() {
  msg.textContent = '';
  [name, email].forEach(clear);
  if (!name.value.trim()) return fail('Proszę podać imię i nazwisko.', name);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()))
    return fail('Proszę podać poprawny adres e-mail.', email);
  return true;
}
function showDone(title, text) {
  $('#formDoneTitle').textContent = title;
  $('#formDoneText').textContent = text;
  form.hidden = true;
  const done = $('#formDone');
  done.hidden = false;
  done.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (submit.disabled || !validate()) return;
  const payload = {
    name: name.value.trim(),
    email: email.value.trim(),
    company: $('#f-company').value.trim(),
    size: '',
    message: $('#f-msg').value.trim(),
    source: location.href,
  };
  const thanks = 'Odpowiem w ciągu dwóch dni roboczych.';
  // honeypot: people never see this field, simple bots fill it in
  if ($('#f-hp').value) return showDone('Dziękuję.', thanks);
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = 'Wysyłanie…';
  try {
    if (cfg.demoEndpoint) {
      const res = await fetch(cfg.demoEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(String(res.status));
      track('Demo request');
      showDone('Dziękuję. Wiadomość dotarła.', thanks);
    } else if (cfg.contactEmail) {
      // no form backend: hand the answers to the visitor's mail program, nothing is lost
      const body = [
        `Imię i nazwisko: ${payload.name}`,
        `E-mail: ${payload.email}`,
        payload.company && `Firma: ${payload.company}`,
        payload.message,
      ]
        .filter(Boolean)
        .join('\n');
      track('Demo request', { via: 'email' });
      location.href = `mailto:${cfg.contactEmail}?subject=${encodeURIComponent('Rozmowa o Stonekeep')}&body=${encodeURIComponent(body)}`;
      showDone(
        'Otworzył się program pocztowy.',
        'Proszę wysłać przygotowaną wiadomość. Odpowiem w ciągu dwóch dni roboczych.',
      );
    } else {
      fail('Formularz nie jest jeszcze podłączony. Nic nie zostało wysłane.');
    }
  } catch {
    track('Demo request failed');
    fail(
      cfg.contactEmail
        ? `Nie udało się wysłać wiadomości. Tekst został w formularzu. Proszę spróbować ponownie albo napisać na ${cfg.contactEmail}.`
        : 'Nie udało się wysłać wiadomości. Tekst został w formularzu. Proszę spróbować ponownie za chwilę.',
    );
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
});
