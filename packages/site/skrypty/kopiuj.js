// A button that copies the text it names. Without the clipboard (an old browser, a page from a disk) the text is marked instead.
const glos = document.getElementById('glos');
for (const b of document.querySelectorAll('[data-kopiuj]')) {
  b.hidden = false;
  const napis = b.textContent;
  let zegar;
  b.addEventListener('click', async () => {
    const zrodlo = document.querySelector(b.dataset.kopiuj);
    let stan = 'Skopiowano';
    try {
      await navigator.clipboard.writeText(zrodlo.textContent.trim());
    } catch {
      const r = document.createRange();
      r.selectNodeContents(zrodlo);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      stan = 'Teraz Ctrl+C';
    }
    b.textContent = stan;
    glos.textContent = stan;
    clearTimeout(zegar);
    zegar = setTimeout(() => {
      b.textContent = napis;
      glos.textContent = '';
    }, 2500);
  });
}
