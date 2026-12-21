// Úvodní ukázka: stejný motiv v různých stylech. Kreslí ji prohlížeč, nevolá žádné API.
// Připravené motivy jsou SVG, vlastní fotka se překresluje bod po bodu do canvasu.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const demo = $('demo'), svg = $('demoSvg'), canvas = $('demoCanvas'), note = $('demoNote'), photoInput = $('demoPhotoInput');
  const styles = [...demo.querySelectorAll('[data-set-style]')].map((b) => b.dataset.setStyle);
  const calmMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const NOTE_DEFAULT = note.textContent;
  const NOTE_PHOTO = 'Fotka neopustila váš prohlížeč. Tohle jsou čtyři obyčejné filtry. AI se naučí i ruku, na kterou žádný filtr není.';

  let photo = null; // zmenšená fotka připravená k překreslení

  function press(attr, value) {
    demo.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)));
  }
  // Nový obrázek se „nanese“ zleva doprava jako tah válečkem
  function wipe() {
    const el = canvas.hidden ? svg : canvas;
    if (calmMotion || !el.animate) return;
    el.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 550, easing: 'cubic-bezier(.6,0,.2,1)' });
  }
  function setStyle(value) {
    svg.dataset.style = value;
    press('data-set-style', value);
    if (!canvas.hidden) drawPhoto(value);
    wipe();
  }
  function setMotif(value) {
    const isPhoto = value === 'photo';
    canvas.hidden = !isPhoto;
    // Prvky SVG nemají vlastnost hidden, jen atribut
    svg.toggleAttribute('hidden', isPhoto);
    if (isPhoto) drawPhoto(svg.dataset.style);
    else svg.querySelectorAll('[data-motif]').forEach((g) => g.toggleAttribute('hidden', g.dataset.motif !== value));
    note.textContent = isPhoto ? NOTE_PHOTO : NOTE_DEFAULT;
    press('data-set-motif', value);
    wipe();
  }

  /* Vlastní fotka */
  async function loadPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const { width: W, height: H } = canvas;
      const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#FFF';
      ctx.fillRect(0, 0, W, H);
      // U fotek na výšku bývá hlava nahoře, proto se ořezává spíš odspodu
      ctx.drawImage(img, (W - w) / 2, (H - h) * 0.3, w, h);
      photo = preparePhoto(ctx.getImageData(0, 0, W, H).data, W, H);
      setMotif('photo');
    } catch {
      note.textContent = 'Tuhle fotku se nepodařilo otevřít. Zkuste JPG, PNG nebo WebP.';
    } finally { URL.revokeObjectURL(url); }
  }

  // Rozmazání průměrem v okně, nejdřív po řádcích, pak po sloupcích (rychlé i pro velký poloměr)
  function blur(src, W, H, r) {
    const pass = (from, count, length, step, stride) => {
      const to = new Float32Array(from.length);
      for (let line = 0; line < count; line++) {
        const start = line * stride;
        const at = (i) => from[start + Math.min(length - 1, Math.max(0, i)) * step];
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < length; i++) {
          to[start + i * step] = sum / (2 * r + 1);
          sum += at(i + r + 1) - at(i - r);
        }
      }
      return to;
    };
    return pass(pass(src, H, W, 1, W), W, H, W, 1);
  }

  function preparePhoto(data, W, H) {
    const n = W * H;
    const rgb = [0, 1, 2].map((ch) => Float32Array.from({ length: n }, (_, i) => data[i * 4 + ch] / 255));
    const gray = Float32Array.from({ length: n }, (_, i) => 0.299 * rgb[0][i] + 0.587 * rgb[1][i] + 0.114 * rgb[2][i]);
    // Roztáhnout kontrast: tmavá koncertní fotka by jinak byla jen černá plocha
    const sorted = Float32Array.from(gray).sort();
    const lo = sorted[Math.floor(n * 0.03)], hi = sorted[Math.floor(n * 0.97)];
    const range = Math.max(0.1, hi - lo);
    for (let i = 0; i < n; i++) gray[i] = Math.min(1, Math.max(0, (gray[i] - lo) / range));
    return { W, H, soft: blur(gray, W, H, 2), wide: blur(gray, W, H, 9), wash: rgb.map((c) => blur(blur(c, W, H, 4), W, H, 4)) };
  }

  // Každý styl vrací barvu jednoho bodu
  const INK = [23, 24, 43], PAPER = [246, 244, 238];
  const painters = {
    lino({ soft }, i, x, y) {
      const g = soft[i];
      if (g < 0.3) return INK;
      // Polotóny jako rýhy rydla: čím světlejší místo, tím širší rýha
      if (g < 0.68) return ((y + x * 0.22 + Math.sin(x / 23) * 2) % 10 + 10) % 10 < (g - 0.25) * 20 ? PAPER : INK;
      return PAPER;
    },
    pencil({ soft, wide }, i, x, y) {
      const g = soft[i];
      const edge = Math.min(1, (g + 0.14) / (wide[i] + 0.14) + 0.04); // obrysy: místo tmavší než jeho okolí
      let v = Math.min(1, edge * edge * edge);
      if (g < 0.55 && (x + y * 0.8) % 7 < 2.2) v -= 0.3;
      if (g < 0.28 && ((x - y * 0.9) % 7 + 7) % 7 < 2.6) v -= 0.3;
      const c = 45 + Math.max(0, v) * 202;
      return [c, c, c + 3];
    },
    aqua({ wash, soft, wide }, i, x, y) {
      const mean = (wash[0][i] + wash[1][i] + wash[2][i]) / 3;
      const pigment = 0.9 + 0.1 * Math.sin(x / 37 + Math.sin(y / 29) * 2) * Math.sin(y / 41);
      const rim = Math.min(0, soft[i] - wide[i]) * 0.5; // barva se hromadí u okrajů skvrn
      return [0, 1, 2].map((ch) => {
        const vivid = mean + (wash[ch][i] - mean) * 1.5;
        const step = Math.max(0, Math.round(vivid * 5) / 5 * 0.6 + vivid * 0.4);
        // Akvarel nemá černou: i nejtmavší místo je zředěná barva, pod kterou prosvítá papír
        const tint = [0.36, 0.42, 0.54][ch];
        return 255 * Math.min(0.98, Math.max(0, tint + (1 - tint) * step ** 0.75 * pigment + rim));
      });
    },
    riso({ soft }, i, x, y) {
      const g = soft[i];
      if (g < 0.24) return [31, 63, 181];
      // Tiskový rastr natočený o 30°: tmavší místo má větší puntík
      const u = (x * 0.866 + y * 0.5) % 11, v = ((y * 0.866 - x * 0.5) % 11 + 11) % 11;
      if (Math.hypot(u - 5.5, v - 5.5) < (1 - g) * 8.2) return g < 0.5 ? [31, 63, 181] : [255, 111, 145];
      return g < 0.5 ? [255, 111, 145] : g < 0.75 ? [255, 214, 102] : [255, 249, 232];
    }
  };
  function drawPhoto(style) {
    const { W, H } = photo;
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(W, H);
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        const c = painters[style](photo, i, x, y);
        out.data[i * 4] = c[0]; out.data[i * 4 + 1] = c[1]; out.data[i * 4 + 2] = c[2]; out.data[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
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
    // Druhé kliknutí na „Vaše fotka“ vybírá jinou
    else if (btn.dataset.setMotif === 'photo' && (!photo || !canvas.hidden)) photoInput.click();
    else setMotif(btn.dataset.setMotif);
  });
  photoInput.addEventListener('change', () => {
    if (photoInput.files[0]) loadPhoto(photoInput.files[0]);
    photoInput.value = '';
  });
})();
