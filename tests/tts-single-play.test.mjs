import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../website/jackyun-portal/node_modules/typescript');

test('Edge playback failure after speech begins does not replay through system speech', async () => {
  let source = await readFile(new URL('../overlays/desktop-tts-config.ts', import.meta.url), 'utf8');
  source = source.replace("import { workspaceStorage } from './sync/repository.ts';", "const workspaceStorage = globalThis.__testStorage;");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
  globalThis.__testStorage = { getItem: () => JSON.stringify({ engine: 'edge', rate: 1, pitch: 1, ttsLanguage: 'en-US' }) };
  let systemCount = 0;
  globalThis.window = { location: { hostname: 'localhost' }, speechSynthesis: { cancel() {}, getVoices() { return []; }, speak() { systemCount++; } } };
  globalThis.SpeechSynthesisUtterance = class {};
  globalThis.Audio = class {
    paused = false; ended = false;
    async play() { this.onplay?.(); this.onerror?.(); throw new Error('playback failed'); }
    pause() {}
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Blob(['audio']));
  try {
    const tts = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
    let finished = 0;
    tts.speakWithConfig('Hello', undefined, () => finished++);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(systemCount, 0);
    assert.equal(finished, 1);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.window; delete globalThis.Audio; delete globalThis.SpeechSynthesisUtterance; delete globalThis.__testStorage;
  }
});
