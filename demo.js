// Úvodní ukázka: stejný motiv v různých stylech. Kreslí ji prohlížeč z SVG, nevolá žádné API.
(() => {
  'use strict';

  const demo = document.getElementById('demo');
  const svg = document.getElementById('demoSvg');
  const styles = [...demo.querySelectorAll('[data-set-style]')].map((b) => b.dataset.setStyle);
  const calmMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function press(attr, value) {
    demo.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)));
  }
  // Nový obrázek se „nanese“ zleva doprava jako tah válečkem
  function wipe() {
    if (calmMotion || !svg.animate) return;
    svg.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 550, easing: 'cubic-bezier(.6,0,.2,1)' });
  }
  function setStyle(value) {
    svg.dataset.style = value;
    press('data-set-style', value);
    wipe();
  }
  function setMotif(value) {
    // Prvky SVG nemají vlastnost hidden, jen atribut
    svg.querySelectorAll('[data-motif]').forEach((g) => g.toggleAttribute('hidden', g.dataset.motif !== value));
    press('data-set-motif', value);
    wipe();
  }

  // Styly se střídají samy, dokud si návštěvník nevybere vlastní
  const auto = calmMotion ? null : setInterval(() => {
    if (document.hidden || window.scrollY > 500) return;
    setStyle(styles[(styles.indexOf(svg.dataset.style) + 1) % styles.length]);
  }, 3500);

  demo.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    clearInterval(auto);
    if (btn.dataset.setStyle) setStyle(btn.dataset.setStyle);
    else setMotif(btn.dataset.setMotif);
  });
})();
