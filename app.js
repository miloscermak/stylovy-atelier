(() => {
  'use strict';

  const PRICE_PER_TRAIN_STEP = 0.002;
  const PRICE_PER_MP = 0.035;
  const STORAGE_KEY_API = 'stylovy_atelier_fal_key';
  const STORAGE_KEY_RATE = 'stylovy_atelier_czk_rate';
  const STORAGE_KEY_STYLES = 'stylovy_atelier_styles_v1';
  const STORAGE_KEY_PENDING = 'stylovy_atelier_pending_training';
  const GEN_TIMEOUT_MS = 5 * 60 * 1000;

  // Úložiště prohlížeče může chybět nebo házet výjimky (soukromé okno, blokované cookies).
  // Aplikace pak musí běžet dál, jen si nic nezapamatuje.
  function openStorage(name) {
    try {
      const s = window[name];
      s.setItem('__test', '1');
      s.removeItem('__test');
      return s;
    } catch { return null; }
  }
  const local = openStorage('localStorage');
  const session = openStorage('sessionStorage');
  function storeGet(store, key) {
    try { return store ? store.getItem(key) : null; } catch { return null; }
  }
  function storeSet(store, key, value) {
    try {
      if (!store) return false;
      store.setItem(key, value);
      return true;
    } catch (e) { console.warn('Nelze uložit do prohlížeče:', e); return false; }
  }
  function storeRemove(store, key) {
    try { if (store) store.removeItem(key); } catch { /* nic */ }
  }

  // Klíč: bez zapamatování jen v sessionStorage (zmizí se zavřením karty), se zapamatováním v localStorage
  const rememberedKey = storeGet(local, STORAGE_KEY_API);

  const state = {
    apiKey: rememberedKey || storeGet(session, STORAGE_KEY_API) || '',
    rememberKey: !!rememberedKey,
    trainAbort: null,
    trainJob: null,
    czkRate: parseFloat(storeGet(local, STORAGE_KEY_RATE)) || 23.5,
    trainFiles: [],
    styles: loadSavedStyles(),
    selectedStyleId: null,
    genMode: 't2i',
    refPhoto: null,
    gallery: [],
    sessionImageCount: 0,
    sessionSpendUsd: 0,
    isTraining: false,
    isGenerating: false
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    apiKeyInput: $('apiKeyInput'),
    toggleKeyBtn: $('toggleKeyBtn'),
    saveKeyBtn: $('saveKeyBtn'),
    forgetKeyBtn: $('forgetKeyBtn'),
    rememberKeyCheck: $('rememberKeyCheck'),
    czkRateInput: $('czkRateInput'),
    headerApiStatus: $('headerApiStatus'),
    sessionSpend: $('sessionSpend'),
    sessionSpendCzk: $('sessionSpendCzk'),
    sessionCount: $('sessionCount'),

    trainAlert: $('trainAlert'),
    trainDropzone: $('trainDropzone'),
    trainFileInput: $('trainFileInput'),
    datasetCountBadge: $('datasetCountBadge'),
    clearDatasetBtn: $('clearDatasetBtn'),
    trainThumbGrid: $('trainThumbGrid'),
    styleNameInput: $('styleNameInput'),
    triggerWordInput: $('triggerWordInput'),
    trainStepsSelect: $('trainStepsSelect'),
    trainCaptionCheck: $('trainCaptionCheck'),
    datasetMaxSide: $('datasetMaxSide'),
    trainCostEstimate: $('trainCostEstimate'),
    startTrainBtn: $('startTrainBtn'),
    cancelTrainBtn: $('cancelTrainBtn'),
    trainTimer: $('trainTimer'),
    trainLogPanel: $('trainLogPanel'),

    styleList: $('styleList'),
    exportStylesBtn: $('exportStylesBtn'),
    importStylesBtn: $('importStylesBtn'),
    importStylesInput: $('importStylesInput'),
    manualStyleName: $('manualStyleName'),
    manualStyleTrigger: $('manualStyleTrigger'),
    manualStyleUrl: $('manualStyleUrl'),
    addManualStyleBtn: $('addManualStyleBtn'),

    genAlert: $('genAlert'),
    activeStyleSelect: $('activeStyleSelect'),
    i2iSection: $('i2iSection'),
    refDropzone: $('refDropzone'),
    refFileInput: $('refFileInput'),
    refPhotoPreview: $('refPhotoPreview'),
    refPhotoImg: $('refPhotoImg'),
    refPhotoName: $('refPhotoName'),
    refPhotoDims: $('refPhotoDims'),
    refMaxMp: $('refMaxMp'),
    clearRefBtn: $('clearRefBtn'),
    promptLabel: $('promptLabel'),
    triggerHint: $('triggerHint'),
    promptInput: $('promptInput'),
    autoTriggerCheck: $('autoTriggerCheck'),
    autoCaptionCheck: $('autoCaptionCheck'),
    i2iStrengthWrap: $('i2iStrengthWrap'),
    strengthRange: $('strengthRange'),
    strengthVal: $('strengthVal'),
    resolutionField: $('resolutionField'),
    sizeSelect: $('sizeSelect'),
    numImagesSelect: $('numImagesSelect'),
    loraScaleRange: $('loraScaleRange'),
    loraScaleVal: $('loraScaleVal'),
    stepsInput: $('stepsInput'),
    guidanceInput: $('guidanceInput'),
    seedInput: $('seedInput'),
    genCostEstimate: $('genCostEstimate'),
    genMpEstimate: $('genMpEstimate'),
    generateBtn: $('generateBtn'),
    genTimer: $('genTimer'),

    galleryContainer: $('galleryContainer'),
    avgTimeNote: $('avgTimeNote'),
    clearGalleryBtn: $('clearGalleryBtn'),
    lightbox: $('lightbox'),
    lightboxImg: $('lightboxImg'),
    lightboxClose: $('lightboxClose')
  };

  function loadSavedStyles() {
    try {
      const parsed = JSON.parse(storeGet(local, STORAGE_KEY_STYLES) || '[]');
      return Array.isArray(parsed) ? parsed.filter((s) => s && s.id && s.loraUrl) : [];
    } catch { return []; }
  }

  // Zaplacený trénink, který ještě běží na fal.ai – uložený, aby přežil zavření stránky
  function loadPendingTraining() {
    try {
      const job = JSON.parse(storeGet(local, STORAGE_KEY_PENDING) || 'null');
      const validUrl = (u) => typeof u === 'string' && u.startsWith('https://');
      return job && validUrl(job.statusUrl) && validUrl(job.responseUrl) ? job : null;
    } catch { return null; }
  }
  function savePendingTraining(job) {
    if (job) storeSet(local, STORAGE_KEY_PENDING, JSON.stringify(job));
    else storeRemove(local, STORAGE_KEY_PENDING);
  }

  const isHttpUrl = (u) => /^https?:\/\/\S+$/.test(u);

  // Import přebírá cizí JSON: bez kontroly by chybějící id rozbilo výběr stylu
  // a nečíselná cena shodila vykreslení knihovny (a to i po reloadu, protože se uloží)
  function normalizeImportedStyle(s, usedIds) {
    if (!s || typeof s.loraUrl !== 'string' || !isHttpUrl(s.loraUrl)) return null;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    let id = typeof s.id === 'string' && s.id ? s.id : '';
    if (!id || usedIds.has(id)) id = 'style_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    return {
      id,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : 'Importovaný styl',
      triggerWord: typeof s.triggerWord === 'string' ? s.triggerWord.trim() : '',
      loraUrl: s.loraUrl,
      thumb: typeof s.thumb === 'string' && s.thumb.startsWith('data:image/') ? s.thumb : '',
      steps: num(s.steps),
      imageCount: num(s.imageCount),
      trainCostUsd: num(s.trainCostUsd),
      trainDurationMs: num(s.trainDurationMs),
      captioned: s.captioned === true,
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString()
    };
  }

  function saveStyles() {
    return storeSet(local, STORAGE_KEY_STYLES, JSON.stringify(state.styles));
  }

  const fmtUsd = (v) => '$' + (v >= 1 ? v.toFixed(2) : v.toFixed(3));
  const fmtCzk = (usd) => (usd * state.czkRate).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' Kč';
  function fmtDuration(ms) {
    const sec = ms / 1000;
    if (sec < 60) return sec.toFixed(1).replace('.', ',') + ' s';
    // Zaokrouhlit celé sekundy předem, jinak vznikne „1 min 60 s“
    const total = Math.round(sec);
    return `${Math.floor(total / 60)} min ${total % 60} s`;
  }
  function calcImageCost(width, height) {
    const rawMp = (width * height) / 1_000_000;
    const billedMp = Math.max(1, Math.ceil(rawMp));
    return { rawMp, billedMp, usd: billedMp * PRICE_PER_MP };
  }
  function slugifyTrigger(str) {
    // Nejdřív zkrátit, pak oříznout podtržítka – jinak může trigger končit „_“
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 24).replace(/^_+|_+$/g, '');
  }
  // Česká shoda po číslovce: 1 styl, 2 styly, 5 stylů
  const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
  function showAlert(el, msg, type = 'err') {
    el.textContent = msg;
    el.className = `alert show ${type}`;
  }
  function clearAlert(el) {
    el.className = 'alert';
    el.textContent = '';
  }
  function appendLog(msg, cls = '') {
    els.trainLogPanel.classList.add('active');
    const div = document.createElement('div');
    div.className = `log-line ${cls}`;
    div.textContent = `[${new Date().toLocaleTimeString('cs-CZ')}] ${msg}`;
    els.trainLogPanel.appendChild(div);
    els.trainLogPanel.scrollTop = els.trainLogPanel.scrollHeight;
  }
  function updateSessionStats() {
    els.sessionSpend.textContent = fmtUsd(state.sessionSpendUsd);
    els.sessionSpendCzk.textContent = fmtCzk(state.sessionSpendUsd);
    // Počítadlo relace se nenuluje vyčištěním galerie (stejně jako útrata)
    els.sessionCount.textContent = String(state.sessionImageCount);
    if (state.gallery.length > 0) {
      // durationMs je doba celé dávky – průměrovat po dávkách, ne po obrázcích
      const batches = new Map(state.gallery.map((g) => [g.batchId, g.durationMs]));
      const avgMs = [...batches.values()].reduce((s, d) => s + d, 0) / batches.size;
      els.avgTimeNote.textContent = `Průměrná délka: ${fmtDuration(avgMs)}`;
      els.clearGalleryBtn.style.display = 'inline-flex';
    } else {
      els.avgTimeNote.textContent = '';
      els.clearGalleryBtn.style.display = 'none';
    }
  }

  /* Čistě JS ZIP STORE (bez externích knihoven) */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function createZipBlob(entries) {
    const enc = new TextEncoder();
    const localParts = [], centralParts = [];
    let offset = 0;
    for (const entry of entries) {
      const nameBytes = enc.encode(entry.name);
      const data = entry.data;
      const crc = crc32(data);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, data);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.length + data.length;
    }
    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  /* Zpracování obrázků */
  // Jen formáty, které umí prohlížeč i fal.ai (přetažením jde jinak podstrčit i HEIC, SVG nebo GIF)
  const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Nelze načíst ${file.name}`)); };
      img.src = url;
    });
  }
  // FLUX pracuje jen s rozměry dělitelnými 16 (jinak je server potichu ořízne a obraz se posune).
  // Zároveň nepřekročit limit megapixelů, protože fal.ai účtuje každý započatý MP.
  function fitForFlux(width, height, maxMp) {
    const s = Math.min(1, Math.sqrt((maxMp * 1_000_000) / (width * height)));
    return {
      w: Math.max(256, Math.floor((width * s) / 16) * 16),
      h: Math.max(256, Math.floor((height * s) / 16) * 16)
    };
  }
  async function processImageToBytes(file, maxSide, maxMp = 0) {
    if (maxSide === 0 && maxMp === 0) {
      return { bytes: new Uint8Array(await file.arrayBuffer()), ext: IMAGE_TYPES[file.type] || 'jpg' };
    }
    const { img, url } = await loadImageFromFile(file);
    try {
      let w = img.naturalWidth, h = img.naturalHeight;
      if (maxSide > 0 && Math.max(w, h) > maxSide) {
        const s = maxSide / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      if (maxMp > 0) ({ w, h } = fitForFlux(w, h, maxMp));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      // JPEG nemá průhlednost – bez bílého podkladu by z průhledných PNG vzniklo černé pozadí
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.91));
      if (!blob) throw new Error(`Obrázek ${file.name} se nepodařilo zpracovat (možná je moc velký).`);
      return { bytes: new Uint8Array(await blob.arrayBuffer()), blob, width: w, height: h, ext: 'jpg' };
    } finally { URL.revokeObjectURL(url); }
  }
  async function makeThumbDataUrl(file) {
    const { img, url } = await loadImageFromFile(file);
    try {
      const size = 160;
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const min = Math.min(img.naturalWidth, img.naturalHeight);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (img.naturalWidth - min) / 2, (img.naturalHeight - min) / 2, min, min, 0, 0, size, size);
      return c.toDataURL('image/jpeg', 0.75);
    } finally { URL.revokeObjectURL(url); }
  }

  /* fal.ai REST klient */
  // Chyba s HTTP statusem – podle něj se rozhoduje, jestli je selhání přechodné
  async function httpError(prefix, resp) {
    const err = new Error(`${prefix} (${resp.status}): ${await resp.text()}`);
    err.status = resp.status;
    return err;
  }
  async function falUploadBlob(blob, fileName, contentType) {
    // Stejná adresa, jakou používá oficiální klient @fal-ai/client (rest.fal.ai)
    const initResp = await fetch('https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3', {
      method: 'POST',
      headers: { 'Authorization': `Key ${state.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_name: fileName, content_type: contentType })
    });
    if (!initResp.ok) throw await httpError('Upload init selhal', initResp);
    const { upload_url, file_url } = await initResp.json();
    const putResp = await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': contentType }, body: blob });
    if (!putResp.ok) throw await httpError('Nahrání na CDN selhalo', putResp);
    return file_url;
  }

  // Odeslání a sledování jsou oddělené, aby šlo sledování obnovit i po zavření stránky
  async function falQueueSubmit(endpointId, input) {
    const submitResp = await fetch(`https://queue.fal.run/${endpointId}`, {
      method: 'POST',
      headers: { 'Authorization': `Key ${state.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input)
    });
    if (!submitResp.ok) throw await httpError('Chyba API', submitResp);
    return await submitResp.json();
  }

  async function falQueueRun(endpointId, input, opts = {}) {
    const { status_url, response_url } = await falQueueSubmit(endpointId, input);
    return falQueuePoll(status_url, response_url, opts);
  }

  // Čekání, které jde přerušit (zrušení tréninku, časový limit generování)
  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const onAbort = () => { clearTimeout(t); reject(signal.reason); };
      const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  // Přechodná chyba: úloha na fal.ai běží dál, jen se na ni teď nedá zeptat
  // (výpadek sítě, neúplná odpověď, špatný klíč, přetížení, chyba serveru)
  function isTransient(err) {
    return err instanceof TypeError || err instanceof SyntaxError
      || [401, 403, 408, 429].includes(err?.status) || err?.status >= 500;
  }

  // Dotaz na frontu, který krátký výpadek přečká. Špatný klíč se opakováním nespraví, ten hlásí hned.
  async function falGetJson(url, prefix, signal) {
    const RETRIES = 5;
    for (let attempt = 0; ; attempt++) {
      try {
        const resp = await fetch(url, { headers: { 'Authorization': `Key ${state.apiKey}` }, signal });
        if (!resp.ok) throw await httpError(prefix, resp);
        return await resp.json();
      } catch (err) {
        if (!isTransient(err) || err.status === 401 || err.status === 403 || attempt >= RETRIES) throw err;
        await sleep(1000 * 2 ** attempt, signal);
      }
    }
  }

  // Fronta fal.ai vrací jen IN_QUEUE, IN_PROGRESS a COMPLETED; chyba přijde jako pole `error` u COMPLETED
  async function falQueuePoll(status_url, response_url, { pollMs = 2000, onUpdate, signal } = {}) {
    let seenLogs = 0;
    while (true) {
      await sleep(pollMs, signal);
      const st = await falGetJson(`${status_url}?logs=1`, 'Chyba při kontrole stavu', signal);
      if (onUpdate) {
        const newLogs = Array.isArray(st.logs) ? st.logs.slice(seenLogs) : [];
        seenLogs = Array.isArray(st.logs) ? st.logs.length : seenLogs;
        onUpdate(st, newLogs);
      }
      if (st.status === 'COMPLETED') {
        if (st.error) {
          const err = new Error(`Úloha skončila chybou: ${st.error}`);
          err.type = st.error_type;
          throw err;
        }
        return await falGetJson(response_url, 'Nelze načíst výsledek', signal);
      }
    }
  }

  /* Vykreslování UI */
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function getActiveStyle() {
    return state.styles.find((s) => s.id === state.selectedStyleId) || null;
  }
  function renderApiStatus() {
    els.apiKeyInput.value = state.apiKey;
    els.rememberKeyCheck.checked = state.rememberKey;
    els.czkRateInput.value = state.czkRate;
    renderKeyBadge();
  }
  function renderKeyBadge() {
    const typed = els.apiKeyInput.value.trim();
    if (typed && typed !== state.apiKey) {
      // Uživatel klíč vložil, ale ještě nepotvrdil – jinak by nevěděl, proč jsou tlačítka neaktivní
      els.headerApiStatus.textContent = 'Klíč vložen – klikněte „Použít“';
      els.headerApiStatus.className = 'api-status missing';
    } else if (state.apiKey) {
      els.headerApiStatus.textContent = state.rememberKey ? 'API klíč zapamatován' : 'API klíč aktivní (do zavření karty)';
      els.headerApiStatus.className = 'api-status ok';
    } else {
      els.headerApiStatus.textContent = 'API klíč nenastaven';
      els.headerApiStatus.className = 'api-status missing';
    }
    updateTrainControls();
    updateGenControls();
  }
  function renderDataset() {
    const count = state.trainFiles.length;
    if (count === 0) {
      els.datasetCountBadge.className = 'count-badge';
      els.datasetCountBadge.textContent = '0 / 10–50 obrázků';
    } else if (count < 10) {
      els.datasetCountBadge.className = 'count-badge warn';
      els.datasetCountBadge.textContent = `${count} / 10–50 obrázků (přidejte ještě alespoň ${10 - count})`;
    } else {
      // Víc než 50 nastat nemůže – addTrainFiles další soubory nepřidá
      els.datasetCountBadge.className = 'count-badge ok';
      els.datasetCountBadge.textContent = `${count} obrázků — připraveno k tréninku`;
    }
    els.trainThumbGrid.innerHTML = '';
    state.trainFiles.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'thumb';
      div.innerHTML = `${item.thumb ? `<img src="${item.thumb}" alt="">` : ''}<button type="button" class="thumb-remove" aria-label="Odebrat ${escapeHtml(item.file.name)}">×</button>`;
      div.querySelector('.thumb-remove').addEventListener('click', () => {
        state.trainFiles = state.trainFiles.filter((t) => t !== item);
        renderDataset();
      });
      els.trainThumbGrid.appendChild(div);
    });
    updateTrainControls();
  }
  function updateTrainControls() {
    const steps = parseInt(els.trainStepsSelect.value, 10);
    const usd = steps * PRICE_PER_TRAIN_STEP;
    els.trainCostEstimate.textContent = `${fmtUsd(usd)} (~${fmtCzk(usd)})`;
    const valid = state.trainFiles.length >= 10 && state.trainFiles.length <= 50;
    els.startTrainBtn.disabled = !valid || !state.apiKey.trim() || state.isTraining;
    // Zrušit jde jen úlohu, která už je odeslaná na fal.ai
    els.cancelTrainBtn.hidden = !state.trainAbort;
    els.clearDatasetBtn.disabled = state.trainFiles.length === 0 || state.isTraining;
  }
  function renderStyles() {
    els.styleList.innerHTML = '';
    els.activeStyleSelect.innerHTML = '';
    if (state.styles.length === 0) {
      els.styleList.innerHTML = '<div class="empty-state">Zatím nemáte žádný naučený styl. Nahrajte 10–50 obrázků vlevo a klikněte na „Natrénovat styl“.</div>';
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '— Nejprve natrénujte nebo přidejte styl —';
      els.activeStyleSelect.appendChild(opt);
      els.triggerHint.textContent = '';
      updateGenControls();
      return;
    }
    if (!state.styles.some((s) => s.id === state.selectedStyleId)) state.selectedStyleId = state.styles[0].id;
    state.styles.forEach((style) => {
      const item = document.createElement('div');
      item.className = 'style-item' + (style.id === state.selectedStyleId ? ' selected' : '');
      const thumbHtml = style.thumb
        ? `<img class="style-thumb" src="${escapeHtml(style.thumb)}" alt="">`
        : '<div class="style-thumb" style="display:flex;align-items:center;justify-content:center;font-family:var(--font-mono);font-size:11px;color:var(--ink-faint);">LoRA</div>';
      const costPart = style.trainCostUsd ? fmtUsd(style.trainCostUsd) : 'vlastní';
      const durPart = style.trainDurationMs ? ` · ${fmtDuration(style.trainDurationMs)}` : '';
      const imgPart = style.imageCount ? ` · ${style.imageCount} obr.` : '';
      const capPart = style.captioned ? ' · s popisky' : '';
      item.innerHTML = `
        ${thumbHtml}
        <div class="style-info">
          <div class="style-name">${escapeHtml(style.name)}</div>
          <div class="style-meta">trigger: ${escapeHtml(style.triggerWord || '—')} · ${costPart}${durPart}${imgPart}${capPart}</div>
        </div>
        <button type="button" class="btn btn-danger">Smazat</button>`;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.btn-danger')) return;
        state.selectedStyleId = style.id;
        renderStyles();
      });
      item.querySelector('.btn-danger').addEventListener('click', () => {
        if (!confirm(`Opravdu odebrat styl „${style.name}“?`)) return;
        state.styles = state.styles.filter((s) => s.id !== style.id);
        saveStyles();
        renderStyles();
      });
      els.styleList.appendChild(item);

      const opt = document.createElement('option');
      opt.value = style.id;
      opt.textContent = style.triggerWord ? `${style.name} (${style.triggerWord})` : style.name;
      if (style.id === state.selectedStyleId) opt.selected = true;
      els.activeStyleSelect.appendChild(opt);
    });
    const active = getActiveStyle();
    els.triggerHint.textContent = active?.triggerWord ? `trigger: ${active.triggerWord}` : '';
    updateGenControls();
  }
  function updateGenControls() {
    const n = parseInt(els.numImagesSelect.value, 10) || 1;
    let w = 992, h = 992;
    if (state.genMode === 't2i') {
      [w, h] = els.sizeSelect.value.split('x').map(Number);
    } else if (state.refPhoto) {
      ({ w, h } = fitForFlux(state.refPhoto.width, state.refPhoto.height, parseFloat(els.refMaxMp.value)));
    }
    const single = calcImageCost(w, h);
    const totalUsd = single.usd * n;
    els.genCostEstimate.textContent = `${fmtUsd(totalUsd)} (~${fmtCzk(totalUsd)})`;
    els.genMpEstimate.textContent = `${single.rawMp.toFixed(2).replace('.', ',')} MP · účtováno ${single.billedMp} MP × ${n}`;

    const hasInput = state.genMode === 't2i' ? els.promptInput.value.trim().length > 0 : !!state.refPhoto;
    els.generateBtn.disabled = !getActiveStyle() || !state.apiKey.trim() || !hasInput || state.isGenerating;
  }
  function renderGallery() {
    if (state.gallery.length === 0) {
      els.galleryContainer.innerHTML = '<div class="empty-state">Zatím tu nejsou žádné vygenerované obrázky. Jakmile vygenerujete první, zobrazí se zde i s přesnou cenou a délkou generování.</div>';
      updateSessionStats();
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'gallery-grid';
    state.gallery.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'result-card';
      const gpuSub = item.gpuSeconds != null ? `GPU: ${item.gpuSeconds.toFixed(1).replace('.', ',')} s` : 'celkový čas API';
      const isBatch = item.batchSize > 1;
      card.innerHTML = `
        <div class="result-img-wrap">
          <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.prompt)}">
          <span class="result-mode-badge">${item.mode === 'i2i' ? 'Podle fotky' : 'Z promptu'} · ${escapeHtml(item.styleName)}</span>
          ${item.nsfw ? '<span class="result-nsfw-badge">Zablokováno filtrem obsahu fal.ai (černý obrázek, ale účtuje se)</span>' : ''}
        </div>
        <div class="result-body">
          <div class="metrics-strip">
            <div class="metric-cell">
              <span class="metric-label">Cena obrázku</span>
              <span class="metric-val">${fmtUsd(item.costUsd)}</span>
              <span class="metric-sub">~${fmtCzk(item.costUsd)} (${item.billedMp} MP)</span>
            </div>
            <div class="metric-cell">
              <span class="metric-label">${isBatch ? `Délka dávky (${item.batchSize} obr.)` : 'Délka generování'}</span>
              <span class="metric-val">${fmtDuration(item.durationMs)}</span>
              <span class="metric-sub">${gpuSub}</span>
            </div>
          </div>
          <div class="result-prompt">${escapeHtml(item.prompt)}</div>
          <div class="result-meta">
            <span>${escapeHtml(item.width)}×${escapeHtml(item.height)} px</span>
            <span>LoRA: ${item.loraScale}</span>
            ${item.mode === 'i2i' ? `<span>Síla: ${item.strength}</span>` : ''}
            ${item.seed != null ? `<span>${isBatch ? 'Seed dávky' : 'Seed'}: ${escapeHtml(item.seed)}</span>` : ''}
          </div>
          <div class="result-actions">
            <button type="button" class="btn btn-secondary dl-btn" style="padding:6px 12px;font-size:13px;">Stáhnout</button>
            ${item.refUrl ? '<button type="button" class="btn btn-ghost cmp-btn">Porovnat s fotkou</button>' : ''}
            ${item.seed != null ? `<button type="button" class="btn btn-ghost seed-btn" title="${isBatch ? `Jednotlivou variantu z dávky seed nezopakuje – nastaví se celá dávka ${item.batchSize} obrázků` : ''}">${isBatch ? 'Použít seed dávky' : 'Použít seed'}</button>` : ''}
          </div>
        </div>`;
      const imgEl = card.querySelector('.result-img-wrap img');
      card.querySelector('.result-img-wrap').addEventListener('click', () => {
        els.lightboxImg.src = imgEl.src;
        els.lightbox.classList.add('open');
      });
      card.querySelector('.dl-btn').addEventListener('click', async () => {
        try {
          const blob = await (await fetch(item.url)).blob();
          const u = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = u;
          a.download = `${slugifyTrigger(item.styleName).toLowerCase() || 'obrazek'}-${item.seed ?? Date.now()}${isBatch ? `-${item.variant}` : ''}.png`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(u), 1500);
        } catch { window.open(item.url, '_blank', 'noopener'); }
      });
      const cmpBtn = card.querySelector('.cmp-btn');
      if (cmpBtn) {
        let orig = false;
        cmpBtn.addEventListener('click', () => {
          orig = !orig;
          imgEl.src = orig ? item.refUrl : item.url;
          cmpBtn.textContent = orig ? 'Zobrazit výsledek' : 'Porovnat s fotkou';
        });
      }
      const seedBtn = card.querySelector('.seed-btn');
      if (seedBtn) seedBtn.addEventListener('click', () => {
        els.seedInput.value = item.seed;
        // Stejný seed dá stejný výsledek jen se stejným počtem variant
        els.numImagesSelect.value = String(item.batchSize || 1);
        updateGenControls();
        els.seedInput.closest('details').open = true; // seed je ve sbaleném panelu, jinak by focus nefungoval
        els.seedInput.focus();
      });
      grid.appendChild(card);
    });
    els.galleryContainer.innerHTML = '';
    els.galleryContainer.appendChild(grid);
    updateSessionStats();
  }

  /* Akce: trénink */
  async function addTrainFiles(fileList) {
    clearAlert(els.trainAlert);
    // Stejný soubor přidaný dvakrát by v datasetu jen zkresloval styl
    const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;
    const known = new Set(state.trainFiles.map((t) => fileKey(t.file)));
    const added = [], notes = [], broken = [];
    let duplicates = 0, unsupported = 0, overLimit = 0;
    for (const file of Array.from(fileList)) {
      if (!IMAGE_TYPES[file.type]) { unsupported++; continue; }
      if (known.has(fileKey(file))) { duplicates++; continue; }
      if (state.trainFiles.length >= 50) { overLimit++; continue; }
      known.add(fileKey(file));
      const item = { file, thumb: '' };
      state.trainFiles.push(item);
      added.push(item);
    }
    renderDataset();

    // Malé náhledy místo originálů: 50 fotek z mobilu v plném rozlišení by zabralo gigabajty paměti.
    // Zároveň se hned pozná poškozený soubor, ne až uprostřed přípravy tréninku.
    for (const item of added) {
      try { item.thumb = await makeThumbDataUrl(item.file); }
      catch {
        broken.push(item.file.name);
        state.trainFiles = state.trainFiles.filter((t) => t !== item);
      }
    }
    if (added.length) renderDataset();

    if (overLimit) notes.push(`Maximum je 50 obrázků, ${overLimit} se už nevešlo.`);
    if (unsupported) notes.push(`Nepodporovaný formát: ${plural(unsupported, 'soubor', 'soubory', 'souborů')} (jde jen JPG, PNG a WebP).`);
    if (broken.length) notes.push(`Nejde otevřít: ${broken.join(', ')}.`);
    if (duplicates) notes.push(`Přeskočeno: ${plural(duplicates, 'duplicitní soubor', 'duplicitní soubory', 'duplicitních souborů')}.`);
    if (notes.length) showAlert(els.trainAlert, notes.join(' '), overLimit || unsupported || broken.length ? 'err' : 'ok');
  }
  // Popis obsahu tréninkového obrázku. Záměrně bez stylu a techniky:
  // kdyby popisek říkal „pencil sketch“, styl by se navázal na tato slova místo na trigger.
  const TRAIN_CAPTION_PROMPT = 'Describe only the content of this image in one sentence of at most 30 words: '
    + 'the subjects, their pose, clothing and expression, objects, setting and composition. '
    + 'Do not mention the art style, medium, technique, lines, shading or colors, and do not say it is a drawing, '
    + 'sketch, illustration, painting or photo. Start directly with the subject, for example: '
    + '"a woman sitting on a chair with her legs crossed, looking to the left".';

  // Nástupce ukončeného fal-ai/any-llm/vision; model je stejný, jaký měl jako výchozí
  const TRAIN_CAPTION_ENDPOINT = 'openrouter/router/vision';
  const TRAIN_CAPTION_MODEL = 'google/gemini-3.1-flash-lite';

  async function captionTrainingImage(file) {
    // Menší kopie stačí a nahraje se rychleji
    const p = await processImageToBytes(file, 768, 0);
    const url = await falUploadBlob(p.blob, `caption_${Date.now()}.jpg`, 'image/jpeg');
    const res = await falQueueRun(TRAIN_CAPTION_ENDPOINT, {
      model: TRAIN_CAPTION_MODEL, prompt: TRAIN_CAPTION_PROMPT, image_urls: [url], temperature: 0.2
    }, {
      pollMs: 800, signal: AbortSignal.timeout(120_000)
    });
    const caption = String(res?.output || '').replace(/\s+/g, ' ').replace(/^["'\s]+|["'.\s]+$/g, '').trim();
    // Prázdná odpověď je taky selhání, jinak by se do statistiky nezapočítala
    if (!caption) throw new Error('Model vrátil prázdný popis.');
    return caption;
  }

  // Popíše celý dataset (4 obrázky současně). Pár selhání nevadí – ty obrázky dostanou jen trigger.
  async function captionDataset(files, triggerWord) {
    const captions = new Array(files.length).fill('');
    const maxFailed = files.length / 5;
    let done = 0, failed = 0, next = 0, lastError = null;
    appendLog(`Popisuji obsah ${files.length} obrázků (${TRAIN_CAPTION_ENDPOINT})…`, 'info');
    const worker = async () => {
      // Když je jasné, že popisování nefunguje, nemá smysl zkoušet (a platit) zbytek
      while (next < files.length && failed <= maxFailed) {
        const i = next++;
        try { captions[i] = await captionTrainingImage(files[i]); }
        catch (e) { failed++; lastError = e; console.warn('Popisek selhal:', e); }
        done++;
        if (done % 10 === 0 || done === files.length) appendLog(`Popsáno ${done}/${files.length}…`);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (failed > maxFailed) {
      throw new Error(`Popisování obrázků nefunguje (${lastError.message}). Zkuste to znovu, nebo popisky vypněte.`);
    }
    if (failed) appendLog(`Bez popisku (selhal): ${failed} z ${files.length} – tyto obrázky dostanou jen klíčové slovo.`, 'err');
    // Za klíčovým slovem pokračuje věta malým písmenem („STYL_X, a woman…“)
    return captions.map((c) => (c ? `${triggerWord}, ${c.charAt(0).toLowerCase()}${c.slice(1)}` : triggerWord));
  }

  async function runTraining() {
    clearAlert(els.trainAlert);
    // Snapshot datasetu – uživatel může během tréninku mazat náhledy, to nesmí rozbít běžící smyčku
    const files = state.trainFiles.map((t) => t.file);
    const count = files.length;
    if (count < 10 || count > 50) return showAlert(els.trainAlert, 'Nahrajte prosím 10 až 50 obrázků.');

    // Starší zaplacený trénink, u kterého se jen přerušilo sledování: nový by přepsal jeho záznam a styl by se ztratil
    const unfinished = loadPendingTraining();
    if (unfinished && !confirm(`Trénink „${unfinished.styleName}“ možná na fal.ai ještě běží. Když spustíte nový, tenhle už nedohledáme.\n\nOpravdu ho zahodit? (Zrušit = nejdřív dokončit ten starší)`)) {
      return resumePendingTraining();
    }

    const typedName = els.styleNameInput.value.trim();
    const styleName = typedName || `Styl ${new Date().toLocaleDateString('cs-CZ')}`;
    // Trigger z data („STYL_STYL_9_12_2026“) je dlouhý a plný číslic, model se ho učí špatně.
    // Bez názvu proto krátké náhodné slovo z písmen.
    const randomWord = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPRSTUVXZ'[Math.floor(Math.random() * 21)]).join('');
    // Slug může vyjít prázdný (samá interpunkce, nelatinkové písmo) – i pak je potřeba platné slovo
    const triggerWord = slugifyTrigger(els.triggerWordInput.value)
      || slugifyTrigger(`STYL_${slugifyTrigger(typedName) || randomWord()}`);
    const steps = parseInt(els.trainStepsSelect.value, 10) || 1000;
    const maxSide = parseInt(els.datasetMaxSide.value, 10);
    const trainCostUsd = steps * PRICE_PER_TRAIN_STEP;
    const useCaptions = els.trainCaptionCheck.checked;

    setTrainingBusy(true);
    els.trainLogPanel.innerHTML = '';
    // Date.now místo performance.now – čas startu musí dávat smysl i po obnovení stránky
    const startedAt = Date.now();
    const timer = startTrainTimer(startedAt);
    let job = null;

    try {
      appendLog(`Připravuji ${count} obrázků (max rozměr: ${maxSide ? maxSide + ' px' : 'původní'})…`, 'info');
      const entries = [];
      for (let i = 0; i < count; i++) {
        const p = await processImageToBytes(files[i], maxSide, 0);
        entries.push({ name: `img_${String(i + 1).padStart(3, '0')}.${p.ext}`, data: p.bytes });
      }

      // Popisky: každý obrázek dostane „TRIGGER, popis obsahu“ ve stejnojmenném .txt.
      // Model se pak naučí jen techniku (navázanou na trigger), ne obsah datasetu.
      if (useCaptions) {
        const captions = await captionDataset(files, triggerWord);
        appendLog(`Ukázka popisku: „${captions.find((c) => c !== triggerWord) || triggerWord}“`, 'info');
        const enc = new TextEncoder();
        captions.forEach((text, i) => {
          entries.push({ name: entries[i].name.replace(/\.[^.]+$/, '.txt'), data: enc.encode(text) });
        });
      }
      const zipBlob = createZipBlob(entries);
      // Nad ~90 MB oficiální klient přepíná na vícedílný upload, který tu není – raději to říct předem
      if (zipBlob.size > 90 * 1048576) {
        throw new Error(`ZIP má ${(zipBlob.size / 1048576).toFixed(0)} MB, maximum je 90 MB. Zvolte menší rozlišení nebo méně obrázků.`);
      }
      appendLog(`ZIP archiv připraven (${(zipBlob.size / 1048576).toFixed(2)} MB). Nahrávám na fal.ai CDN…`, 'info');
      const zipUrl = await falUploadBlob(zipBlob, `style_dataset_${Date.now()}.zip`, 'application/zip');
      // Náhled teď, dokud máme soubory – po obnovení stránky už nebudou k dispozici
      const thumb = await makeThumbDataUrl(files[0]).catch(() => '');
      appendLog(`Nahráno. Spouštím trénink (${steps} kroků, trigger: ${triggerWord}, ${useCaptions ? 's popisky' : 'bez popisků'})…`, 'info');

      // is_style podle dokumentace fal.ai vypíná vlastní popisky a použije jen trigger –
      // s popisky proto trénujeme bez něj (a bez masek, ty jsou pro portréty).
      const { status_url, response_url, cancel_url } = await falQueueSubmit('fal-ai/flux-lora-fast-training', {
        images_data_url: zipUrl, steps, trigger_word: triggerWord, is_style: !useCaptions, create_masks: false
      });
      job = {
        statusUrl: status_url, responseUrl: response_url,
        cancelUrl: cancel_url || status_url.replace(/\/status$/, '/cancel'),
        styleName, triggerWord, steps, imageCount: count, trainCostUsd, thumb, startedAt, captioned: useCaptions
      };
      savePendingTraining(job);
      appendLog('Úloha přijata na fal.ai. Stránku teď můžete zavřít – po návratu se sledování tréninku obnoví.', 'info');
    } catch (err) {
      appendLog(`CHYBA: ${err.message}`, 'err');
      showAlert(els.trainAlert, `Trénink se nezdařil: ${err.message}`, 'err');
    } finally {
      clearInterval(timer);
      els.trainTimer.textContent = '';
    }

    if (job) await watchTraining(job);
    else setTrainingBusy(false);
  }

  // Sledování běžícího tréninku – volá se po odeslání i po obnovení stránky
  async function watchTraining(job) {
    state.trainAbort = new AbortController();
    state.trainJob = job;
    setTrainingBusy(true);
    const timer = startTrainTimer(job.startedAt);
    let lastQueuePos = null;

    try {
      const result = await falQueuePoll(job.statusUrl, job.responseUrl, {
        pollMs: 3000,
        signal: state.trainAbort.signal,
        onUpdate: (st, logs) => {
          // Pozici ve frontě vypsat jen při změně, ne každé 3 s
          if (st.status === 'IN_QUEUE' && st.queue_position != null && st.queue_position !== lastQueuePos) {
            lastQueuePos = st.queue_position;
            appendLog(`Ve frontě (pozice ${st.queue_position})…`);
          }
          logs.forEach((l) => l?.message && appendLog(l.message));
        }
      });

      const loraUrl = result?.diffusers_lora_file?.url;
      if (!loraUrl) throw new Error('API nevrátilo URL natrénovaného LoRA souboru.');
      const durationMs = Date.now() - job.startedAt;

      // Načíst knihovnu znovu: jiná otevřená záložka mohla stejný trénink mezitím dokončit a uložit
      state.styles = loadSavedStyles();
      let style = state.styles.find((s) => s.loraUrl === loraUrl);
      if (!style) {
        style = {
          id: 'style_' + Date.now(), name: job.styleName, triggerWord: job.triggerWord, loraUrl,
          thumb: job.thumb, steps: job.steps, imageCount: job.imageCount, trainCostUsd: job.trainCostUsd,
          trainDurationMs: durationMs, createdAt: new Date().toISOString(), captioned: !!job.captioned
        };
        state.styles.unshift(style);
        state.sessionSpendUsd += job.trainCostUsd;
      }
      state.selectedStyleId = style.id;
      // Záznam o tréninku smazat, až když je styl opravdu uložený
      const saved = saveStyles();
      if (saved) savePendingTraining(null);
      renderStyles();
      updateSessionStats();
      appendLog(`Hotovo za ${fmtDuration(durationMs)}. Cena: ${fmtUsd(job.trainCostUsd)} (~${fmtCzk(job.trainCostUsd)}).`, 'ok');
      showAlert(els.trainAlert, `Styl „${job.styleName}“ byl úspěšně natrénován (${fmtDuration(durationMs)}, ${fmtUsd(job.trainCostUsd)}) a aktivován.`, 'ok');
      if (!saved) showAlert(els.trainAlert, `Styl „${job.styleName}“ je hotový, ale prohlížeč ho odmítl uložit. Stáhněte si ho hned tlačítkem Export, jinak po zavření stránky zmizí.`, 'err');
    } catch (err) {
      // Přechodné chyby (výpadek spojení, špatný klíč, chyba serveru) úlohu na fal.ai nezastaví –
      // záznam necháme, aby šlo sledování obnovit. Ostatní chyby jsou konečné.
      if (err?.name === 'AbortError' || err.type === 'client_cancelled') {
        savePendingTraining(null);
        appendLog('Trénink zrušen.', 'err');
        showAlert(els.trainAlert, 'Trénink byl zrušen. Pokud už na fal.ai běžel, může být částečně účtován.', 'err');
      } else if (isTransient(err)) {
        appendLog(`Sledování přerušeno: ${err.message}`, 'err');
        showAlert(els.trainAlert, `Sledování tréninku se přerušilo (${err.message}). Trénink na fal.ai běží dál – obnovte stránku a sledování se obnoví.`, 'err');
      } else {
        savePendingTraining(null);
        appendLog(`CHYBA: ${err.message}`, 'err');
        showAlert(els.trainAlert, `Trénink se nezdařil: ${err.message}`, 'err');
      }
    } finally {
      clearInterval(timer);
      els.trainTimer.textContent = '';
      state.trainAbort = null;
      state.trainJob = null;
      setTrainingBusy(false);
    }
  }

  async function cancelTraining() {
    const job = state.trainJob;
    if (!job || !state.trainAbort) return;
    if (!confirm('Zrušit trénink? Pokud ještě čeká ve frontě, nic nezaplatíte. Pokud už běží, fal.ai se ho pokusí zastavit.')) return;
    let status = 0;
    try {
      const resp = await fetch(job.cancelUrl, { method: 'PUT', headers: { 'Authorization': `Key ${state.apiKey}` } });
      status = resp.status;
    } catch { /* bez spojení zůstane status 0 */ }
    // Mezitím mohl trénink doběhnout – nebo vyměnit úlohu – pak už není co rušit
    if (state.trainJob !== job) return;
    // 200 = vyřazeno z fronty, 404 = úloha neexistuje: konec sledování.
    if (status === 200 || status === 404) return state.trainAbort?.abort();
    // Jinak sledovat dál: 202 je jen žádost (trénink může doběhnout) a 400 znamená, že je hotovo.
    // Kdyby se sledování ukončilo hned, zaplacený styl by se ztratil.
    if (status === 202) appendLog('Žádost o zrušení odeslána, čekám na potvrzení…', 'info');
    else if (status === 400) appendLog('Trénink už doběhl, zrušit nejde. Načítám hotový styl…', 'info');
    else showAlert(els.trainAlert, 'Zrušení se nepodařilo odeslat, trénink běží dál. Zkuste to prosím znovu.', 'err');
  }

  function resumePendingTraining() {
    const job = loadPendingTraining();
    if (!job || state.isTraining) return;
    // Starší záznamy bez cancelUrl (adresa se dá odvodit ze status URL)
    job.cancelUrl = job.cancelUrl || job.statusUrl.replace(/\/status$/, '/cancel');
    if (!state.apiKey.trim()) {
      showAlert(els.trainAlert, `Rozdělaný trénink „${job.styleName}“ čeká na API klíč. Uložte klíč a sledování se obnoví.`, 'err');
      return;
    }
    clearAlert(els.trainAlert);
    els.trainLogPanel.innerHTML = '';
    appendLog(`Obnovuji sledování tréninku „${job.styleName}“ (spuštěn ${new Date(job.startedAt).toLocaleString('cs-CZ')})…`, 'info');
    watchTraining(job);
  }

  function setTrainingBusy(busy) {
    state.isTraining = busy;
    updateTrainControls();
  }

  function startTrainTimer(startedAt) {
    const tick = () => { els.trainTimer.textContent = `Probíhá: ${fmtDuration(Date.now() - startedAt)}`; };
    tick();
    return setInterval(tick, 500);
  }

  /* Akce: generování */
  async function setRefPhoto(file) {
    clearAlert(els.genAlert);
    if (!IMAGE_TYPES[file.type]) return showAlert(els.genAlert, 'Tenhle formát neumím. Nahrajte prosím JPG, PNG nebo WebP.');
    let loaded;
    try { loaded = await loadImageFromFile(file); }
    catch (err) { return showAlert(els.genAlert, `${err.message}. Soubor je nejspíš poškozený.`); }
    // Starou fotku zahodit, až když se nová opravdu načetla
    if (state.refPhoto?.url) URL.revokeObjectURL(state.refPhoto.url);
    const { img, url } = loaded;
    state.refPhoto = { file, url, name: file.name, width: img.naturalWidth, height: img.naturalHeight };
    els.refPhotoImg.src = url;
    els.refPhotoName.textContent = file.name;
    els.refPhotoDims.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
    els.refPhotoPreview.style.display = 'flex';
    updateGenControls();
  }
  // Doplní klíčové slovo stylu, pokud v promptu chybí. Prázdný prompt (fotka bez popisu) dostane aspoň obecný základ.
  function buildStylePrompt(base, style) {
    const trigger = style.triggerWord;
    if (!base) return trigger ? `An artwork in the style of ${trigger}` : 'An artwork';
    if (!els.autoTriggerCheck.checked || !trigger) return base;
    const re = new RegExp(trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    return re.test(base) ? base : `${base.replace(/[.\s]+$/, '')}, in the style of ${trigger}`;
  }

  // Popis fotky modelem Florence-2 na fal.ai (podle ceníku prakticky zdarma)
  async function describePhoto(imageUrl) {
    const res = await falQueueRun('fal-ai/florence-2-large/detailed-caption', { image_url: imageUrl }, {
      pollMs: 700, signal: AbortSignal.timeout(90_000)
    });
    const caption = String(res?.results || '').replace(/\s+/g, ' ').trim();
    if (!caption) throw new Error('Popis fotky se nepodařil – zkuste napsat do promptu, co na fotce je.');
    return caption;
  }

  async function runGeneration() {
    clearAlert(els.genAlert);
    const style = getActiveStyle();
    if (!style) return showAlert(els.genAlert, 'Nejprve vyberte nebo natrénujte výtvarný styl.');
    // Režim si zapamatovat – uživatel může během generování přepnout záložku
    const mode = state.genMode;
    const userPrompt = els.promptInput.value.trim();
    if (mode === 't2i' && !userPrompt) return showAlert(els.genAlert, 'Zadejte textový prompt.');
    if (mode === 'i2i' && !state.refPhoto) return showAlert(els.genAlert, 'Nahrajte předlohovou fotografii.');

    const loraScale = parseFloat(els.loraScaleRange.value) || 1.0;
    const numImages = parseInt(els.numImagesSelect.value, 10) || 1;
    // Hodnoty mimo rozsah inputu by API odmítlo – oříznout na min/max z HTML
    const clamp = (v, el) => Math.min(Number(el.max), Math.max(Number(el.min), v));
    const numSteps = clamp(parseInt(els.stepsInput.value, 10) || 28, els.stepsInput);
    const guidance = clamp(parseFloat(els.guidanceInput.value) || 3.5, els.guidanceInput);
    const seed = els.seedInput.value.trim() !== '' ? parseInt(els.seedInput.value.trim(), 10) : undefined;
    const strength = parseFloat(els.strengthRange.value) || 0.7;

    state.isGenerating = true;
    updateGenControls();
    const startedAt = performance.now();
    let phase = 'Generuji';
    const timer = setInterval(() => { els.genTimer.textContent = `${phase}: ${fmtDuration(performance.now() - startedAt)}`; }, 100);

    let refPreviewUrl = null;
    let prompt = userPrompt;
    try {
      let endpointId = 'fal-ai/flux-lora';
      const payload = {
        loras: [{ path: style.loraUrl, scale: loraScale }],
        num_images: numImages, num_inference_steps: numSteps, guidance_scale: guidance,
        output_format: 'png', enable_safety_checker: true
      };
      if (seed !== undefined && !Number.isNaN(seed)) payload.seed = seed;

      if (mode === 't2i') {
        const [width, height] = els.sizeSelect.value.split('x').map(Number);
        payload.image_size = { width, height };
      } else {
        endpointId = 'fal-ai/flux-lora/image-to-image';
        payload.strength = strength;
        // Vlastní URL pro galerii – state.refPhoto.url se zruší při výměně fotky a porovnání by pak ukazovalo rozbitý obrázek
        refPreviewUrl = URL.createObjectURL(state.refPhoto.file);
        // Fotku vždy zmenšit na zvolený limit: 12MP fotka z mobilu by stála 13× víc a FLUX v takovém rozlišení nefunguje dobře
        const p = await processImageToBytes(state.refPhoto.file, 0, parseFloat(els.refMaxMp.value));
        payload.image_url = await falUploadBlob(p.blob, `ref_${Date.now()}.jpg`, 'image/jpeg');
        // Velikost výstupu explicitně – bez ní API nezaručuje, že odpovídá fotce, a odhad ceny by nemusel sedět
        payload.image_size = { width: p.width, height: p.height };

        // Bez popisu obsahu model nekreslí fotku, ale to, co se naučil z datasetu
        // (u stylu trénovaného jen na klíčové slovo je v něm „zapečený“ i obsah tréninkových obrázků)
        if (els.autoCaptionCheck.checked) {
          phase = 'Popisuji fotku';
          const caption = await describePhoto(payload.image_url);
          prompt = userPrompt ? `${caption} ${userPrompt}` : caption;
          phase = 'Generuji';
        }
      }

      payload.prompt = buildStylePrompt(prompt, style);
      prompt = payload.prompt;

      const result = await falQueueRun(endpointId, payload, { pollMs: 1000, signal: AbortSignal.timeout(GEN_TIMEOUT_MS) });
      const totalDurationMs = performance.now() - startedAt;
      const images = result?.images || [];
      if (images.length === 0) throw new Error('API nevrátilo žádný obrázek.');
      state.sessionImageCount += images.length;

      const gpuSec = typeof result?.timings?.inference === 'number' ? result.timings.inference : null;
      const outSeed = result?.seed ?? seed ?? null;
      const batchId = 'batch_' + Date.now();
      const nsfwFlags = Array.isArray(result?.has_nsfw_concepts) ? result.has_nsfw_concepts : [];

      images.forEach((imgObj, i) => {
        const w = imgObj.width || payload.image_size.width, h = imgObj.height || payload.image_size.height;
        const cost = calcImageCost(w, h);
        state.sessionSpendUsd += cost.usd;
        state.gallery.unshift({
          url: imgObj.url, refUrl: refPreviewUrl, width: w, height: h,
          billedMp: cost.billedMp, costUsd: cost.usd, durationMs: totalDurationMs, gpuSeconds: gpuSec,
          prompt, mode, styleName: style.name, loraScale,
          strength: mode === 'i2i' ? strength : null, seed: outSeed,
          batchId, batchSize: images.length, variant: i + 1, nsfw: nsfwFlags[i] === true
        });
      });
      renderGallery();
      if (nsfwFlags.some(Boolean)) {
        showAlert(els.genAlert, 'Některé obrázky zablokoval filtr obsahu fal.ai – vrátil černý obrázek, který se přesto účtuje. Zkuste upravit prompt.', 'err');
      }
    } catch (err) {
      if (refPreviewUrl) URL.revokeObjectURL(refPreviewUrl);
      const msg = err?.name === 'TimeoutError'
        ? `${phase === 'Generuji' ? 'Generování' : 'Popis fotky'} trvá příliš dlouho, čekání jsem ukončil. Zkuste to znovu později.`
        : err.message;
      showAlert(els.genAlert, `Generování se nezdařilo: ${msg}`, 'err');
    } finally {
      clearInterval(timer);
      els.genTimer.textContent = '';
      state.isGenerating = false;
      updateGenControls();
    }
  }

  /* Události */
  els.toggleKeyBtn.addEventListener('click', () => {
    const p = els.apiKeyInput.type === 'password';
    els.apiKeyInput.type = p ? 'text' : 'password';
    els.toggleKeyBtn.textContent = p ? 'Skrýt' : 'Zobrazit';
  });
  // Klíč se nikam neposílá kromě fal.ai. Uloží se jen v tomto prohlížeči:
  // bez zapamatování do sessionStorage (zmizí se zavřením karty), jinak do localStorage.
  function persistApiKey() {
    storeRemove(local, STORAGE_KEY_API);
    storeRemove(session, STORAGE_KEY_API);
    if (!state.apiKey) return;
    storeSet(state.rememberKey ? local : session, STORAGE_KEY_API, state.apiKey);
  }
  function applyApiKey() {
    state.apiKey = els.apiKeyInput.value.trim();
    state.rememberKey = els.rememberKeyCheck.checked;
    persistApiKey();
    renderApiStatus();
    resumePendingTraining();
  }
  els.saveKeyBtn.addEventListener('click', applyApiKey);
  els.apiKeyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyApiKey(); });
  els.apiKeyInput.addEventListener('input', renderKeyBadge);
  els.rememberKeyCheck.addEventListener('change', () => {
    state.rememberKey = els.rememberKeyCheck.checked;
    persistApiKey();
    renderKeyBadge();
  });
  els.forgetKeyBtn.addEventListener('click', () => {
    state.apiKey = '';
    state.rememberKey = false;
    persistApiKey();
    renderApiStatus();
  });
  els.cancelTrainBtn.addEventListener('click', cancelTraining);
  // Během přípravy a nahrávání datasetu ještě není co obnovit, a generování se neobnovuje vůbec –
  // zavření stránky by zahodilo práci i zaplacený obrázek
  window.addEventListener('beforeunload', (e) => {
    if ((state.isTraining && !state.trainAbort) || state.isGenerating) { e.preventDefault(); e.returnValue = ''; }
  });
  els.czkRateInput.addEventListener('input', () => {
    const v = parseFloat(els.czkRateInput.value);
    if (v > 0) {
      state.czkRate = v;
      storeSet(local, STORAGE_KEY_RATE, String(v));
      updateTrainControls(); updateGenControls(); updateSessionStats();
    }
  });
  // Galerii překreslit až po dopsání kurzu, ne při každém stisku klávesy
  els.czkRateInput.addEventListener('change', renderGallery);
  els.styleNameInput.addEventListener('input', () => {
    if (!els.triggerWordInput.dataset.touched) {
      // Celý trigger projde slugify najednou, aby v poli byl přesně ten, který se pošle do API
      const slug = slugifyTrigger(els.styleNameInput.value);
      els.triggerWordInput.value = slug ? slugifyTrigger(`STYL_${slug}`) : '';
    }
  });
  els.triggerWordInput.addEventListener('input', () => {
    els.triggerWordInput.dataset.touched = els.triggerWordInput.value.trim() ? '1' : '';
  });
  // Po dopsání ukázat přesně to slovo, které se pošle do API
  els.triggerWordInput.addEventListener('change', () => {
    els.triggerWordInput.value = slugifyTrigger(els.triggerWordInput.value);
  });

  els.trainDropzone.addEventListener('click', () => els.trainFileInput.click());
  els.trainFileInput.addEventListener('change', (e) => { addTrainFiles(e.target.files); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => els.trainDropzone.addEventListener(ev, (e) => { e.preventDefault(); els.trainDropzone.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach((ev) => els.trainDropzone.addEventListener(ev, (e) => { e.preventDefault(); els.trainDropzone.classList.remove('dragover'); }));
  els.trainDropzone.addEventListener('drop', (e) => addTrainFiles(e.dataTransfer.files));

  els.clearDatasetBtn.addEventListener('click', () => {
    state.trainFiles = [];
    renderDataset();
  });
  els.trainStepsSelect.addEventListener('change', updateTrainControls);
  els.startTrainBtn.addEventListener('click', runTraining);

  els.addManualStyleBtn.addEventListener('click', () => {
    const name = els.manualStyleName.value.trim();
    // Cizí LoRA má trigger přesně takový, s jakým byla trénována – neupravovat (velikost písmen, diakritika); může být i prázdný
    const triggerWord = els.manualStyleTrigger.value.trim();
    const loraUrl = els.manualStyleUrl.value.trim();
    if (!name || !isHttpUrl(loraUrl)) return showAlert(els.trainAlert, 'Zadejte název stylu a platnou URL (.safetensors).');
    const s = { id: 'style_' + Date.now(), name, triggerWord, loraUrl, thumb: '', createdAt: new Date().toISOString() };
    state.styles.unshift(s); state.selectedStyleId = s.id;
    saveStyles(); renderStyles();
    els.manualStyleName.value = els.manualStyleTrigger.value = els.manualStyleUrl.value = '';
    clearAlert(els.trainAlert);
  });
  els.exportStylesBtn.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.styles, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = `stylovy-atelier-styly-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  els.importStylesBtn.addEventListener('click', () => els.importStylesInput.click());
  els.importStylesInput.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (!Array.isArray(parsed)) throw new Error('Neplatný formát JSON.');
      const seen = new Set(state.styles.map((s) => s.loraUrl));
      const ids = new Set(state.styles.map((s) => s.id));
      let added = 0;
      for (const s of parsed) {
        const style = normalizeImportedStyle(s, ids);
        if (!style || seen.has(style.loraUrl)) continue;
        state.styles.push(style); seen.add(style.loraUrl); ids.add(style.id); added++;
      }
      saveStyles(); renderStyles();
      showAlert(els.trainAlert, added ? `Import hotový: ${plural(added, 'nový styl', 'nové styly', 'nových stylů')}.` : 'V souboru není žádný nový styl.', 'ok');
    } catch (err) { showAlert(els.trainAlert, `Import selhal: ${err.message}`); }
    e.target.value = '';
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      state.genMode = btn.dataset.mode;
      const isI2I = state.genMode === 'i2i';
      els.i2iSection.style.display = isI2I ? 'block' : 'none';
      els.i2iStrengthWrap.style.display = isI2I ? 'block' : 'none';
      els.resolutionField.style.display = isI2I ? 'none' : 'flex';
      els.promptLabel.textContent = isI2I ? 'Doplňující prompt (volitelné — např. úprava scény)' : 'Textový prompt (doporučeno anglicky)';
      els.promptInput.placeholder = isI2I
        ? 'např. at golden hour, soft light'
        : 'např. A quiet Prague street in autumn rain, warm streetlamps reflecting on cobblestones';
      updateGenControls();
    });
  });

  els.activeStyleSelect.addEventListener('change', () => { state.selectedStyleId = els.activeStyleSelect.value; renderStyles(); });
  els.refDropzone.addEventListener('click', () => els.refFileInput.click());
  els.refFileInput.addEventListener('change', (e) => { if (e.target.files[0]) setRefPhoto(e.target.files[0]); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => els.refDropzone.addEventListener(ev, (e) => { e.preventDefault(); els.refDropzone.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach((ev) => els.refDropzone.addEventListener(ev, (e) => { e.preventDefault(); els.refDropzone.classList.remove('dragover'); }));
  els.refDropzone.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) setRefPhoto(e.dataTransfer.files[0]); });

  els.clearRefBtn.addEventListener('click', () => {
    if (state.refPhoto?.url) URL.revokeObjectURL(state.refPhoto.url);
    state.refPhoto = null;
    els.refPhotoPreview.style.display = 'none';
    updateGenControls();
  });
  els.refMaxMp.addEventListener('change', updateGenControls);
  els.promptInput.addEventListener('input', updateGenControls);
  els.sizeSelect.addEventListener('change', updateGenControls);
  els.numImagesSelect.addEventListener('change', updateGenControls);
  els.strengthRange.addEventListener('input', () => { els.strengthVal.textContent = parseFloat(els.strengthRange.value).toFixed(2); });
  els.loraScaleRange.addEventListener('input', () => { els.loraScaleVal.textContent = parseFloat(els.loraScaleRange.value).toFixed(2); });
  els.generateBtn.addEventListener('click', runGeneration);
  els.clearGalleryBtn.addEventListener('click', () => {
    state.gallery.forEach((g) => { if (g.refUrl) URL.revokeObjectURL(g.refUrl); });
    state.gallery = [];
    renderGallery();
  });

  // Soubor upuštěný mimo dropzónu by prohlížeč otevřel místo aplikace – a s ním by zmizel rozdělaný dataset
  ['dragover', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => e.preventDefault()));
  // Dropzóny jsou divy – ovládání klávesnicí (Enter / mezerník) je potřeba doplnit ručně
  [[els.trainDropzone, els.trainFileInput], [els.refDropzone, els.refFileInput]].forEach(([zone, input]) => {
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
  });

  const closeLb = () => { els.lightbox.classList.remove('open'); els.lightboxImg.src = ''; };
  els.lightboxClose.addEventListener('click', closeLb);
  els.lightbox.addEventListener('click', (e) => { if (e.target === els.lightbox) closeLb(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });

  // Knihovnu může změnit i jiná otevřená karta. Bez načtení by ji tahle při příštím uložení přepsala starou verzí.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY_STYLES) return;
    state.styles = loadSavedStyles();
    renderStyles();
  });

  renderApiStatus();
  renderDataset();
  renderStyles();
  updateSessionStats();
  resumePendingTraining();
})();
