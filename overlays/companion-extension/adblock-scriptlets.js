(function () {
  'use strict';

  // Lightweight uBO / AdGuard-inspired anti-adblock scriptlets (MAIN world)
  // Default active at document_start; disabled immediately if ISOLATED adblock.js signals allowlist/off.
  let disabled = false;

  const neutralizeAntiAdblock = () => {
    if (disabled) return;
    try {
      const noop = () => {};
      const falseFn = () => false;
      const trueFn = () => true;

      // Common global flags probed by anti-adblock scripts
      const defineConst = (prop, val) => {
        try {
          Object.defineProperty(window, prop, {
            configurable: true,
            get: () => (disabled ? undefined : val),
            set: () => {},
          });
        } catch {}
      };
      defineConst('canRunAds', true);
      defineConst('isAdBlockActive', false);
      defineConst('adblockDetected', false);
      defineConst('adBlockEnabled', false);

      // FuckAdBlock / BlockAdBlock stub
      const createFabStub = () => {
        const stub = {
          onDetected: () => stub,
          onNotDetected: (cb) => { if (!disabled && typeof cb === 'function') setTimeout(cb, 0); return stub; },
          on: (detected, cb) => { if (!disabled && !detected && typeof cb === 'function') setTimeout(cb, 0); return stub; },
          check: falseFn,
          emitEvent: () => stub,
          clearEvent: noop,
          setOption: () => stub,
        };
        return stub;
      };
      if (!window.fuckAdBlock) defineConst('fuckAdBlock', createFabStub());
      if (!window.blockAdBlock) defineConst('blockAdBlock', createFabStub());
      if (!window.sniffAdBlock) defineConst('sniffAdBlock', createFabStub());
      if (!window.FuckAdBlock) window.FuckAdBlock = function () { return createFabStub(); };
      if (!window.BlockAdBlock) window.BlockAdBlock = function () { return createFabStub(); };

      // Prevent YouTube / video players from detecting adblock via ad-blocker bait variables
      if (location.hostname.endsWith('youtube.com')) {
        const origParse = JSON.parse;
        JSON.parse = function (text, reviver) {
          const data = origParse.call(this, text, reviver);
          if (!disabled && data && typeof data === 'object') {
            if (Array.isArray(data.adPlacements)) data.adPlacements = [];
            if (Array.isArray(data.playerAds)) data.playerAds = [];
            if (data.adSlots) data.adSlots = [];
          }
          return data;
        };
      }
    } catch {}
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    if (event.data.type === 'JY_ADBLOCK_SCRIPTLETS_STATE') {
      disabled = event.data.enabled === false;
    }
  });

  neutralizeAntiAdblock();
})();
