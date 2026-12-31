(function () {
  'use strict';
  var KEY = 'jackyun_theme';
  var CSS_HREF = '/shared/legacy-theme.css';

  function normalize(value) {
    return value === 'light' || value === 'gray' || value === 'dark' ? value : 'light';
  }

  function isEmbeddedFrame() {
    try {
      return window.parent && window.parent !== window;
    } catch (e) {
      return true;
    }
  }

  function ensureLegacyCss() {
    try {
      if (!document.head || document.querySelector('link[data-jy-legacy-theme]')) return;
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = CSS_HREF;
      link.setAttribute('data-jy-legacy-theme', '1');
      document.head.appendChild(link);
    } catch (e) {}
  }

  var LIGHT_BG_RE = /^(?:#fff(?:fff)?|#f[0-9a-f]{5}|#e[89a-f][0-9a-f]{4}|#fff[0-9a-f]{3}|#fef[0-9a-f]{3}|#fce[0-9a-f]{3}|white|rgb\(\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*2[3-5]\d\s*\)|rgba\(\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*0?\.[89]\d*\s*\)|rgba\(\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*1\s*\))$/i;
  var DARK_BG_RE = /^(?:#000(?:000)?|#0[0-9a-f]{5}|#1[0-9a-f]{5}|#2[0-5][0-9a-f]{4}|#[012]{3}|black|rgb\(\s*[0-3]\d?\s*,\s*[0-3]\d?\s*,\s*[0-3]\d?\s*\)|rgba\(\s*[0-3]\d?\s*,\s*[0-3]\d?\s*,\s*[0-3]\d?\s*,\s*0?\.[89]\d*\s*\)|rgba\(\s*[0-3]\d?\s*,\s*[0-3]\d?\s*,\s*[0-3]\d?\s*,\s*1\s*\))$/i;
  var DARK_TEXT_RE = /^(?:#000(?:000)?|#[1-6]{3}|#1[0-9a-f]{5}|#2[0-9a-f]{5}|#3[0-9a-f]{5}|#4[0-9a-f]{5}|#5[0-9a-f]{5}|black|rgb\(\s*[0-8]\d?\s*,\s*[0-8]\d?\s*,\s*[0-8]\d?\s*\))$/i;
  var LIGHT_TEXT_RE = /^(?:#fff(?:fff)?|#f[0-9a-f]{5}|#e[0-9a-f]{5}|#d[0-9a-f]{5}|white|rgb\(\s*2[2-5]\d\s*,\s*2[2-5]\d\s*,\s*2[2-5]\d\s*\))$/i;

  function isAccentElement(el) {
    if (!el || !el.className || typeof el.className !== 'string') return false;
    return /\b(primary|btn-primary|btn-filled|btn-success|add-btn|generate-btn|print-btn|score-banner|sync-role-badge|ctrl-play|fab)\b/i.test(el.className);
  }

  function restoreOriginalInline(el) {
    if (el.dataset.jyOrigBg !== undefined) {
      el.style.backgroundColor = el.dataset.jyOrigBg;
      delete el.dataset.jyOrigBg;
    }
    if (el.dataset.jyOrigBgShort !== undefined) {
      el.style.background = el.dataset.jyOrigBgShort;
      delete el.dataset.jyOrigBgShort;
    }
    if (el.dataset.jyOrigColor !== undefined) {
      el.style.color = el.dataset.jyOrigColor;
      delete el.dataset.jyOrigColor;
    }
  }

  function harmonizeElement(el, theme) {
    if (!el || !el.style) return;
    if (el.id === 'zen-layer' || el.id === 'spine-lock-layer' || el.id === 'examOv') return;
    restoreOriginalInline(el);

    var isDark = theme === 'dark' || theme === 'gray';
    var bg = (el.style.backgroundColor || '').trim();
    var bgShort = (el.style.background || '').trim();
    var col = (el.style.color || '').trim();

    if (isDark) {
      if (bg && LIGHT_BG_RE.test(bg)) {
        el.dataset.jyOrigBg = bg;
        el.style.backgroundColor = 'var(--jy-card-alt)';
      } else if (bgShort && LIGHT_BG_RE.test(bgShort)) {
        el.dataset.jyOrigBgShort = bgShort;
        el.style.background = 'var(--jy-card-alt)';
      }
      if (col && DARK_TEXT_RE.test(col) && !isAccentElement(el)) {
        el.dataset.jyOrigColor = col;
        el.style.color = 'var(--jy-text)';
      }
    } else {
      // Light theme: harmonize dark-only inline surfaces without breaking vivid accent buttons
      var hadDarkBg = false;
      if (bg && DARK_BG_RE.test(bg)) {
        el.dataset.jyOrigBg = bg;
        el.style.backgroundColor = 'var(--jy-card)';
        hadDarkBg = true;
      } else if (bgShort && DARK_BG_RE.test(bgShort)) {
        el.dataset.jyOrigBgShort = bgShort;
        el.style.background = 'var(--jy-card)';
        hadDarkBg = true;
      }
      if (col && LIGHT_TEXT_RE.test(col) && !isAccentElement(el) && (hadDarkBg || (!bg && !bgShort))) {
        el.dataset.jyOrigColor = col;
        el.style.color = 'var(--jy-text)';
      }
    }
  }

  function harmonizeInlineSurfaces(theme, root) {
    try {
      var scope = root || document.body;
      if (!scope) return;
      if (scope.nodeType === 1 && scope.hasAttribute && scope.hasAttribute('style')) {
        harmonizeElement(scope, theme);
      }
      if (typeof scope.querySelectorAll === 'function') {
        var nodes = scope.querySelectorAll('[style]');
        for (var i = 0; i < nodes.length; i++) {
          harmonizeElement(nodes[i], theme);
        }
      }
    } catch (e) {}
  }

  var inlineObserver = null;
  var pendingNodes = [];
  var rafScheduled = false;

  function flushPendingInlineNodes() {
    rafScheduled = false;
    var theme = document.documentElement.dataset.jyTheme || 'dark';
    var batch = pendingNodes;
    pendingNodes = [];
    for (var i = 0; i < batch.length; i++) {
      if (batch[i] && batch[i].isConnected) {
        harmonizeInlineSurfaces(theme, batch[i]);
      }
    }
  }

  function ensureInlineObserver() {
    if (inlineObserver || !document.body || typeof MutationObserver === 'undefined') return;
    inlineObserver = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j] && added[j].nodeType === 1) {
            pendingNodes.push(added[j]);
          }
        }
      }
      if (pendingNodes.length > 0 && !rafScheduled) {
        rafScheduled = true;
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(flushPendingInlineNodes);
        } else {
          setTimeout(flushPendingInlineNodes, 16);
        }
      }
    });
    inlineObserver.observe(document.body, { childList: true, subtree: true });
  }

  function apply(theme) {
    var next = normalize(theme);
    var embedded = isEmbeddedFrame();
    document.documentElement.dataset.jyEmbedded = embedded ? 'true' : 'false';
    document.documentElement.dataset.jyTheme = next;
    document.documentElement.dataset.theme = next;
    if (document.documentElement.style) {
      document.documentElement.style.colorScheme = next === 'light' ? 'light' : 'dark';
    }
    if (document.documentElement.classList && document.documentElement.classList.toggle) {
      document.documentElement.classList.toggle('dark', next !== 'light');
    }
    ensureLegacyCss();
    harmonizeInlineSurfaces(next);
    ensureInlineObserver();
    var quizIcon = typeof document.querySelector === 'function' && document.querySelector('#view-input #input-text') &&
      document.querySelector('#theme-btn .material-icons-round');
    if (quizIcon) quizIcon.textContent = next === 'light' ? 'light_mode' : next === 'gray' ? 'brightness_6' : 'dark_mode';
  }

  function readTheme() {
    try {
      var params = new URLSearchParams(window.location.search || '');
      var q = params.get('theme');
      if (q === 'light' || q === 'gray' || q === 'dark') return q;
    } catch (e) {}
    try {
      var stored = localStorage.getItem(KEY);
      if (stored === 'light' || stored === 'gray' || stored === 'dark') return stored;
    } catch (e) {}
    return 'light';
  }

  function parentTheme() {
    try {
      if (window.parent !== window && window.parent.location.origin === window.location.origin) {
        var theme = window.parent.document.documentElement.dataset.theme;
        if (theme === 'light' || theme === 'gray' || theme === 'dark') return theme;
      }
    } catch (e) { /* Cross-origin frames use their local preference. */ }
    return readTheme();
  }

  apply(parentTheme());
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      apply(parentTheme());
    });
  }

  // QuizWise's legacy button has two click handlers and only switches its own
  // body class. Route it through the shared three-theme preference instead.
  if (typeof document.addEventListener === 'function') document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest || !target.closest('#theme-btn') ||
        !document.querySelector('#view-input #input-text')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var current = document.documentElement.dataset.jyTheme;
    var next = current === 'light' ? 'gray' : current === 'gray' ? 'dark' : 'light';
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next);
  }, true);

  window.addEventListener('message', function (event) {
    if (event.source === window.parent && event.data && event.data.type === 'jackyun-theme') {
      apply(event.data.theme);
    }
  });

  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply(event.newValue);
  });

  // ── Universal WKWebView-Proof Indigo Liquid Glass Custom <select> Enhancer for Legacy HTML Apps ──
  if (isEmbeddedFrame() && typeof document !== 'undefined' && !window.__JY_CUSTOM_SELECT_READY__) {
    window.__JY_CUSTOM_SELECT_READY__ = true;
    var activeMenu = null, activeBtn = null, activeSelect = null;
    function ensureSelectStyle() {
      if (!document.head || document.getElementById('jy-custom-select-css')) return;
      var st = document.createElement('style');
      st.id = 'jy-custom-select-css';
      st.textContent = [
        '.jy-csel-wrap{position:relative;display:inline-flex;align-items:center;vertical-align:middle;max-width:100%}',
        '.jy-csel-wrap.jy-csel-block{display:flex;width:100%}',
        '.jy-csel-native{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;opacity:0.001!important;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;z-index:-1!important}',
        '.jy-csel-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-width:74px;min-height:36px;padding:7px 12px;border-radius:12px;border:1px solid var(--jy-border,rgba(165,180,252,.22));background:var(--jy-input-bg,rgba(15,17,34,.62))!important;color:var(--jy-text,#f4f5fa)!important;font:inherit;font-size:13.5px;font-weight:500;line-height:1.35;text-align:left;cursor:pointer;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease}',
        '.jy-csel-btn:hover:not(:disabled){border-color:rgba(129,140,248,.55)!important}',
        '.jy-csel-btn[aria-expanded="true"]{border-color:rgba(129,140,248,.75)!important;box-shadow:0 0 0 3px rgba(129,140,248,.2)!important}',
        '.jy-csel-btn:disabled{opacity:.42!important;cursor:not-allowed!important}',
        '.jy-csel-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}',
        '.jy-csel-chev{width:14px;height:14px;flex-shrink:0;opacity:.7;transition:transform .16s ease}',
        '.jy-csel-btn[aria-expanded="true"] .jy-csel-chev{transform:rotate(180deg);opacity:1}',
        '.jy-csel-menu{position:fixed;z-index:2147483647;min-width:130px;max-height:280px;overflow-y:auto;padding:5px;border-radius:14px;border:1px solid rgba(165,180,252,.24);background:rgba(18,20,38,.95);color:#f4f5fa;backdrop-filter:blur(32px) saturate(180%);-webkit-backdrop-filter:blur(32px) saturate(180%);box-shadow:0 22px 54px -10px rgba(4,6,18,.78),inset 0 1px 0 rgba(255,255,255,.12)}',
        'html[data-jy-theme="light"] .jy-csel-menu{background:rgba(255,255,255,.97);color:#181a24;border-color:rgba(30,32,48,.14);box-shadow:0 18px 44px -12px rgba(15,23,42,.22)}',
        'html[data-jy-theme="light"] .jy-csel-btn{background:rgba(255,255,255,.92)!important;color:#181a24!important;border-color:rgba(30,32,48,.15)!important}',
        '.jy-csel-opt{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 10px;border:0!important;border-radius:9px;background:transparent!important;color:inherit!important;font:inherit;font-size:13px;font-weight:500;text-align:left;cursor:pointer}',
        '.jy-csel-opt:hover{background:rgba(129,140,248,.18)!important}',
        '.jy-csel-opt.is-sel{background:rgba(129,140,248,.24)!important;color:#c7d2fe!important;font-weight:600}',
        'html[data-jy-theme="light"] .jy-csel-opt.is-sel{background:rgba(79,70,229,.12)!important;color:#4338ca!important}',
        '.jy-csel-check{font-size:12px;opacity:0;color:#818cf8;flex-shrink:0}',
        '.jy-csel-opt.is-sel .jy-csel-check{opacity:1}',
      ].join('\n');
      document.head.appendChild(st);
    }
    function closeLegacyMenu() {
      if (activeMenu && activeMenu.parentNode) activeMenu.parentNode.removeChild(activeMenu);
      if (activeBtn) activeBtn.setAttribute('aria-expanded', 'false');
      activeMenu = activeBtn = activeSelect = null;
    }
    function openLegacyMenu(sel, btn) {
      if (sel.disabled) return;
      if (activeSelect === sel && activeMenu) { closeLegacyMenu(); return; }
      closeLegacyMenu();
      var menu = document.createElement('div');
      menu.className = 'jy-csel-menu';
      Array.prototype.slice.call(sel.options || []).forEach(function (opt, idx) {
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'jy-csel-opt' + (idx === sel.selectedIndex ? ' is-sel' : '');
        item.disabled = Boolean(opt.disabled);
        var txt = document.createElement('span');
        txt.textContent = opt.textContent || opt.label || opt.value || '—';
        var chk = document.createElement('span');
        chk.className = 'jy-csel-check';
        chk.textContent = '✓';
        item.appendChild(txt);
        item.appendChild(chk);
        item.addEventListener('click', function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          var changed = sel.selectedIndex !== idx;
          sel.selectedIndex = idx;
          closeLegacyMenu();
          if (sel.__jySync) sel.__jySync();
          if (changed) {
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        menu.appendChild(item);
      });
      document.body.appendChild(menu);
      var rect = btn.getBoundingClientRect();
      var menuW = Math.max(rect.width, 150);
      var menuH = Math.min(280, menu.scrollHeight + 12);
      var leftPos = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
      var spaceBelow = window.innerHeight - rect.bottom - 10;
      menu.style.left = leftPos + 'px';
      menu.style.top = (spaceBelow >= menuH || spaceBelow >= rect.top ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6)) + 'px';
      menu.style.width = menuW + 'px';
      btn.setAttribute('aria-expanded', 'true');
      activeMenu = menu; activeBtn = btn; activeSelect = sel;
    }
    if (typeof HTMLSelectElement === 'undefined') return;
    var proto = HTMLSelectElement.prototype;
    var vD = Object.getOwnPropertyDescriptor(proto, 'value');
    var iD = Object.getOwnPropertyDescriptor(proto, 'selectedIndex');
    var dD = Object.getOwnPropertyDescriptor(proto, 'disabled');
    function enhanceLegacySelect(sel) {
      if (!sel || sel.nodeName !== 'SELECT' || sel.__jyEnhanced || sel.multiple || (sel.size && sel.size > 1) || !sel.parentNode) return;
      ensureSelectStyle();
      sel.__jyEnhanced = true;
      var wrap = document.createElement('span');
      wrap.className = 'jy-csel-wrap' + (sel.style.width === '100%' ? ' jy-csel-block' : '');
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'jy-csel-btn'; btn.setAttribute('aria-expanded', 'false');
      var lbl = document.createElement('span'); lbl.className = 'jy-csel-label';
      var chv = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chv.setAttribute('viewBox', '0 0 20 20'); chv.setAttribute('fill', 'none'); chv.setAttribute('stroke', 'currentColor'); chv.setAttribute('stroke-width', '1.9'); chv.setAttribute('class', 'jy-csel-chev');
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M5.5 7.5L10 12l4.5-4.5'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
      chv.appendChild(p); btn.appendChild(lbl); btn.appendChild(chv);
      sel.parentNode.insertBefore(wrap, sel); wrap.appendChild(sel); wrap.appendChild(btn);
      sel.classList.add('jy-csel-native'); sel.tabIndex = -1;
      function sync() {
        var opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
        lbl.textContent = opt ? (opt.textContent || opt.label || opt.value || '—') : '—';
        btn.disabled = Boolean(sel.disabled);
      }
      sel.__jySync = sync;
      if (vD && vD.get && vD.set) Object.defineProperty(sel, 'value', { configurable: true, get: function () { return vD.get.call(sel); }, set: function (v) { vD.set.call(sel, v); sync(); } });
      if (iD && iD.get && iD.set) Object.defineProperty(sel, 'selectedIndex', { configurable: true, get: function () { return iD.get.call(sel); }, set: function (v) { iD.set.call(sel, v); sync(); } });
      if (dD && dD.get && dD.set) Object.defineProperty(sel, 'disabled', { configurable: true, get: function () { return dD.get.call(sel); }, set: function (v) { dD.set.call(sel, v); sync(); } });
      sel.addEventListener('change', sync);
      btn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); openLegacyMenu(sel, btn); });
      if (typeof MutationObserver !== 'undefined') { new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] }); }
      sync();
    }
    function scanLegacy(root) {
      if (!root || !root.querySelectorAll) return;
      if (root.nodeName === 'SELECT') enhanceLegacySelect(root);
      var all = root.querySelectorAll('select');
      for (var i = 0; i < all.length; i++) enhanceLegacySelect(all[i]);
    }
    document.addEventListener('click', function (ev) { if (activeMenu && !activeMenu.contains(ev.target) && (!activeBtn || !activeBtn.contains(ev.target))) closeLegacyMenu(); }, true);
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && activeMenu) closeLegacyMenu(); });
    window.addEventListener('resize', closeLegacyMenu);
    var startLegacy = function () {
      ensureSelectStyle(); scanLegacy(document.body);
      if (typeof MutationObserver !== 'undefined' && document.body) {
        new MutationObserver(function (muts) {
          for (var i = 0; i < muts.length; i++) {
            for (var j = 0; j < muts[i].addedNodes.length; j++) {
              if (muts[i].addedNodes[j] && muts[i].addedNodes[j].nodeType === 1) scanLegacy(muts[i].addedNodes[j]);
            }
          }
        }).observe(document.body, { childList: true, subtree: true });
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startLegacy); else startLegacy();
  }
})();
