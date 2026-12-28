// demo.html and opinia.html: validation in Polish, one POST of JSON to the form backend (packages/site/form), a way out through
// the visitor's own mail program when there is no backend. One file, no imports: its version is its own hash.
// The payload is exactly what the Lambda reads: { name, email, company, size, message, source }, plus nothing else.
// Without this file the form is a plain mailto form (the markup says so); no field is ever sent anywhere by itself.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
document.documentElement.classList.add('js');

let cfg = {};
try {
  cfg = JSON.parse($('#site-config').textContent);
} catch {
  /* no config: the form falls back to the e-mail link */
}
const form = $('#demoForm') ?? $('#fb');
if (form) {
  const opinia = form.id === 'fb';
  const msg = $('.form-msg', form);
  const submit = $('[type=submit]', form);
  const label = submit.textContent;
  const done = $('#formDone');
  const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const SLOWA = ['', 'Słabo', 'Raczej słabo', 'W porządku', 'Dobrze', 'Świetnie'];
  form.noValidate = true; // the messages below replace the ones of the browser
  const field = (id) => $('#' + id);
  const errorOf = (el) => $('#e-' + (el.id.replace(/^f-/, '') || el.name));
  const clear = (el) => {
    el.removeAttribute('aria-invalid');
    const box = errorOf(el);
    if (box) {
      box.hidden = true;
      box.textContent = '';
    }
  };
  const fail = (text, el) => {
    msg.textContent = text;
    if (el) {
      el.setAttribute('aria-invalid', 'true');
      const box = errorOf(el);
      if (box) {
        box.textContent = text;
        box.hidden = false;
      }
      el.focus();
    }
    return false;
  };
  const fields = $$('input:not([type=radio]):not(#f-hp), textarea', form);
  fields.forEach((f) => f.addEventListener('input', () => clear(f)));
  $$('input[name=rating]', form).forEach((r) =>
    r.addEventListener('change', () => {
      const e = $('#e-rating');
      e.hidden = true;
      e.textContent = '';
    }),
  );
  // the counters of the long fields of the opinion
  $$('.count[data-for]', form).forEach((c) => {
    const t = field(c.dataset.for);
    const show = () => (c.textContent = `${t.value.length} / ${t.maxLength}`);
    t.addEventListener('input', show);
    show();
  });

  function check() {
    msg.textContent = '';
    fields.forEach(clear);
    const email = field('f-email');
    const name = field('f-name');
    const consent = field('f-consent');
    if (opinia) {
      if (!$('input[name=rating]:checked', form)) {
        msg.textContent = 'Proszę wybrać ocenę od 1 do 5.';
        const e = $('#e-rating');
        e.textContent = msg.textContent;
        e.hidden = false;
        $('input[name=rating]', form).focus();
        return false;
      }
      if (email.value.trim() && !MAIL.test(email.value.trim()))
        return fail('Proszę podać poprawny adres e-mail albo zostawić to pole puste.', email);
      if ((email.value.trim() || name.value.trim()) && !consent.checked)
        return fail('Żebym mógł odpisać, potrzebna jest zgoda. Można też usunąć imię i adres e-mail.', consent);
      return true;
    }
    if (!name.value.trim()) return fail('Proszę podać imię i nazwisko.', name);
    if (!MAIL.test(email.value.trim())) return fail('Proszę podać poprawny adres e-mail.', email);
    if (!consent.checked) return fail('Bez zgody na kontakt nie mogę odpowiedzieć.', consent);
    return true;
  }

  function payload() {
    const v = (id) => field(id).value.trim();
    if (!opinia)
      return {
        name: v('f-name'),
        email: v('f-email'),
        company: v('f-company'),
        size: $('input[name=size]:checked', form)?.value ?? '',
        message: [
          $$('#scopeChips input:checked').length
            ? `Zakres: ${$$('#scopeChips input:checked').map((b) => b.value).join(', ')}`
            : '',
          v('f-msg'),
        ]
          .filter(Boolean)
          .join('\n'),
        source: location.href,
      };
    // The backend wants a name and a valid address. An anonymous opinion goes under "Anonim" and the address of the site itself, so the
    // answer to it would come back to us; the first lines of the message say so.
    const rating = $('input[name=rating]:checked', form).value;
    const tried = $$('#tried input:checked').map((b) => b.value);
    const name = v('f-name');
    const email = v('f-email');
    const message = [
      'OPINIA o Stonekeep (formularz opinia.html)',
      `Ocena: ${rating}/5 (${SLOWA[rating]})`,
      email ? 'Odpowiedź: tak, zgoda zaznaczona' : 'Opinia anonimowa: odwiedzający nie podał adresu, nie ma komu odpisać.',
      tried.length ? `Przetestowano: ${tried.join(', ')}` : '',
      v('env') ? `Środowisko: ${v('env')}` : '',
      v('worked') ? `\nCo działa dobrze:\n${v('worked')}` : '',
      v('missing') ? `\nCzego zabrakło lub co było niejasne:\n${v('missing')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return {
      name: name || 'Anonim',
      email: email || cfg.contactEmail || '',
      company: 'opinia',
      size: `Ocena ${rating}/5`,
      message: message.slice(0, 3000),
      source: location.href,
    };
  }

  const finish = (title, text, mailto) => {
    $('#formDoneTitle').textContent = title;
    $('#formDoneText').textContent = text;
    const link = $('#formDoneLink');
    const box = $('#formDoneMail');
    if (mailto) {
      link.href = mailto;
      box.hidden = false;
    } else box.hidden = true;
    form.hidden = true;
    $('.bez-js')?.setAttribute('hidden', '');
    done.hidden = false;
    done.focus();
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!check()) return;
    // the field that people never see: simple bots fill it in. The page answers as if it were sent and sends nothing.
    if (field('f-hp')?.value) return finish(...(opinia ? ['Dziękuję za opinię.', 'Przeczytam ją osobiście.'] : ['Dziękuję.', 'Odpowiem w ciągu dwóch dni roboczych.']));
    const data = payload();
    submit.disabled = true;
    submit.textContent = 'Wysyłanie…';
    try {
      if (cfg.demoEndpoint) {
        const stop = new AbortController();
        const czas = setTimeout(() => stop.abort(), 15000);
        let res;
        try {
          res = await fetch(cfg.demoEndpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(data),
            signal: stop.signal,
          });
        } finally {
          clearTimeout(czas);
        }
        if (!res.ok) throw new Error(String(res.status));
        if (opinia) finish('Dziękuję za opinię.', 'Przeczytam ją osobiście i uwzględnię przy planowaniu kolejnych zmian.');
        else finish('Dziękuję. Wiadomość dotarła.', 'Odpowiem w ciągu dwóch dni roboczych.');
      } else if (cfg.contactEmail) {
        // no backend: the answers go into a message of the visitor's own mail program; the link is a real link, nothing was sent from here
        const body = opinia
          ? data.message
          : [`Imię i nazwisko: ${data.name}`, `E-mail: ${data.email}`, data.company && `Firma: ${data.company}`, `Zespół: ${data.size}`, data.message]
              .filter(Boolean)
              .join('\n');
        const subject = opinia ? 'Opinia o Stonekeep' : 'Demo Stonekeep';
        finish(
          'Nic nie zostało jeszcze wysłane.',
          `Formularz nie jest podłączony. Przygotowaną wiadomość można otworzyć i wysłać z własnego programu pocztowego na ${cfg.contactEmail}.`,
          `mailto:${cfg.contactEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
        );
      } else fail('Formularz nie jest jeszcze podłączony, więc nic nie zostało wysłane.');
    } catch {
      fail(
        cfg.contactEmail
          ? `Nie udało się wysłać. Tekst został w formularzu. Proszę spróbować ponownie albo napisać na ${cfg.contactEmail}.`
          : 'Nie udało się wysłać. Tekst został w formularzu. Proszę spróbować ponownie za chwilę.',
      );
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  });
}
