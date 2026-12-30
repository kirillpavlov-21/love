/* Сайт как Telegram Mini App: бот открывает start.html?tg=1 (кнопка «Открыть приложение», меню чата, «Подробнее» у плана) или create.html?tg=1 («Позвать»).
   Режим держится, пока открыта вкладка (sessionStorage kuda-tg): конструктор и «Мои приглашения» — страницы того же приложения.
   ─ шапка, фон и нижняя панель Telegram — в цвет сайта, свайп вниз не закрывает приложение посреди прокрутки;
   ─ системная «Назад» закрывает открытую шторку (шторки живут в истории — DateKit.sheet);
   ─ «Голосование в Telegram» (t.me/<бот>?start=poll_…) — сразу выбор чата через inline-режим бота, плюс большая кнопка внизу;
   ─ остальные ссылки t.me открываются внутри Telegram, нажатия — с лёгкой вибрацией.
   Библиотеку telegram-web-app.js start.html грузит асинхронно: нет её (медленная сеть, открыли не в Telegram) — сайт работает как обычно */
(function () {
  'use strict';

  const BG = '#0F0E13', ACCENT = '#FF6F91', ON_ACCENT = '#1C0A10';
  const POLL = /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\?start=poll_((?:[a-z0-9]{6}_){1,7}[a-z0-9]{6})$/i;
  let tries = 0;
  (function wait() {
    const W = window.Telegram && window.Telegram.WebApp;
    if (W && typeof W.ready === 'function' && document.readyState !== 'loading') init(W);
    else if (document.readyState === 'loading' || ++tries < 80) setTimeout(wait, 100);   // до 8 с после загрузки страницы: в Telegram библиотека обычно уже в кэше
  })();

  function init(W) {
    const at = v => typeof W.isVersionAtLeast === 'function' && W.isVersionAtLeast(v);
    const safe = f => { try { f(); } catch (e) { /* старый клиент Telegram — без этой мелочи */ } };
    const haptic = kind => safe(() => { if (kind) W.HapticFeedback.impactOccurred(kind); else W.HapticFeedback.selectionChanged(); });
    safe(() => W.ready());
    safe(() => W.expand());
    // после # Telegram кладёт данные человека (id, имя). Библиотека их уже прочла и запомнила до закрытия вкладки — из адреса убираем,
    // чтобы не ушли со ссылкой и в счётчик (assets/track.js ждёт этого); ?tg=1 оставляет режим приложения после обновления страницы
    const clean = () => { if (/tgWebApp/.test(location.hash)) safe(() => {
      const u = new URL(location.href);
      u.searchParams.set('tg', '1');
      history.replaceState(history.state, '', u.pathname + u.search);
    }); };
    clean();
    // карточка из ссылки открылась раньше нас — прежний адрес остался в истории: чистим, когда к нему вернулись
    window.addEventListener('popstate', clean);
    if (at('6.1')) { safe(() => W.setHeaderColor(BG)); safe(() => W.setBackgroundColor(BG)); }
    if (at('7.10')) safe(() => W.setBottomBarColor(BG));
    if (at('7.7')) safe(() => W.disableVerticalSwipes());
    document.documentElement.dataset.tgPlatform = W.platform || '';
    // дальше по страницам (логотип, конструктор и обратно) остаёмся приложением: ссылки на сайте без ?tg=1, помним на время вкладки.
    // platform 'unknown' — библиотека загрузилась, но мы не в Telegram
    if (W.platform && W.platform !== 'unknown') safe(() => sessionStorage.setItem('kuda-tg', '1'));
    const HUB = !!document.getElementById('deck');   // главная; остальные страницы — её продолжение, «Назад» нужна на них всегда

    // полноэкранная игра «Куда пойдём?» (html.dk-lock) — как открытая шторка: нижние кнопки Telegram прячем, «Назад» закрывает игру
    const sheetOpen = () => document.body.classList.contains('sheet-open') || document.documentElement.classList.contains('dk-lock');
    const pollLink = () => document.querySelector('a[data-now-tg]');
    /* Каким ботом открыли: бот дописывает к ссылке &bot=<ник>. switchInlineQuery вставляет в чат именно его, поэтому выбор чата —
       только если это бот из config.js. Кнопки прежнего бота так не подписаны — тогда идём по ссылке к нынешнему (openTelegramLink ниже) */
    const APP_BOT = String(((window.DATE_CONFIG || {}).telegram || {}).app || '').toLowerCase();
    let openedBy = '';
    safe(() => {
      openedBy = (new URLSearchParams(location.search).get('bot') || sessionStorage.getItem('kuda-tg-bot') || '').toLowerCase();
      if (openedBy) sessionStorage.setItem('kuda-tg-bot', openedBy);
    });
    // голосование: inline-запрос «опрос <номер> <номер>…» — бот соберёт карточку с кнопками в выбранном чате
    function vote(a) {
      const m = POLL.exec(a.href);
      if (!m || !at('6.7') || !APP_BOT || openedBy !== APP_BOT) return false;
      haptic('medium');
      safe(() => W.switchInlineQuery('опрос ' + m[1].split('_').join(' '), ['users', 'groups', 'supergroups']));
      return true;
    }

    // отправить ссылку: окно выбора чата самого Telegram. Не в Telegram (platform 'unknown') — обычное «Поделиться»
    if (W.platform && W.platform !== 'unknown') window.KudaTg = { share: (url, text) => { haptic('light'); safe(() => W.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text || ''))); } };

    // «Назад» — пока открыта шторка; большая кнопка внизу — голосование, когда шторок нет и вариантов хотя бы два
    const main = at('6.1') && W.MainButton;
    if (main) {
      safe(() => W.MainButton.setParams(Object.assign({ text: 'Голосование в чат', color: ACCENT, text_color: ON_ACCENT }, at('7.10') ? { has_shine_effect: true } : null)));
      W.MainButton.onClick(() => { const a = pollLink(); if (a && !vote(a)) safe(() => W.openTelegramLink(a.href)); });
    }
    // вторая кнопка внизу — «Позвать»: приглашение сразу с этими планами («Пусть выберет из этих»)
    const inviteLink = () => document.querySelector('a[data-now-invite]');
    const sec = at('7.10') && W.SecondaryButton;
    if (sec) {
      safe(() => W.SecondaryButton.setParams({ text: 'Позвать', position: 'left' }));
      W.SecondaryButton.onClick(() => { const a = inviteLink(); if (a) { haptic('light'); a.click(); } });
    }
    // конструктор открыли сразу кнопкой бота — возвращаться некуда: «Назад» ведёт на главную приложения
    if (at('6.1')) W.BackButton.onClick(() => { haptic('light'); if (HUB || sheetOpen() || inside) history.back(); else location.replace('start.html?tg=1'); });
    const inside = document.referrer.startsWith(location.origin + '/');
    let raf = 0;
    const sync = () => {
      raf = 0;
      if (at('6.1')) safe(() => (!HUB || sheetOpen() ? W.BackButton.show() : W.BackButton.hide()));
      if (main) safe(() => (!sheetOpen() && pollLink() && at('6.7') ? W.MainButton.show() : W.MainButton.hide()));
      if (sec) safe(() => (!sheetOpen() && inviteLink() ? W.SecondaryButton.show() : W.SecondaryButton.hide()));
    };
    // галерея и полноэкранный просмотр: лёгкий щелчок на каждом новом фото
    const galAt = new WeakMap();
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (!t.classList || !(t.classList.contains('gal-track') || t.classList.contains('lb-track')) || !t.clientWidth) return;
      const i = Math.round(t.scrollLeft / t.clientWidth);
      if (galAt.has(t) && galAt.get(t) !== i) haptic();
      galAt.set(t, i);
    }, true);
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(sync); });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    sync();
    // вернулись «Назад» на страницу из памяти браузера: кнопки Telegram остались от прошлой страницы, а библиотека помнит свои — включаем заново
    window.addEventListener('pageshow', e => {
      if (!e.persisted) return;
      [at('6.1') && W.BackButton, main, sec].forEach(b => { if (b) safe(() => { b.show(); b.hide(); }); });
      sync();
    });

    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (a && /^https:\/\/t\.me\//i.test(a.href)) {
        e.preventDefault();
        if (!vote(a)) safe(() => W.openTelegramLink(a.href));
        return;
      }
      if (e.target.closest('button, a, [role="button"], [role="option"], label')) haptic();
    }, true);
  }
})();
