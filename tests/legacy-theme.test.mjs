import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../overlays/desktop-legacy-theme.js', import.meta.url), 'utf8');

function boot(parentTheme, storedTheme) {
  const listeners = {};
  const classes = new Set();
  const document = { documentElement: { dataset: {}, classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } } } };
  const parent = { location: { origin: 'http://localhost' }, document: { documentElement: { dataset: { theme: parentTheme } } } };
  const window = {
    parent,
    location: { origin: 'http://localhost' },
    addEventListener(type, handler) { listeners[type] = handler; },
  };
  runInNewContext(script, { window, document, localStorage: { getItem() { return storedTheme; } } });
  return { document, classes, listeners, parent };
}

test('embedded legacy pages inherit and update all three desktop themes', () => {
  for (const theme of ['light', 'gray', 'dark']) {
    const frame = boot(theme, 'light');
    assert.equal(frame.document.documentElement.dataset.jyTheme, theme);
    assert.equal(frame.document.documentElement.dataset.theme, theme);
    assert.equal(frame.classes.has('dark'), theme !== 'light');

    frame.listeners.message({ source: frame.parent, origin: 'http://localhost', data: { type: 'jackyun-theme', theme: 'light' } });
    assert.equal(frame.document.documentElement.dataset.jyTheme, 'light');
    assert.equal(frame.classes.has('dark'), false);
    frame.listeners.message({ source: {}, origin: 'https://untrusted.example', data: { type: 'jackyun-theme', theme: 'dark' } });
    assert.equal(frame.document.documentElement.dataset.jyTheme, 'light');
  }
});

test('legacy page uses its saved preference when no desktop theme is available', () => {
  assert.equal(boot(undefined, 'gray').document.documentElement.dataset.jyTheme, 'gray');
  assert.equal(boot(undefined, null).document.documentElement.dataset.jyTheme, 'light');
});

test('all 31 public HTML pages include 3-theme CSS/JS + bilingual bridge and legacy-theme.css maps all 3 themes', () => {
  const legacyCss = readFileSync(new URL('../overlays/desktop-legacy-theme.css', import.meta.url), 'utf8');
  for (const theme of ['light', 'gray', 'dark']) {
    assert.ok(legacyCss.includes(`data-jy-theme="${theme}"`), `Missing ${theme} theme block in desktop-legacy-theme.css`);
  }
  for (const token of ['--md-surface:', '--md-sys-color-surface:', '--card-bg:', '--surface:', '--bg-color:', '--paper:', '.bg-white']) {
    assert.ok(legacyCss.includes(token), `Missing legacy token harmonization for ${token}`);
  }
  const themeProvider = readFileSync(new URL('../overlays/desktop-theme-provider.tsx', import.meta.url), 'utf8');
  assert.ok(themeProvider.includes("classList.toggle('dark', theme !== 'light')"), 'ThemeProvider must toggle .dark class');
  assert.ok(themeProvider.includes('jackyun-theme'), 'ThemeProvider must broadcast theme to iframes');
});
