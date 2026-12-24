// Entry of the page. Without it the page is complete: the pictures, texts, links and the form's e-mail
// address are in the HTML. Here: copy buttons, menu, form, and the start of the interactive chapter.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let cfg = {};
try {
  cfg = JSON.parse($('#site-config').textContent);
} catch {
  /* no config: the form falls back to the e-mail link */
}
document.documentElement.classList.add('js');

/* ---------- cookie-free analytics (Plausible or Umami, see config.js) ---------- */
// Never pass form contents here: only event names and coarse, non-personal properties.
function track(name, props) {
  try {
    if (typeof window.plausible === 'function')
      window.plausible(name, props ? { props } : undefined);
    else if (window.umami && typeof window.umami.track === 'function')
      window.umami.track(name, props);
  } catch {
    /* analytics must never break the page */
  }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-cta]');
  if (a) track('CTA', { where: a.dataset.cta });
});

// iOS shows the pressed state (:active) only on a page that listens to touch
document.addEventListener('touchstart', () => {}, { passive: true });

/* ---------- menu ---------- */
const menu = $('#menu');
// The sheet lies over the page: while it is open only the logo and the menu answer, for the keyboard and a screen reader too.
menu.addEventListener('toggle', () => {
  if (menu.open) $('nav', menu).scrollTop = 0;
  for (const el of document.body.children)
    if (!el.contains(menu) && el.tagName !== 'SCRIPT') el.inert = menu.open;
});
menu.closest('.glowa').addEventListener('click', (e) => {
  if (e.target.closest('a')) menu.open = false;
});
matchMedia('(min-width: 64em)').addEventListener('change', () => (menu.open = false));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.open) {
    menu.open = false;
    $('summary', menu).focus();
  }
});

/* ---------- copy buttons ---------- */
$$('[data-copy]').forEach((btn) => {
  const src = (btn.closest('.wiersz, .gha-code') ?? btn.parentElement).querySelector(
    '[data-copy-src]',
  );
  if (!src) return;
  btn.addEventListener('click', async () => {
    const text = (src.textContent ?? '').trim();
    track('Copy command', { command: text.replace('npx @stonekeep/cli ', '').slice(0, 40) });
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Skopiowano';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(src);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      btn.textContent = 'Zaznaczono';
    }
    setTimeout(() => (btn.textContent = 'Kopiuj'), 1800);
  });
});

/* ---------- demo form ---------- */
const form = $('#demoForm');
const msg = $('#formMsg');
const submit = $('#demoSubmit');
const done = $('#formDone');
const name = $('#f-name');
const email = $('#f-email');
const consent = $('#f-consent');
form.noValidate = true; // the messages below replace the ones of the browser; without this script the browser checks the form itself

// the message stands under its own field (#e-…, named in aria-describedby); #formMsg says it aloud and shows only what belongs to no field
const errorOf = (field) => field && $('#' + field.id.replace('f-', 'e-'));
const clear = (field) => {
  const box = errorOf(field);
  field.removeAttribute('aria-invalid');
  if (box) {
    box.hidden = true;
    box.textContent = '';
  }
};
const fail = (text, field) => {
  const box = errorOf(field);
  msg.textContent = text;
  msg.classList.toggle('sr', !!box);
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    if (box) {
      box.textContent = text;
      box.hidden = false;
    }
    field.focus();
  }
  return false;
};
[name, email, consent].forEach((f) => f.addEventListener('input', () => clear(f)));

function validate() {
  msg.textContent = '';
  [name, email, consent].forEach(clear);
  if (!name.value.trim()) return fail('Podaj imię i nazwisko.', name);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()))
    return fail('Podaj poprawny adres e-mail.', email);
  if (!consent.checked) return fail('Zaznacz zgodę na kontakt, abyśmy mogli się odezwać.', consent);
  return true;
}
function showDone(title, text) {
  $('#formDoneTitle').textContent = title;
  $('#formDoneText').textContent = text;
  form.hidden = true;
  done.hidden = false;
  done.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validate()) return;
  const scope = $$('#scopeChips input:checked').map((b) => b.value);
  const extra = $('#f-msg').value.trim();
  const payload = {
    name: name.value.trim(),
    email: email.value.trim(),
    company: $('#f-company').value.trim(),
    size: $('input[name="size"]:checked', form)?.value ?? '',
    message: [scope.length ? `Zakres: ${scope.join(', ')}` : '', extra].filter(Boolean).join('\n'),
    source: location.href,
  };
  const thanks = 'Odezwiemy się w ciągu dwóch dni roboczych.';
  // honeypot: people never see this field, simple bots fill it in
  if ($('#f-hp')?.value) return showDone('Dziękujemy.', thanks);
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
      track('Demo request', { size: payload.size });
      showDone('Dziękujemy. Zgłoszenie dotarło.', thanks);
    } else if (cfg.contactEmail) {
      // no form backend: hand the answers to the visitor's mail app, nothing is lost
      const body = [
        `Imię i nazwisko: ${payload.name}`,
        `E-mail: ${payload.email}`,
        payload.company && `Firma: ${payload.company}`,
        `Zespół: ${payload.size}`,
        payload.message,
      ]
        .filter(Boolean)
        .join('\n');
      track('Demo request', { size: payload.size, via: 'email' });
      location.href = `mailto:${cfg.contactEmail}?subject=${encodeURIComponent('Demo Stonekeep')}&body=${encodeURIComponent(body)}`;
      showDone(
        'Otworzyliśmy Twój program pocztowy.',
        'Wyślij przygotowaną wiadomość, a odezwiemy się w ciągu dwóch dni roboczych.',
      );
    } else {
      // nothing configured: do not pretend the request went anywhere
      fail('Formularz nie jest jeszcze podłączony, więc nic nie zostało wysłane.');
    }
  } catch {
    track('Demo request failed');
    fail(
      cfg.contactEmail
        ? `Nie udało się wysłać. Spróbuj ponownie albo napisz na ${cfg.contactEmail}.`
        : 'Nie udało się wysłać. Spróbuj ponownie za chwilę.',
    );
  } finally {
    submit.disabled = false;
    submit.textContent = 'Umów demo';
  }
});

