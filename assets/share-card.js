/* Картинка для чата и сторис (A9): заголовок, остановки, схема маршрута точками по координатам (без тайлов карт),
   город, QR на короткую ссылку и подпись сайта. Рисуем на canvas: 'story' — 1080×1920, 'square' — 1080×1080.
   window.KudaShareCard.render(o) → Promise<Blob JPEG>; share(o) → 'shared' | 'saved' | 'shown' (готовая картинка на экране) | 'cancel' | 'error':
   navigator.share({ files }) там, где он умеет файлы, иначе скачивание (так во встроенном браузере Telegram).
   o: { title, sub, stops: [{ emoji, name, meta, lat, lon }], city, url, mode, size, fileName } — сеть не нужна,
   кроме короткой ссылки: длинную (> 200 байт) сокращаем через DateKit.shortLink. */
(function () {
  'use strict';

  const K = window.DateKit;
  const QR = window.KudaQR;
  const SIZES = { story: [1080, 1920], square: [1080, 1080] };
  const ACCENT = { date: '#FF7A9A', guys: '#D7F24B', girls: '#C9A5FF' };
  const BG = '#121016', TEXT = '#F4F1EA', MUTED = '#A39EAE';
  const DISPLAY = '"Unbounded", "Onest", system-ui, sans-serif', BODY = '"Onest", system-ui, sans-serif';

  /* строки по ширине: перенос по словам, лишнее — с многоточием */
  function lines(g, text, maxW, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean), out = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (g.measureText(t).width <= maxW) { cur = t; continue; }
      if (cur) out.push(cur);
      cur = w;
      if (out.length === maxLines) break;
    }
    if (out.length < maxLines && cur) out.push(cur);
    if (out.length > maxLines) out.length = maxLines;
    const used = out.join(' ').split(/\s+/).length;
    if (used < words.length || g.measureText(out[out.length - 1] || '').width > maxW) {
      let last = out[out.length - 1] || '';
      while (last && g.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      out[out.length - 1] = last.replace(/[\s,.;:—-]+$/, '') + '…';
    }
    return out;
  }
  function rrect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  /* схема маршрута: точки по координатам в рамке, пунктир между ними, номера остановок */
  function route(g, stops, x, y, w, h, accent) {
    const pts = stops.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon));
    if (pts.length < 2) return false;
    const lat0 = pts.reduce((a, s) => a + s.lat, 0) / pts.length, kx = Math.cos(lat0 * Math.PI / 180);
    const xs = pts.map(s => s.lon * kx), ys = pts.map(s => -s.lat);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const span = Math.max(maxX - minX, maxY - minY) || 1e-4, pad = 70;
    const sc = Math.min((w - pad * 2) / Math.max(maxX - minX, span * 0.3), (h - pad * 2) / Math.max(maxY - minY, span * 0.3));
    const cx = x + w / 2 - ((minX + maxX) / 2) * sc, cy = y + h / 2 - ((minY + maxY) / 2) * sc;
    const P = pts.map((s, i) => [cx + xs[i] * sc, cy + ys[i] * sc]);
    g.save();
    rrect(g, x, y, w, h, 36); g.fillStyle = 'rgba(255,255,255,0.04)'; g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 2; g.stroke();
    g.setLineDash([14, 14]); g.lineWidth = 6; g.strokeStyle = accent; g.globalAlpha = 0.7;
    g.beginPath(); P.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke();
    g.setLineDash([]); g.globalAlpha = 1;
    P.forEach(([px, py], i) => {
      g.beginPath(); g.arc(px, py, 30, 0, Math.PI * 2); g.fillStyle = accent; g.fill();
      g.fillStyle = BG; g.font = `700 30px ${DISPLAY}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), px, py + 1);
    });
    g.restore();
    return true;
  }
  function qr(g, text, x, y, size) {
    const q = QR && QR.make(text);
    if (!q) return false;
    const quiet = 4, cell = Math.floor(size / (q.size + quiet * 2)), real = cell * (q.size + quiet * 2), ox = x + (size - real) / 2, oy = y + (size - real) / 2;
    g.save();
    rrect(g, x - 12, y - 12, size + 24, size + 24, 28); g.fillStyle = '#fff'; g.fill();
    g.fillStyle = '#000';
    for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.at(c, r)) g.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
    g.restore();
    return true;
  }

  async function qrUrl(url) {
    if (!url) return '';
    if (new TextEncoder().encode(url).length <= 200) return url;
    // сокращаем не дольше 4 с; не вышло — QR не ставим (не подменяем приглашение главной), подпись просит отправить ссылку
    try {
      const s = K && K.shortLink ? await Promise.race([K.shortLink(url), new Promise(r => setTimeout(() => r(''), 4000))]) : '';
      if (s && new TextEncoder().encode(s).length <= 200) return s;
    } catch (e) { /* ниже */ }
    return '';
  }

  async function render(o) {
    o = o || {};
    const [W, H] = SIZES[o.size] || SIZES.story, story = H > W;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const accent = ACCENT[o.mode] || ACCENT.date;
    try { if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))]); } catch (e) { /* шрифт по умолчанию */ }
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    const M = 84;
    let y = story ? 150 : 96;
    // знак сайта и город
    g.save(); g.translate(M, y - 46); g.scale(2.4, 2.4); g.fillStyle = accent; g.fill(new Path2D(K ? K.markD(o.mode) : 'M12 2L22 22H2z')); g.restore();
    g.fillStyle = TEXT; g.font = `700 40px ${DISPLAY}`; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.fillText('Куда идём?', M + 76, y);
    if (o.city) { g.font = `600 30px ${BODY}`; g.fillStyle = MUTED; g.textAlign = 'right'; g.fillText(String(o.city), W - M, y); g.textAlign = 'left'; }
    y += story ? 150 : 110;
    // заголовок и строка «когда»
    const tSize = story ? 92 : 74;
    g.font = `700 ${tSize}px ${DISPLAY}`; g.fillStyle = TEXT;
    lines(g, o.title, W - M * 2, 3).forEach(l => { g.fillText(l, M, y); y += tSize * 1.12; });
    if (o.sub) { y += 6; g.font = `600 ${story ? 46 : 40}px ${BODY}`; g.fillStyle = accent; lines(g, o.sub, W - M * 2, 2).forEach(l => { g.fillText(l, M, y); y += 58; }); }
    y += story ? 40 : 20;
    // остановки
    const stops = (o.stops || []).slice(0, story ? 4 : 3);
    const qrSize = story ? 300 : 230;
    const rowW = story ? W - M * 2 : W - M * 2 - qrSize - 40, num = stops.length > 1 ? 72 : 0;   // колонка номера: только в маршруте
    stops.forEach((s, i) => {
      if (num) { g.font = `700 ${story ? 46 : 40}px ${DISPLAY}`; g.fillStyle = accent; g.fillText(String(i + 1), M, y + 30); }
      g.font = `700 ${story ? 46 : 40}px ${BODY}`; g.fillStyle = TEXT;
      g.fillText(lines(g, s.name, rowW - num, 1)[0] || '', M + num, y + 30);
      if (s.meta) { g.font = `500 ${story ? 32 : 28}px ${BODY}`; g.fillStyle = MUTED; g.fillText(lines(g, s.meta, rowW - num, 1)[0] || '', M + num, y + 76); }
      g.fillStyle = TEXT;
      y += story ? 128 : 108;
    });
    // схема маршрута — в сторис, если есть место
    const qy = H - M - qrSize;
    if (story && qy - y > 380) route(g, stops, M, y + 20, W - M * 2, Math.min(560, qy - y - 80), accent);
    // QR и подпись
    const link = await qrUrl(o.url);
    const hasQr = link && qr(g, link, W - M - qrSize, qy, qrSize);
    g.textAlign = 'left'; g.fillStyle = MUTED; g.font = `500 ${story ? 32 : 28}px ${BODY}`;
    const capW = W - M * 2 - (hasQr ? qrSize + 50 : 0);
    const cap = hasQr ? 'Наведи камеру на код — откроется план и маршрут' : o.url ? 'Ссылку на приглашение отправь вместе с картинкой' : 'Открой «Куда идём?» — там план и маршрут';
    let cy = H - M - (story ? 110 : 80);
    lines(g, cap, capW, 2).forEach(l => { g.fillText(l, M, cy); cy += story ? 44 : 38; });
    g.fillStyle = TEXT; g.font = `700 ${story ? 34 : 30}px ${DISPLAY}`;
    try { g.fillText(new URL(K && K.sitePath ? K.sitePath('start.html') : location.href).host, M, H - M); } catch (e) { /* без адреса */ }
    if (o.credit) { g.font = `400 22px ${BODY}`; g.fillStyle = MUTED; g.fillText(lines(g, 'Фото: ' + o.credit, W - M * 2, 1)[0], M, H - 30); }
    // JPEG: плавное свечение фона в PNG весит под мегабайт, в JPEG — около 150 КБ, а QR читается так же
    return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.92));
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  /* Готовая картинка на экране: отправить, скопировать или сохранить долгим нажатием. Нужна в приложении внутри Telegram: файл оттуда
     не скачивается, а второе «Поделиться» подряд система не открывает — раньше кнопка в этом случае молчала (тест 30.12).
     Картинку вписываем в адрес data: — blob: в <img> запрещает политика страницы (scripts/csp.mjs). Класс lightbox — чтобы главная закрыла окно вместе с карточкой */
  const EASE = 'font:600 15px/1.2 system-ui,-apple-system,sans-serif;min-height:48px;padding:0 20px;border-radius:14px;cursor:pointer;';
  async function show(blob, file, title, from) {
    const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
    const ov = document.createElement('div');
    ov.tabIndex = -1;   // нажали на саму картинку — клавиатура остаётся в этом окне, а не уходит в карточку под ним
    ov.className = 'lightbox card-view';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Готовая картинка');
    ov.style.cssText = 'position:fixed;inset:0;z-index:90;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:calc(16px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom));background:#08070B;cursor:default;';
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    const send = file && navigator.canShare && navigator.canShare({ files: [file] }), copy = navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem === 'function';
    const b = (act, t, main) => `<button type="button" data-cv="${act}" style="${EASE}${main ? 'border:0;background:#FF6F91;color:#1C0A10' : 'border:1px solid rgba(244,241,234,.24);background:transparent;color:#F4F1EA'}">${t}</button>`;
    ov.innerHTML = `<img alt="Картинка для отправки" style="display:block;min-height:0;max-width:100%;max-height:66vh;flex:0 1 auto;border-radius:14px;-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto">
      <p role="status" style="margin:0;color:#F4F1EA;font:500 15px/1.4 system-ui,-apple-system,sans-serif;text-align:center">${touch ? 'Зажми картинку, чтобы сохранить или отправить' : 'Нажми на картинку правой кнопкой, чтобы сохранить'}</p>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:10px">${send ? b('send', 'Отправить', true) : ''}${copy ? b('copy', 'Скопировать', !send) : ''}</div>
      <button type="button" data-cv="close" aria-label="Закрыть" style="position:absolute;top:calc(12px + env(safe-area-inset-top));right:12px;display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:rgba(244,241,234,.12);color:#F4F1EA;cursor:pointer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    const img = ov.querySelector('img'), note = ov.querySelector('p');
    img.src = src;
    const close = () => { ov.remove(); if (from && from.isConnected) from.focus({ preventScroll: true }); };
    // буфер обмена понимает только PNG; обещание вместо готового файла — иначе Safari не даст скопировать после ожидания
    const png = () => new Promise(ok => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); c.toBlob(ok, 'image/png'); });
    ov.addEventListener('click', async e => {
      const t = e.target.closest('[data-cv]'), act = t && t.dataset.cv;
      if (act === 'close' || e.target === ov) { close(); return; }
      if (act === 'copy') {
        try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]); note.textContent = 'Скопировано. Вставь картинку в чат'; }
        catch (err) { note.textContent = 'Скопировать не получилось. ' + (touch ? 'Зажми картинку или сделай снимок экрана' : 'Нажми на картинку правой кнопкой'); }
      }
      if (act === 'send') {
        try { await navigator.share({ files: [file], title }); close(); }
        catch (err) { if (!err || err.name !== 'AbortError') note.textContent = 'Окно отправки не открылось. ' + (touch ? 'Зажми картинку или сделай снимок экрана' : 'Скопируй картинку и вставь её в чат'); }
      }
    });
    ov.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...ov.querySelectorAll('button')], i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    });
    document.querySelectorAll('.card-view').forEach(x => x.remove());
    document.body.appendChild(ov);
    ov.querySelector('button').focus();
    return 'shown';
  }
  async function share(o) {
    o = o || {};
    const from = o.from || document.activeElement;   // куда вернуть фокус; кнопку на время рисования выключают, и сама она его теряет
    let blob;
    try { blob = await render(o); } catch (e) { return 'error'; }
    if (!blob) return 'error';
    const name = (o.fileName || 'kuda-idem') + (o.size === 'square' ? '-chat' : '-story') + '.jpg';
    const file = typeof File === 'function' ? new File([blob], name, { type: 'image/jpeg' }) : null, title = o.title || 'Куда идём?';
    // в приложении внутри Telegram — сразу готовая картинка: «Поделиться» там есть не везде и во второй раз подряд не открывается
    if (document.documentElement.classList.contains('tg')) return show(blob, file, title, from);
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return 'shared';
      }
    } catch (e) { return e && e.name === 'AbortError' ? 'cancel' : show(blob, file, title, from); }
    download(blob, name);
    return 'saved';
  }

  window.KudaShareCard = { render, share, SIZES };
})();
