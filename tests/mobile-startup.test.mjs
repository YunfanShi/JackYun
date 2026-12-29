import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const native = readFileSync(new URL('../android/app/src/main/java/top/jackyun/android/MainActivity.kt', import.meta.url), 'utf8');
const offlineHtml = readFileSync(new URL('../android/app/src/main/assets/www/offline.html', import.meta.url), 'utf8');
const mobile = readFileSync(new URL('../overlays/mobile-app-page.tsx', import.meta.url), 'utf8');
const gate = readFileSync(new URL('../overlays/desktop-cookie-compatibility-gate.tsx', import.meta.url), 'utf8');
const readiness = native.match(/val readiness = """([\s\S]+?)"""\.trimIndent\(\)/)?.[1];
assert.ok(readiness);

function ready({ hostname = '192.168.1.2', pathname = '/m', marker, content = '', heading = false, offline = false, busy = false, state = 'complete' } = {}) {
  const location = { hostname, pathname };
  const document = {
    readyState: state, body: { innerText: content },
    querySelector(selector) {
      if (selector === '[data-jy-mobile-workbench]') return marker === undefined ? null : { getAttribute: () => marker };
      if (selector === 'main h1,main button') return heading ? {} : null;
      if (selector.includes('aria-busy')) return busy ? {} : null;
      return null;
    }
  };
  return runInNewContext(readiness, { location, document, window: { location, __JACKYUN_OFFLINE_READY__: offline } });
}

test('native renderer guard rejects empty or non-hydrated mobile pages', () => {
  assert.equal(ready(), false);
  assert.equal(ready({ marker:'pending', content:'Visible but still loading', heading:true }), false);
  assert.equal(ready({ marker:'ready', state:'loading' }), false);
  assert.equal(ready({ marker:'ready' }), true);
  assert.equal(ready({ heading:true, content:'Older Mac workbench rendered' }), true);
  assert.equal(ready({ pathname:'/dashboard', busy:true, content:'Still busy with no useful content' }), false);
});

test('offline assets must finish their initialization before hiding the native guard', () => {
  assert.equal(ready({ hostname:'appassets.androidplatform.net' }), false);
  assert.equal(ready({ hostname:'appassets.androidplatform.net', offline:true }), true);
  assert.match(offlineHtml, /window\.__JACKYUN_OFFLINE_READY__ = true/);
  assert.match(mobile, /data-jy-mobile-ready=\{hydrated \? "ready" : "pending"\}/);
});

test('native connection route and recovery paths stay available', () => {
  const landing = native.match(/private fun adaptLandingUrl[\s\S]+?(?=private fun loadPortalUrl)/)[0];
  assert.match(landing, /\.path\("\/m"\)/);
  assert.doesNotMatch(landing, /currentDeviceClass/);
  assert.doesNotMatch(native, /\.postVisualStateCallback\(/);
  assert.match(native, /departingOfflineView = previous/);
  assert.match(native, /disposeDepartingOfflineView\(\)/);
  assert.match(native, /liveFailureNotice = "\$message/);
  assert.match(offlineHtml, /__JACKYUN_LIVE_FAILURE__/);
  assert.match(native, /render-timeout/);
  assert.match(native, /onRenderProcessGone/);
  assert.match(native, /兼容渲染模式/);
  assert.doesNotMatch(native, /setLayerType\(View\.LAYER_TYPE_HARDWARE/);
  assert.match(gate, /if \(supported !== false\) return children/);
});