/* ---------- the chapter ---------- */
// Everything below is an addition: each part may fail to load without taking anything from the page.
// The query of this file carries the build hash, so the modules are never mixed between two releases.
const wersja = new URL(import.meta.url).search;
const rozdzial = $('.blok1');
const spokojnie = matchMedia('(prefers-reduced-motion: reduce)');
// the slab of the first block is whole only while its stone is still to break (blok1.js); nothing will break: two halves at once
if (document.documentElement.dataset.pekniecie !== 'czeka') rozdzial?.querySelector('.plyta')?.removeAttribute('data-plyta-cala');

function webgl2() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

// The first WebGL context of a browser can hold the page for a quarter of a second, so a worker asks for one first and the page goes on.
// Only its yes counts. When it cannot ask, says no (some browsers have WebGL on the page but not in workers), breaks or stays silent,
// the page asks for itself as before, so the choice between canvas and stills is the same.
function webgl2WWatku() {
  return new Promise((gotowe) => {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
      return gotowe(false);
    let adres = '';
    let watek = null;
    let czas = 0;
    const koniec = (odpowiedz) => {
      clearTimeout(czas);
      watek?.terminate();
      if (adres) URL.revokeObjectURL(adres);
      gotowe(odpowiedz);
    };
    try {
      const pytanie = `let g = null;
try { g = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' }); } catch {}
postMessage(!!g);`;
      adres = URL.createObjectURL(new Blob([pytanie], { type: 'text/javascript' }));
      watek = new Worker(adres);
      watek.onmessage = (e) => koniec(e.data === true);
      watek.onerror = () => koniec(false);
      czas = setTimeout(() => koniec(false), 1500);
    } catch {
      koniec(false);
    }
  });
}

if (rozdzial) {
  import(`./blok1.js${wersja}`)
    .then(({ startBlok1 }) => {
      const blok = startBlok1({ blok: rozdzial, spokojnie });
      const wczytaj = async () => {
        if (spokojnie.matches || navigator.connection?.saveData) return blok.bezSceny();
        // The stone is to break while the visitor still looks at it: the code of the scene is fetched while the
        // browser is asked about WebGL2, not after it. The stills are small and already on their way
        performance.mark('scena-prosba'); // the request for the scene starts (lab: scena-prosba, scena-gotowa)
        const modul = import(`./scena/scena.js${wersja}`);
        modul.catch(() => undefined);
        if (!(await webgl2WWatku()) && !webgl2()) return blok.bezSceny();
        if (spokojnie.matches) return blok.bezSceny(); // the setting may have changed meanwhile
        modul
          .then(({ createScene }) => blok.podlacz(createScene))
          .then((ok) => (ok ? performance.mark('scena-gotowa') : blok.bezSceny()))
          .catch(() => blok.bezSceny());
        // The sundial of „Gdy dojdzie do naruszenia” borrows the canvas of the first block (PLOTNO.md). Its code comes when that section is two windows away
        const miejsce = $('[data-dol-plotno]');
        if (!miejsce || typeof IntersectionObserver === 'undefined') return;
        const io = new IntersectionObserver(
          ([e]) => {
            if (!e.isIntersecting) return;
            io.disconnect();
            import(`./zegar.js${wersja}`)
              .then(({ startZegar }) => startZegar({ sterowanie: blok }))
              .catch(() => undefined);
          },
          { rootMargin: '200% 0px' },
        );
        io.observe(miejsce);
      };
      wczytaj();
    })
    .catch(() => {
      delete document.documentElement.dataset.pekniecie; // nothing will play: the open stone
      rozdzial.querySelector('.plyta')?.removeAttribute('data-plyta-cala');
    });
}

/* ---------- a link to a section ---------- */
// Fonts, pictures and the scripts above change the height of the page after the browser has jumped to the
// section of the address. Until the visitor moves, the section is brought back to its place.
{
  let ruszyl = false;
  const koniec = () => (ruszyl = true);
  for (const z of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
    addEventListener(z, koniec, { once: true, passive: true });
  const cel = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const el = id && document.getElementById(id);
    return el && !rozdzial?.contains(el) ? el : null;
  };
  const dociagnij = () => {
    if (!ruszyl) cel()?.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  if (cel()) {
    document.fonts?.ready.then(dociagnij);
    addEventListener('load', () => {
      dociagnij();
      for (const ms of [150, 500, 1000]) setTimeout(dociagnij, ms);
    });
  }
}
