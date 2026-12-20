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
})();
