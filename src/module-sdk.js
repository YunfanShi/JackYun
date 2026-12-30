(function () {
  'use strict';

  var pending = Object.create(null);
  var seq = 0;
  var langListeners = [];
  var CJK_RE = /[\u4e00-\u9fff]/;

  function detectInitialLang() {
    try {
      var params = new URLSearchParams(window.location.search || '');
      var q = params.get('lang');
      if (q === 'en' || q === 'zh') return q;
    } catch (e) {}
    try {
      var m = document.cookie.match(/(?:^|;\s*)jackyun_language=(zh|en)(?:;|$)/);
      if (m) return m[1];
    } catch (e) {}
    try {
      var stored = window.localStorage.getItem('jackyun_language');
      if (stored === 'en' || stored === 'zh') return stored;
    } catch (e) {}
    return 'zh';
  }

  var currentLang = detectInitialLang();

  // ── Unified 3-Theme Obsidian/Alabaster Fluid Glass Sync for All Desktop Plugins ──
  var themeListeners = [];
  function detectInitialTheme() {
    try {
      var params = new URLSearchParams(window.location.search || '');
      var t = params.get('theme');
      if (t === 'light' || t === 'gray' || t === 'dark') return t;
    } catch (e) {}
    try {
      var stored = window.localStorage.getItem('jackyun_theme');
      if (stored === 'light' || stored === 'gray' || stored === 'dark') return stored;
    } catch (e) {}
    return 'dark';
  }
  var currentTheme = detectInitialTheme();

  function ensurePluginThemeStyle() {
    if (!document.head || document.getElementById('jy-plugin-unified-theme')) return;
    var style = document.createElement('style');
    style.id = 'jy-plugin-unified-theme';
    style.textContent = [
      ':root[data-jy-theme="dark"], html[data-jy-theme="dark"] {',
      '  color-scheme: dark;',
      '  --bg: transparent; --bg-page: transparent; --background: transparent;',
      '  --card: rgba(255, 255, 255, 0.045); --bg-card: rgba(255, 255, 255, 0.045); --surface: rgba(255, 255, 255, 0.045);',
      '  --card-alt: rgba(255, 255, 255, 0.08); --bg-elev: rgba(19, 20, 38, 0.86);',
      '  --input-bg: rgba(12, 14, 28, 0.52); --option-bg: #141628;',
      '  --fg: #f4f5fa; --text: #f4f5fa; --foreground: #f4f5fa;',
      '  --muted: rgba(226, 232, 255, 0.64); --text-muted: rgba(226, 232, 255, 0.64);',
      '  --border: rgba(165, 180, 252, 0.16); --card-border: rgba(165, 180, 252, 0.16);',
      '  --accent: #818cf8; --brand: #818cf8; --accent-2: #a78bfa;',
      '  --glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 16px 40px -18px rgba(8, 9, 24, 0.68);',
      '}',
      ':root[data-jy-theme="gray"], html[data-jy-theme="gray"] {',
      '  color-scheme: dark;',
      '  --bg: transparent; --bg-page: transparent; --background: transparent;',
      '  --card: rgba(255, 255, 255, 0.06); --bg-card: rgba(255, 255, 255, 0.06); --surface: rgba(255, 255, 255, 0.06);',
      '  --card-alt: rgba(255, 255, 255, 0.095); --bg-elev: rgba(24, 27, 42, 0.88);',
      '  --input-bg: rgba(14, 16, 28, 0.45); --option-bg: #1c1f30;',
      '  --fg: #f4f5fa; --text: #f4f5fa; --foreground: #f4f5fa;',
      '  --muted: rgba(226, 232, 255, 0.68); --text-muted: rgba(226, 232, 255, 0.68);',
      '  --border: rgba(165, 180, 252, 0.18); --card-border: rgba(165, 180, 252, 0.18);',
      '  --accent: #818cf8; --brand: #818cf8; --accent-2: #a78bfa;',
      '  --glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 14px 34px -16px rgba(8, 9, 24, 0.56);',
      '}',
      ':root[data-jy-theme="light"], html[data-jy-theme="light"] {',
      '  color-scheme: light;',
      '  --bg: transparent; --bg-page: transparent; --background: transparent;',
      '  --card: rgba(255, 255, 255, 0.82); --bg-card: rgba(255, 255, 255, 0.82); --surface: rgba(255, 255, 255, 0.82);',
      '  --card-alt: rgba(99, 102, 241, 0.075); --bg-elev: rgba(255, 255, 255, 0.94);',
      '  --input-bg: rgba(255, 255, 255, 0.92); --option-bg: #ffffff;',
      '  --fg: #181a24; --text: #181a24; --foreground: #181a24;',
      '  --muted: rgba(30, 32, 48, 0.62); --text-muted: rgba(30, 32, 48, 0.62);',
      '  --border: rgba(30, 32, 48, 0.11); --card-border: rgba(30, 32, 48, 0.11);',
      '  --accent: #4f46e5; --brand: #4f46e5; --accent-2: #7c3aed;',
      '  --glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 10px 26px -14px rgba(15, 23, 42, 0.12);',
      '}',
      'html[data-jy-theme], html[data-jy-theme] body {',
      '  background: transparent !important;',
      '  background-color: transparent !important;',
      '  background-image: none !important;',
      '  color: var(--fg) !important;',
      '  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif !important;',
      '  -webkit-font-smoothing: antialiased;',
      '}',
      'html[data-jy-theme] :is(.card, .panel, .box, .section, .hero, .preset-card, .cue-card, .note-card, .item, .device-card) {',
      '  background-color: var(--card) !important;',
      '  border-color: var(--border) !important;',
      '  color: var(--fg) !important;',
      '  border-radius: 18px;',
      '  backdrop-filter: blur(22px) saturate(160%);',
      '  -webkit-backdrop-filter: blur(22px) saturate(160%);',
      '  box-shadow: var(--glass-shadow);',
      '}',
      'html[data-jy-theme] :is(input, textarea, select):not([type="checkbox"]):not([type="radio"]):not([type="range"]) {',
      '  background-color: var(--input-bg) !important;',
      '  color: var(--fg) !important;',
      '  border-color: var(--border) !important;',
      '  border-radius: 12px;',
      '}',
      'html[data-jy-theme] :is(input, textarea, select):focus {',
      '  outline: none;',
      '  border-color: rgba(129, 140, 248, 0.6) !important;',
      '  box-shadow: 0 0 0 3px rgba(129, 140, 248, 0.16);',
      '}',
      'html[data-jy-theme] option { background-color: var(--option-bg) !important; color: var(--fg) !important; }',
      'html[data-jy-theme] :is(button.primary, button.btn-primary, .primary-btn) {',
      '  background: linear-gradient(135deg, #6366f1, #8b5cf6) !important;',
      '  color: #ffffff !important;',
      '  border: 1px solid rgba(255, 255, 255, 0.18) !important;',
      '  box-shadow: 0 8px 22px -8px rgba(99, 102, 241, 0.55) !important;',
      '}',
      'html[data-jy-theme="light"] button:not(.primary):not(.btn-primary):not(.primary-btn):not(.active):not([class*="accent"]) {',
      '  background-color: var(--card) !important; color: var(--fg) !important; border-color: var(--border) !important;',
      '}',
      'html[data-jy-theme="dark"] button:not(.primary):not(.btn-primary):not(.primary-btn):not(.active):not([class*="accent"]),',
      'html[data-jy-theme="gray"] button:not(.primary):not(.btn-primary):not(.primary-btn):not(.active):not([class*="accent"]) {',
      '  background-color: var(--card-alt) !important; color: var(--fg) !important; border-color: var(--border) !important;',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function applyPluginTheme(next) {
    var normalized = next === 'light' || next === 'gray' || next === 'dark' ? next : 'dark';
    var changed = normalized !== currentTheme;
    currentTheme = normalized;
    try {
      document.documentElement.dataset.jyTheme = normalized;
      document.documentElement.dataset.theme = normalized;
      document.documentElement.style.colorScheme = normalized === 'light' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', normalized !== 'light');
    } catch (e) {}
    ensurePluginThemeStyle();
    if (!changed) return;
    for (var i = 0; i < themeListeners.length; i++) {
      try { themeListeners[i](currentTheme); } catch (e) {}
    }
    try {
      window.dispatchEvent(new CustomEvent('jackyun-theme-change', { detail: { theme: currentTheme } }));
    } catch (e) {}
  }

  applyPluginTheme(currentTheme);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { applyPluginTheme(currentTheme); });
  }

  // ── Universal WKWebView-Proof Indigo Liquid Glass Custom <select> Enhancer ──
  // Native <select> popups inside macOS Tauri WKWebView iframes frequently fail to open.
  // This transparently wraps every <select> with a frosted Indigo Glass trigger + floating menu
  // while keeping the underlying <select> synced (value, options, disabled, change/input events).
  (function initJyCustomSelects() {
    if (typeof document === 'undefined' || window.__JY_CUSTOM_SELECT_READY__) return;
    window.__JY_CUSTOM_SELECT_READY__ = true;

    function ensureCustomSelectCss() {
      if (!document.head || document.getElementById('jy-custom-select-css')) return;
      var st = document.createElement('style');
      st.id = 'jy-custom-select-css';
      st.textContent = [
        '.jy-csel-wrap{position:relative;display:inline-flex;align-items:center;vertical-align:middle;max-width:100%}',
        '.jy-csel-wrap.jy-csel-block{display:flex;width:100%}',
        '.jy-csel-native{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;opacity:0.001!important;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;z-index:-1!important}',
        '.jy-csel-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-width:68px;min-height:36px;padding:7px 12px;border-radius:12px;border:1px solid var(--border,rgba(165,180,252,.2));background:var(--input-bg,rgba(15,17,34,.6))!important;color:var(--fg,#f4f5fa)!important;font:inherit;font-size:13.5px;font-weight:500;line-height:1.35;text-align:left;cursor:pointer;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:inset 0 1px 0 rgba(255,255,255,.07);transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease,transform .1s ease}',
        '.jy-csel-btn:hover:not(:disabled){border-color:rgba(129,140,248,.55)!important;background:rgba(129,140,248,.12)!important}',
        '.jy-csel-btn[aria-expanded="true"]{border-color:rgba(129,140,248,.75)!important;box-shadow:0 0 0 3px rgba(129,140,248,.22)!important}',
        '.jy-csel-btn:disabled{opacity:.42!important;cursor:not-allowed!important}',
        '.jy-csel-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}',
        '.jy-csel-chev{width:14px;height:14px;flex-shrink:0;opacity:.68;transition:transform .16s ease}',
        '.jy-csel-btn[aria-expanded="true"] .jy-csel-chev{transform:rotate(180deg);opacity:1}',
        '.jy-csel-menu{position:fixed;z-index:2147483647;min-width:110px;max-height:280px;overflow-y:auto;padding:5px;border-radius:14px;border:1px solid rgba(165,180,252,.24);background:rgba(18,20,38,.95);color:#f4f5fa;backdrop-filter:blur(32px) saturate(180%);-webkit-backdrop-filter:blur(32px) saturate(180%);box-shadow:0 22px 54px -10px rgba(4,6,18,.78),inset 0 1px 0 rgba(255,255,255,.12);animation:jyCselPop .14s cubic-bezier(.22,1.18,.36,1)}',
        'html[data-jy-theme="light"] .jy-csel-menu,html[data-theme="light"] .jy-csel-menu{background:rgba(255,255,255,.97);color:#181a24;border-color:rgba(30,32,48,.14);box-shadow:0 18px 44px -12px rgba(15,23,42,.22),inset 0 1px 0 #fff}',
        'html[data-jy-theme="light"] .jy-csel-btn,html[data-theme="light"] .jy-csel-btn{background:rgba(255,255,255,.92)!important;color:#181a24!important;border-color:rgba(30,32,48,.15)!important}',
        '@keyframes jyCselPop{from{opacity:0;transform:translateY(-4px) scale(.97)}to{opacity:1;transform:none}}',
        '.jy-csel-opt{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 10px;border:0!important;border-radius:9px;background:transparent!important;color:inherit!important;font:inherit;font-size:13px;font-weight:500;text-align:left;cursor:pointer;transition:background-color .1s ease}',
        '.jy-csel-opt:hover,.jy-csel-opt.is-focus{background:rgba(129,140,248,.18)!important}',
        '.jy-csel-opt.is-sel{background:rgba(129,140,248,.24)!important;color:#c7d2fe!important;font-weight:600}',
        'html[data-jy-theme="light"] .jy-csel-opt.is-sel,html[data-theme="light"] .jy-csel-opt.is-sel{background:rgba(79,70,229,.12)!important;color:#4338ca!important}',
        '.jy-csel-opt:disabled{opacity:.4;cursor:not-allowed}',
        '.jy-csel-check{font-size:12px;opacity:0;color:#818cf8;flex-shrink:0}',
        '.jy-csel-opt.is-sel .jy-csel-check{opacity:1}',
        '.jy-csel-dot{display:inline-block;width:7px;height:7px;border-radius:999px;margin-right:7px;flex-shrink:0}',
      ].join('\n');
      document.head.appendChild(st);
    }

    var activeMenu = null;
    var activeBtn = null;
    var activeSelect = null;

    function closeMenu() {
      if (activeMenu && activeMenu.parentNode) activeMenu.parentNode.removeChild(activeMenu);
      if (activeBtn) activeBtn.setAttribute('aria-expanded', 'false');
      activeMenu = null;
      activeBtn = null;
      activeSelect = null;
    }

    function scoreDotColor(val) {
      if (val === '1' || val === '2') return '#34d399';
      if (val === '0') return '#fb7185';
      if (val === 'N/A') return '#fbbf24';
      return '';
    }

    function openMenuFor(sel, btn) {
      if (sel.disabled) return;
      if (activeSelect === sel && activeMenu) {
        closeMenu();
        return;
      }
      closeMenu();
      var menu = document.createElement('div');
      menu.className = 'jy-csel-menu';
      menu.setAttribute('role', 'listbox');

      var opts = Array.prototype.slice.call(sel.options || []);
      var isCompactScore = opts.length <= 5 && opts.every(function (o) { return o.value === '' || o.value === '0' || o.value === '1' || o.value === '2' || o.value === 'N/A'; });

      opts.forEach(function (opt, idx) {
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'jy-csel-opt' + (idx === sel.selectedIndex ? ' is-sel' : '');
        item.disabled = Boolean(opt.disabled);
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', idx === sel.selectedIndex ? 'true' : 'false');

        var left = document.createElement('span');
        left.style.display = 'inline-flex';
        left.style.alignItems = 'center';
        left.style.minWidth = '0';
        left.style.overflow = 'hidden';
        left.style.textOverflow = 'ellipsis';
        left.style.whiteSpace = 'nowrap';
        if (isCompactScore) {
          var dotColor = scoreDotColor(opt.value);
          if (dotColor) {
            var dot = document.createElement('span');
            dot.className = 'jy-csel-dot';
            dot.style.background = dotColor;
            left.appendChild(dot);
          }
        }
        left.appendChild(document.createTextNode(opt.textContent || opt.label || opt.value || '—'));
        var chk = document.createElement('span');
        chk.className = 'jy-csel-check';
        chk.textContent = '✓';
        item.appendChild(left);
        item.appendChild(chk);

        item.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          if (opt.disabled) return;
          var changed = sel.selectedIndex !== idx;
          sel.selectedIndex = idx;
          closeMenu();
          if (sel.__jySync) sel.__jySync();
          if (changed) {
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          try { btn.focus(); } catch (e) {}
        });
        menu.appendChild(item);
      });

      document.body.appendChild(menu);
      var rect = btn.getBoundingClientRect();
      var menuW = Math.max(rect.width, isCompactScore ? 108 : 160);
      var menuH = Math.min(280, menu.scrollHeight + 12);
      var leftPos = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
      var spaceBelow = window.innerHeight - rect.bottom - 10;
      var topPos = spaceBelow >= menuH || spaceBelow >= rect.top
        ? rect.bottom + 6
        : Math.max(8, rect.top - menuH - 6);
      menu.style.left = leftPos + 'px';
      menu.style.top = topPos + 'px';
      menu.style.width = menuW + 'px';

      btn.setAttribute('aria-expanded', 'true');
      activeMenu = menu;
      activeBtn = btn;
      activeSelect = sel;

      var selItem = menu.querySelector('.jy-csel-opt.is-sel');
      if (selItem && selItem.scrollIntoView) selItem.scrollIntoView({ block: 'nearest' });
    }

    var proto = HTMLSelectElement.prototype;
    var valDesc = Object.getOwnPropertyDescriptor(proto, 'value');
    var idxDesc = Object.getOwnPropertyDescriptor(proto, 'selectedIndex');
    var disDesc = Object.getOwnPropertyDescriptor(proto, 'disabled');

    function enhanceSelect(sel) {
      if (!sel || sel.nodeName !== 'SELECT') return;
      if (sel.__jyEnhanced || sel.dataset.jyNativeSelect === '1') return;
      if (sel.multiple || (sel.size && sel.size > 1)) return;
      if (!sel.parentNode) return;
      ensureCustomSelectCss();
      sel.__jyEnhanced = true;

      var wrap = document.createElement('span');
      wrap.className = 'jy-csel-wrap';
      var computedW = '';
      try {
        var cs = window.getComputedStyle(sel);
        if (sel.style.width === '100%' || cs.display === 'block' || sel.id === 'order') {
          wrap.className += ' jy-csel-block';
        } else if (sel.style.width) {
          computedW = sel.style.width;
        }
      } catch (e) {}
      if (computedW) wrap.style.width = computedW;

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jy-csel-btn';
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));

      var labelSpan = document.createElement('span');
      labelSpan.className = 'jy-csel-label';
      var chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('viewBox', '0 0 20 20');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '1.9');
      chev.setAttribute('class', 'jy-csel-chev');
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M5.5 7.5L10 12l4.5-4.5');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      chev.appendChild(path);
      btn.appendChild(labelSpan);
      btn.appendChild(chev);

      sel.parentNode.insertBefore(wrap, sel);
      wrap.appendChild(sel);
      wrap.appendChild(btn);
      sel.classList.add('jy-csel-native');
      sel.tabIndex = -1;

      function sync() {
        var opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
        labelSpan.textContent = opt ? (opt.textContent || opt.label || opt.value || '—') : '—';
        btn.disabled = Boolean(sel.disabled);
      }
      sel.__jySync = sync;

      if (valDesc && valDesc.get && valDesc.set) {
        Object.defineProperty(sel, 'value', {
          configurable: true,
          get: function () { return valDesc.get.call(sel); },
          set: function (v) { valDesc.set.call(sel, v); sync(); }
        });
      }
      if (idxDesc && idxDesc.get && idxDesc.set) {
        Object.defineProperty(sel, 'selectedIndex', {
          configurable: true,
          get: function () { return idxDesc.get.call(sel); },
          set: function (v) { idxDesc.set.call(sel, v); sync(); }
        });
      }
      if (disDesc && disDesc.get && disDesc.set) {
        Object.defineProperty(sel, 'disabled', {
          configurable: true,
          get: function () { return disDesc.get.call(sel); },
          set: function (v) { disDesc.set.call(sel, v); sync(); }
        });
      }

      sel.addEventListener('change', sync);
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        openMenuFor(sel, btn);
      });
      btn.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'ArrowDown') {
          ev.preventDefault();
          openMenuFor(sel, btn);
        } else if (ev.key === 'Escape') {
          closeMenu();
        }
      });

      if (typeof MutationObserver !== 'undefined') {
        var optObs = new MutationObserver(sync);
        optObs.observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      }
      sync();
    }

    function scan(root) {
      if (!root || !root.querySelectorAll) return;
      if (root.nodeName === 'SELECT') enhanceSelect(root);
      var list = root.querySelectorAll('select');
      for (var i = 0; i < list.length; i++) enhanceSelect(list[i]);
    }

    document.addEventListener('click', function (ev) {
      if (activeMenu && !activeMenu.contains(ev.target) && (!activeBtn || !activeBtn.contains(ev.target))) {
        closeMenu();
      }
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && activeMenu) closeMenu();
    });
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', function (ev) {
      if (activeMenu && ev.target !== activeMenu && !activeMenu.contains(ev.target)) closeMenu();
    }, true);

    function start() {
      ensureCustomSelectCss();
      scan(document.body);
      if (typeof MutationObserver !== 'undefined' && document.body) {
        var domObs = new MutationObserver(function (muts) {
          for (var i = 0; i < muts.length; i++) {
            var added = muts[i].addedNodes;
            for (var j = 0; j < added.length; j++) {
              if (added[j] && added[j].nodeType === 1) scan(added[j]);
            }
          }
        });
        domObs.observe(document.body, { childList: true, subtree: true });
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start);
    } else {
      start();
    }
  })();

  try {
    document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
  } catch (e) {}

  // ── Built-in Plugin Bilingual Dictionary (covers all 12 built-in plugins + common SDK UI) ──
  var PLUGIN_ZH_TO_EN = {
    // Bionic Reader
    '替代 Bionic · 雅思阅读与 A-Level 英文文献仿生速读工作台': 'Bionic alternative · Speed-reading studio for IELTS & A-Level texts',
    '轻度': 'Light',
    '标准': 'Standard',
    '强效': 'Strong',
    '保存到本地': 'Save Locally',
    '粘贴任意英文文章、IELTS Reading 真题或 A-Level 讲义…': 'Paste any English article, IELTS Reading passage, or A-Level notes…',

    // Class Island
    '今日课表': "Today's Timetable",
    '暂无课程': 'No Classes',
    '在下方添加课程与时间': 'Add classes and times below',
    '添加': 'Add',
    '课程名（如 Physics）': 'Course name (e.g. Physics)',

    // CUE Explorer
    'CUE SQL 检索器 v1.0.0': 'CUE SQL Explorer v1.0.0',
    'CUE SQL 检索器（SDK 扩展模块）': 'CUE SQL Explorer (SDK Extension)',
    '全部学科': 'All Subjects',
    '检索': 'Search',
    '正在连接桌面 SQL 引擎...': 'Connecting to local SQL engine...',
    '按关键字检索 SQL 主库中的 CUE...': 'Search CUEs in local SQL database by keyword...',

    // Deep Calmness
    'Deep Calmness · 专注声景与呼吸': 'Deep Calmness · Focus Soundscapes & Breathing',
    'Deep Calmness · 专注声景与呼吸工坊': 'Deep Calmness · Focus Soundscapes & Breathing Studio',
    '100% 本地 Web Audio 实时合成 · 无损离线白噪音、双耳节拍（40Hz 专注 / 10Hz 放松）与呼吸节律': '100% local Web Audio synthesis · Offline noise, binaural beats (40Hz Focus / 10Hz Relax) & breathing',
    '▶ 开始播放声景': '▶ Play Soundscape',
    '⏸ 暂停声景': '⏸ Pause Soundscape',
    '全部静音': 'Mute All',
    '总音量': 'Master Volume',
    '🌧 雨夜深度刷题': '🌧 Rainy Night Study',
    '⚡ 40Hz Gamma 极速专注': '⚡ 40Hz Gamma Deep Focus',
    '🌊 海浪考前减压': '🌊 Ocean Pre-Exam Calm',
    '📚 图书馆暖色粉噪': '📚 Library Warm Pink Noise',
    '💾 保存当前混音': '💾 Save Current Mix',
    '呼吸引导：待机中': 'Breathing Guide: Standby',
    '支持 4-7-8 减压呼吸与 4-4-4-4 盒式专注呼吸，考前 2 分钟快速降心率。': 'Supports 4-7-8 calming breath & 4-4-4-4 box breathing to lower heart rate before exams.',
    '4-4-4-4 盒式专注呼吸': '4-4-4-4 Box Breathing',
    '4-7-8 考前减压呼吸': '4-7-8 Calm Breathing',
    '停止引导': 'Stop Guide',
    'Deep Calmness 内置音频引擎纯本地实时生成，不消耗网络流量，可与专注管控与防休眠同时运行。': 'Built-in audio engine synthesizes locally with zero network usage; works alongside Focus Guard & Keep Awake.',

    // Keep Awake
    '已关闭': 'Off',
    '已开启': 'Active',
    '运行中': 'Active',
    '替代 Amphetamine · 防止学习或下载时息屏休眠': 'Amphetamine alternative · Prevent display sleep while studying or downloading',
    '无限': 'Indefinite',
    '开启防休眠': 'Enable Keep Awake',
    '关闭防休眠': 'Disable Keep Awake',

    // LocalDrop (lan-file-drop)
    'LocalDrop 校园免发现快传': 'LocalDrop Campus Direct Transfer',
    'LocalDrop · 校园网免发现跨设备快传': 'LocalDrop · Zero-Discovery Campus File Drop',
    '替代 LocalSend 的零 mDNS 方案：手机直接打开本机 IP + 6 位配对码即可互传照片、PDF 与文字。': 'Zero-mDNS LocalSend alternative: open this Mac IP + 6-digit PIN on your phone to share photos, PDFs & text.',
    '未启动': 'Stopped',
    '开启快传服务': 'Start Drop Service',
    '停止快传服务': 'Stop Drop Service',
    '校园网禁用了设备发现（mDNS）？直接用下方 IP 在手机浏览器打开即可；若校园网开启了客户端隔离（AP 隔离），只需打开手机个人热点或 USB 共享网络，选择': 'Campus Wi-Fi blocks mDNS? Open the IP below on your phone browser. If AP isolation is active, use Personal Hotspot or USB tethering and select',
    'USB / 热点直连': 'USB / Hotspot Direct',
    '地址即可高速互传。': 'address for high-speed transfer.',
    '6 位一次性配对码': '6-Digit One-Time PIN',
    '发送到手机 / 其他设备': 'Send to Phone / Other Devices',
    '上传文件到传输队列': 'Upload File to Queue',
    '发送文字': 'Send Text',
    '刷新列表': 'Refresh List',
    '传输队列（双向实时同步）': 'Transfer Queue (Two-Way Live Sync)',
    '输入一段链接、公式或笔记，秒传到手机…': 'Enter a link, formula, or note to send to your phone…',

    // LAN Music Sync
    '局域网同步音乐控制台 v1.0.0': 'LAN Music Sync Console v1.0.0',
    '局域网同步音乐控制台（开放插件示例）': 'LAN Music Sync Console (Open Plugin Example)',
    '检查局域网状态...': 'Checking LAN status...',
    '▶ 广播同步播放': '▶ Broadcast Sync Play',
    '⏸ 广播同步暂停': '⏸ Broadcast Sync Pause',
    '刷新状态': 'Refresh Status',
    '请先在“局域网协同”标签页开启局域网服务，再用手机/平板扫码或输入局域网地址加入。': 'Enable LAN Service in the LAN Sync tab first, then scan QR or open the LAN address on your phone/tablet.',
    '当前房间地址与在线终端：': 'Room Address & Online Devices:',
    '曲目名称（如：Interstellar Main Theme）': 'Track title (e.g. Interstellar Main Theme)',
    '起始秒': 'Start sec',

    // Local LLM Studio
    '由 JackYun 桌面兼容层直连本机模型 · 无需手动配置 CORS': 'Direct local model bridge via JackYun Desktop · Zero CORS setup',
    '正在自动扫描本机模型…': 'Scanning local models…',
    '重新扫描': 'Rescan',
    '清空': 'Clear',
    'A-Level 导师': 'A-Level Tutor',
    'IELTS 批改': 'IELTS Grader',
    '错题拆解': 'Mistake Breakdown',
    '代码助手': 'Code Assistant',
    '发送': 'Send',
    '自定义端口': 'Custom Port',
    '输入问题，按回车发送给本机大模型（全程离线，不经过云端）…': 'Ask a question and press Enter to chat with your local LLM (100% offline)…',

    // Pomodoro Focus
    '开始专注': 'Start Focus',
    '暂停专注': 'Pause Focus',
    '继续专注': 'Resume Focus',
    '重置': 'Reset',

    // Python Study Engine
    'Python Study Engine · 原生后端引擎': 'Python Study Engine · Native Backend',
    '由 JackYun Sidecar 兼容层按需拉起独立 Python 3 进程': 'Spawns an isolated Python 3 process on demand via JackYun Sidecar',
    '待启动': 'Idle',
    '启动后端': 'Start Backend',
    '停止': 'Stop',
    'SM-2 遗忘曲线计算（Python 后端）': 'SM-2 Spaced Repetition Calculator (Python Backend)',
    '记忆评分 (0-5)': 'Recall Quality (0–5)',
    '已复习次数': 'Repetitions',
    '难度系数': 'Ease Factor',
    '上次间隔 (天)': 'Previous Interval (days)',
    '调用 Python 计算': 'Run Python Calculation',
    '等待调用…': 'Waiting for call…',
    '成绩分布统计（Python 后端）': 'Score Distribution Stats (Python Backend)',
    '输入成绩（英文逗号分隔）': 'Enter scores (comma-separated)',
    '计算均值与标准差': 'Compute Mean & Std Dev',

    // Sample Notes
    '桌面随手记 v1.0.0': 'Quick Notes v1.0.0',
    '桌面随手记 v1.1.0': 'Quick Notes v1.1.0',
    '桌面随手记（沙箱扩展模块）': 'Quick Notes (Sandboxed Extension)',
    '桌面随手记（沙箱扩展模块 · 搜索增强版）': 'Quick Notes (Sandboxed Extension · Search)',
    '运行在独立空源沙箱中，通过 SDK 读写模块专属 SQLite（module-data/sample-notes），与主应用完全隔离。': 'Runs in an isolated sandbox using its own SQLite storage (module-data/sample-notes).',
    '升级自 v1.0.0：保留独立 SQLite 笔记，新增实时关键字搜索，全程运行在空源沙箱中。': 'Upgraded from v1.0.0: preserves SQLite notes and adds live keyword search in an isolated sandbox.',
    '保存': 'Save',
    '删除': 'Delete',
    '输入一条离线笔记...': 'Write an offline note...',
    '搜索笔记关键字...': 'Search notes by keyword...',
  };

  var PLUGIN_EN_TO_ZH = {
    'Standby': '待机中',
    'Focus': '专注',
    '5m Break': '5分钟休息',
    'Bionic Reading Studio': 'Bionic 仿生速读台',
  };

  var PLUGIN_ZH_KEYS = Object.keys(PLUGIN_ZH_TO_EN).sort(function (a, b) {
    return b.length - a.length;
  });

  var isApplyingDom = false;
  var remoteCache = Object.create(null); // `${lang}::${src}` -> translated
  var remoteInFlight = false;
  var LATIN_WORD_RE = /[A-Za-z]{2,}/;

  function needsRemoteTranslation(str, lang) {
    var t = (str || '').trim();
    if (!t || /^[\d\s.,:;!?+\-*/%=()[\]{}<>|\\/@#$^&~`'"_–—·•…℃°%]+$/.test(t)) return false;
    if (lang === 'en') return CJK_RE.test(t);
    return !CJK_RE.test(t) && LATIN_WORD_RE.test(t) && t.length <= 300;
  }

  function translatePluginText(raw, lang) {
    if (!raw) return raw;
    var trimmed = raw.trim();
    if (!trimmed) return raw;
    var lead = raw.slice(0, raw.indexOf(trimmed));
    var trail = raw.slice(raw.indexOf(trimmed) + trimmed.length);

    var cacheKey = lang + '::' + trimmed;
    if (Object.prototype.hasOwnProperty.call(remoteCache, cacheKey)) {
      return lead + remoteCache[cacheKey] + trail;
    }

    if (lang === 'en') {
      if (!CJK_RE.test(trimmed)) return raw;
      if (Object.prototype.hasOwnProperty.call(PLUGIN_ZH_TO_EN, trimmed)) {
        return lead + PLUGIN_ZH_TO_EN[trimmed] + trail;
      }
      var m1 = trimmed.match(/^今日\s*(\d+)\s*轮$/);
      if (m1) return lead + 'Today: ' + m1[1] + ' rounds' + trail;
      var m2 = trimmed.match(/^在线终端[：:]\s*(\d+)\s*台$/);
      if (m2) return lead + 'Online devices: ' + m2[1] + ' devices' + trail;

      var out = trimmed;
      for (var i = 0; i < PLUGIN_ZH_KEYS.length; i++) {
        var k = PLUGIN_ZH_KEYS[i];
        if (k.length < 2) continue;
        if (out.indexOf(k) !== -1) {
          out = out.split(k).join(PLUGIN_ZH_TO_EN[k]);
          if (!CJK_RE.test(out)) break;
        }
      }
      return lead + out + trail;
    } else {
      if (CJK_RE.test(trimmed)) return raw;
      if (Object.prototype.hasOwnProperty.call(PLUGIN_EN_TO_ZH, trimmed)) {
        return lead + PLUGIN_EN_TO_ZH[trimmed] + trail;
      }
      return raw;
    }
  }

  function requestRemoteTranslations(missingList, lang) {
    if (remoteInFlight || !missingList.length || !window.parent || window.parent === window) return;
    remoteInFlight = true;
    callHost('translate', {
      from: lang === 'en' ? 'chinese_simplified' : 'english',
      to: lang === 'en' ? 'english' : 'chinese_simplified',
      texts: missingList,
    }, 20000)
      .then(function (translatedList) {
        remoteInFlight = false;
        if (!Array.isArray(translatedList) || translatedList.length !== missingList.length) return;
        var updated = false;
        for (var i = 0; i < missingList.length; i++) {
          var src = missingList[i];
          var dst = translatedList[i];
          if (typeof dst === 'string' && dst.trim()) {
            remoteCache[lang + '::' + src] = dst.trim();
            updated = true;
          }
        }
        if (updated) applyPluginDom();
      })
      .catch(function () {
        remoteInFlight = false;
      });
  }

  function applyPluginDom() {
    if (!document.body || isApplyingDom) return;
    isApplyingDom = true;
    var missingSet = Object.create(null);
    var missingList = [];
    function collectMissing(origStr, resultStr) {
      var trimmedOrig = (origStr || '').trim();
      var trimmedRes = (resultStr || '').trim();
      if (!trimmedOrig) return;
      var key = currentLang + '::' + trimmedOrig;
      if (Object.prototype.hasOwnProperty.call(remoteCache, key) || missingSet[trimmedOrig]) return;
      if (needsRemoteTranslation(trimmedRes, currentLang)) {
        missingSet[trimmedOrig] = true;
        missingList.push(trimmedOrig);
      }
    }
    try {
      document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
      if (document.title) {
        if (document.__jyOrigTitle === undefined) document.__jyOrigTitle = document.title;
        var nextTitle = translatePluginText(document.__jyOrigTitle, currentLang);
        if (document.title !== nextTitle) document.title = nextTitle;
        collectMissing(document.__jyOrigTitle, nextTitle);
      }
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      var node;
      while ((node = walker.nextNode())) {
        var parent = node.parentElement;
        if (!parent || /^(SCRIPT|STYLE|CODE|PRE|TEXTAREA|SVG)$/i.test(parent.tagName)) continue;
        if (parent.className && typeof parent.className === 'string' && /(material-icons|material-symbols|notranslate)/i.test(parent.className)) continue;
        var val = node.nodeValue;
        if (!val || !val.trim()) continue;
        if (node.__jyLastApplied !== undefined && val !== node.__jyLastApplied) {
          node.__jyOrigText = val;
        }
        if (node.__jyOrigText === undefined) node.__jyOrigText = val;
        var translated = translatePluginText(node.__jyOrigText, currentLang);
        node.__jyLastApplied = translated;
        if (val !== translated) node.nodeValue = translated;
        collectMissing(node.__jyOrigText, translated);
      }
      var els = document.querySelectorAll('[placeholder],[title],[aria-label]');
      var attrs = ['placeholder', 'title', 'aria-label'];
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        for (var a = 0; a < attrs.length; a++) {
          var attr = attrs[a];
          var cur = el.getAttribute(attr);
          if (!cur) continue;
          var ok = '__jyOrig_' + attr.replace(/-/g, '_');
          var lk = '__jyLast_' + attr.replace(/-/g, '_');
          if (el[lk] !== undefined && cur !== el[lk]) el[ok] = cur;
          if (el[ok] === undefined) el[ok] = cur;
          var nv = translatePluginText(el[ok], currentLang);
          el[lk] = nv;
          if (cur !== nv) el.setAttribute(attr, nv);
          collectMissing(el[ok], nv);
        }
      }
    } finally {
      isApplyingDom = false;
    }
    if (missingList.length > 0) {
      requestRemoteTranslations(missingList.slice(0, 60), currentLang);
    }
  }

  function setCurrentLang(next) {
    var normalized = next === 'en' ? 'en' : 'zh';
    var changed = normalized !== currentLang;
    currentLang = normalized;
    applyPluginDom();
    if (!changed) return;
    for (var i = 0; i < langListeners.length; i++) {
      try {
        langListeners[i](currentLang);
      } catch (e) {}
    }
    try {
      window.dispatchEvent(new CustomEvent('jackyun-language-change', { detail: { language: currentLang } }));
    } catch (e) {}
  }

  window.addEventListener('message', function (event) {
    var msg = event && event.data;
    if (!msg) return;
    if (msg.type === 'jackyun-theme' && (msg.theme === 'light' || msg.theme === 'gray' || msg.theme === 'dark')) {
      applyPluginTheme(msg.theme);
      return;
    }
    if (msg.type === 'jackyun-language' && (msg.language === 'zh' || msg.language === 'en')) {
      setCurrentLang(msg.language);
      return;
    }
    if (msg.type !== 'jackyun-sdk-res' || typeof msg.requestId !== 'string') return;
    var entry = pending[msg.requestId];
    if (!entry) return;
    delete pending[msg.requestId];
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'Desktop SDK request failed'));
  });

  window.addEventListener('storage', function (event) {
    if (event && event.key === 'jackyun_language' && (event.newValue === 'zh' || event.newValue === 'en')) {
      setCurrentLang(event.newValue);
    }
  });

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'jackyun-sdk-lang-req' }, '*');
    }
  } catch (e) {}

  function bootPluginI18n() {
    applyPluginDom();
    if (document.body) {
      var timer = null;
      new MutationObserver(function () {
        if (isApplyingDom || timer) return;
        timer = setTimeout(function () {
          timer = null;
          applyPluginDom();
        }, 40);
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootPluginI18n);
  } else {
    bootPluginI18n();
  }

  function callHost(channel, body, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var requestId = 'req-' + (++seq) + '-' + Date.now();
      var ms = timeoutMs || (channel === 'ai' ? 120000 : channel === 'backend' ? 35000 : 15000);
      var timer = setTimeout(function () {
        if (pending[requestId]) {
          delete pending[requestId];
          reject(new Error('Desktop SDK request timed out'));
        }
      }, ms);
      pending[requestId] = {
        resolve: function (value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject: function (err) {
          clearTimeout(timer);
          reject(err);
        },
      };
      window.parent.postMessage(
        {
          type: 'jackyun-sdk-req',
          requestId: requestId,
          channel: channel,
          body: body || {},
        },
        '*',
      );
    });
  }

  window.JackYunDesktop = Object.freeze({
    sdkVersion: '2.3.0',
    theme: Object.freeze({
      get: function () { return currentTheme; },
      onChange: function (cb) {
        if (typeof cb === 'function') themeListeners.push(cb);
        return function () { var idx = themeListeners.indexOf(cb); if (idx !== -1) themeListeners.splice(idx, 1); };
      },
    }),
    sandboxed: true,
    i18n: Object.freeze({
      getLang: function () {
        return currentLang;
      },
      isEn: function () {
        return currentLang === 'en';
      },
      pick: function (zh, en) {
        return currentLang === 'en' ? en : zh;
      },
      onChange: function (cb) {
        if (typeof cb === 'function') {
          langListeners.push(cb);
        }
        return function () {
          var idx = langListeners.indexOf(cb);
          if (idx !== -1) langListeners.splice(idx, 1);
        };
      },
    }),
    storage: Object.freeze({
      list: function () {
        return callHost('storage', { action: 'list' });
      },
      get: function (key) {
        return callHost('storage', { action: 'get', key: key });
      },
      set: function (key, value) {
        return callHost('storage', { action: 'set', key: key, value: value });
      },
      remove: function (key) {
        return callHost('storage', { action: 'remove', key: key });
      },
    }),
    cues: Object.freeze({
      search: function (params) {
        return callHost('cues', Object.assign({ action: 'query' }, params || {}));
      },
      stats: function () {
        return callHost('cues', { action: 'stats' });
      },
    }),
    lan: Object.freeze({
      status: function () {
        return callHost('lan', { action: 'status' });
      },
      start: function (port) {
        return callHost('lan', { action: 'start', port: port });
      },
      stop: function () {
        return callHost('lan', { action: 'stop' });
      },
      files: function () {
        return callHost('lan', { action: 'files-list' });
      },
      sendText: function (text, from) {
        return callHost('lan', { action: 'files-text', text: text, from: from || 'Mac' });
      },
      uploadFile: function (name, mime, base64, from) {
        return callHost('lan', { action: 'files-upload', name: name, mime: mime, base64: base64, from: from || 'Mac' }, 30000);
      },
      deleteFile: function (id) {
        return callHost('lan', { action: 'files-delete', id: id });
      },
      broadcast: function (channel, payload) {
        return callHost('lan', { action: 'broadcast', channel: channel, payload: payload });
      },
    }),
    power: Object.freeze({
      status: function () {
        return callHost('power', { action: 'status' });
      },
      start: function (minutes) {
        return callHost('power', { action: 'start', minutes: minutes || 0 });
      },
      stop: function () {
        return callHost('power', { action: 'stop' });
      },
    }),
    ai: Object.freeze({
      discover: function (customPort) {
        return callHost('ai', { action: 'discover', customPort: customPort || undefined }, 10000);
      },
      chat: function (params) {
        return callHost('ai', Object.assign({ action: 'chat' }, params || {}), 120000);
      },
    }),
    backend: Object.freeze({
      status: function () {
        return callHost('backend', { action: 'status' });
      },
      start: function () {
        return callHost('backend', { action: 'start' });
      },
      stop: function () {
        return callHost('backend', { action: 'stop' });
      },
      fetch: function (path, options) {
        var opts = options || {};
        return callHost('backend', {
          action: 'fetch',
          path: path || '/',
          method: opts.method || 'GET',
          body: opts.body,
        });
      },
    }),
    island: Object.freeze({
      publish: function (payload) {
        return callHost('island', Object.assign({ action: 'publish' }, payload || {}));
      },
      clear: function (source) {
        return callHost('island', { action: 'clear', source: source || undefined });
      },
      summon: function () {
        return callHost('island', { action: 'summon' });
      },
    }),
    notes: Object.freeze({
      list: function () {
        return callHost('notes', { action: 'list' });
      },
      read: function (id) {
        return callHost('notes', { action: 'read', id: id });
      },
      write: function (note) {
        return callHost('notes', Object.assign({ action: 'write' }, note || {}));
      },
    }),
    native: Object.freeze({
      status: function () {
        return callHost('native', { action: 'status' });
      },
      launch: function (args) {
        return callHost('native', { action: 'launch', args: Array.isArray(args) ? args : [] }, 35000);
      },
      run: function (args) {
        return callHost('native', { action: 'launch', args: Array.isArray(args) ? args : [] }, 35000);
      },
      stop: function () {
        return callHost('native', { action: 'stop' });
      },
    }),
    drive: Object.freeze({
      status: function () {
        return callHost('drive', { action: 'status' });
      },
      saveConfig: function (config) {
        return callHost('drive', { action: 'save-config', config: config || {} });
      },
      selectPreset: function (presetId, hotkeyIndex) {
        if (presetId && typeof presetId === 'object') {
          return callHost('drive', { action: 'select-preset', presetId: presetId.presetId, hotkeyIndex: presetId.hotkeyIndex });
        }
        return callHost('drive', { action: 'select-preset', presetId: presetId, hotkeyIndex: hotkeyIndex });
      },
      startOAuth: function (clientId, clientSecret) {
        return callHost('drive', { action: 'start-oauth', clientId: clientId, clientSecret: clientSecret }, 190000);
      },
      disconnectOAuth: function () {
        return callHost('drive', { action: 'disconnect-oauth' });
      },
      uploadFile: function (filePath, presetId) {
        return callHost('drive', { action: 'upload-file', filePath: filePath, presetId: presetId }, 120000);
      },
      pickFolder: function (defaultPath) {
        return callHost('drive', { action: 'pick-folder', defaultPath: defaultPath || '' }, 65000);
      },
      pickFile: function () {
        return callHost('drive', { action: 'pick-file' }, 65000);
      },
      testWrite: function (dirPath) {
        return callHost('drive', { action: 'test-write', dirPath: dirPath });
      },
      revealDir: function (dirPath) {
        return callHost('drive', { action: 'reveal-file', filePath: dirPath, ensureDir: true });
      },
      revealFile: function (filePath) {
        return callHost('drive', { action: 'reveal-file', filePath: filePath });
      },
      openFile: function (filePath) {
        return callHost('drive', { action: 'open-file', filePath: filePath });
      },
    }),
    api: function (path, options) {
      var opts = options && typeof options === 'object' ? options : {};
      return callHost(
        'desktop-api',
        { path: String(path || ''), method: opts.method || 'GET', body: opts.body },
        typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 20000
      );
    },
    host: Object.freeze({
      openRoute: function (path) {
        return callHost('open-route', { path: path || '/' });
      },
    }),
    system: Object.freeze({
      health: function () {
        return callHost('health', {});
      },
      notify: function (title, body) {
        return callHost('notify', { title: title || 'JackYun Desktop', body: body || '' });
      },
    }),
  });
})();
