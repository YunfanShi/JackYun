(function () {
  'use strict';
  var KEY = 'jackyun_theme';
  var CSS_HREF = '/shared/legacy-theme.css';

  function normalize(value) {
    return value === 'light' || value === 'gray' || value === 'dark' ? value : 'light';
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
  var DARK_TEXT_RE = /^(?:#000(?:000)?|#[1-6]{3}|#1[0-9a-f]{5}|#2[0-9a-f]{5}|#3[0-9a-f]{5}|#4[0-9a-f]{5}|black|rgb\(\s*[0-6]\d?\s*,\s*[0-6]\d?\s*,\s*[0-6]\d?\s*\))$/i;

  function harmonizeElement(el, isDark) {
    if (!el || !el.style) return;
    if (isDark) {
      var bg = (el.style.backgroundColor || '').trim();
      var bgShort = (el.style.background || '').trim();
      if (bg && LIGHT_BG_RE.test(bg)) {
        if (el.dataset.jyOrigBg === undefined) el.dataset.jyOrigBg = bg;
        el.style.backgroundColor = 'var(--jy-card-alt)';
      } else if (bgShort && LIGHT_BG_RE.test(bgShort)) {
        if (el.dataset.jyOrigBgShort === undefined) el.dataset.jyOrigBgShort = bgShort;
        el.style.background = 'var(--jy-card-alt)';
      }
      var col = (el.style.color || '').trim();
      if (col && DARK_TEXT_RE.test(col)) {
        if (el.dataset.jyOrigColor === undefined) el.dataset.jyOrigColor = col;
        el.style.color = 'var(--jy-text)';
      }
    } else {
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
  }

  function harmonizeInlineSurfaces(theme, root) {
    try {
      var scope = root || document.body;
      if (!scope) return;
      var isDark = theme === 'dark' || theme === 'gray';
      if (scope.nodeType === 1 && scope.hasAttribute && scope.hasAttribute('style')) {
        harmonizeElement(scope, isDark);
      }
      if (typeof scope.querySelectorAll === 'function') {
        var nodes = scope.querySelectorAll('[style]');
        for (var i = 0; i < nodes.length; i++) {
          harmonizeElement(nodes[i], isDark);
        }
      }
    } catch (e) {}
  }

  var inlineObserver = null;
  var pendingNodes = [];
  var rafScheduled = false;

  function flushPendingInlineNodes() {
    rafScheduled = false;
    var theme = document.documentElement.dataset.jyTheme;
    if (theme !== 'dark' && theme !== 'gray') {
      pendingNodes = [];
      return;
    }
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
      var theme = document.documentElement.dataset.jyTheme;
      if (theme !== 'dark' && theme !== 'gray') return;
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
    if (next === 'dark' || next === 'gray') ensureInlineObserver();
    var quizIcon = typeof document.querySelector === 'function' && document.querySelector('#view-input #input-text') &&
      document.querySelector('#theme-btn .material-icons-round');
    if (quizIcon) quizIcon.textContent = next === 'light' ? 'light_mode' : next === 'gray' ? 'brightness_6' : 'dark_mode';
  }

  function readTheme() {
    try { return normalize(localStorage.getItem(KEY)); } catch (e) { return 'light'; }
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
    if (event.source === window.parent && event.origin === window.location.origin && event.data && event.data.type === 'jackyun-theme') {
      apply(event.data.theme);
    }
  });

  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply(event.newValue);
  });
})();
