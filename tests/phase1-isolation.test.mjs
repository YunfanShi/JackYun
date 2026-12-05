import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { generateSigningKeyPair } = require('../src/package-signing.cjs');
const { loadSecurityConfig } = require('../src/package-api.cjs');

const panelPath = fileURLToPath(new URL('../overlays/desktop-packages-panel.tsx', import.meta.url));
const sdkPath = fileURLToPath(new URL('../src/module-sdk.js', import.meta.url));

test('module iframe enforces opaque-origin sandbox without allow-same-origin and SDK uses postMessage bridge', async () => {
  const panel = await readFile(panelPath, 'utf8');
  assert.match(panel, /sandbox="allow-scripts allow-forms"/);
  assert.doesNotMatch(panel, /sandbox="[^"]*allow-same-origin[^"]*"/);
  assert.match(panel, /event\.source !== targetWindow/);

  const sdk = await readFile(sdkPath, 'utf8');
  assert.match(sdk, /window\.parent\.postMessage/);
  assert.doesNotMatch(sdk, /fetch\(/);
});

test('package-api loadSecurityConfig automatically enforces requireSignature when trusted keys exist', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-sec-policy-'));
  try {
    // Initially no trusted keys -> dev mode (requireSignature: false)
    assert.equal(loadSecurityConfig(dataDir).requireSignature, false);

    // Adding trusted public key automatically switches requireSignature -> true
    const { publicKey } = generateSigningKeyPair();
    const secDir = join(dataDir, 'security');
    await mkdir(secDir, { recursive: true });
    await writeFile(join(secDir, 'trusted-keys.json'), JSON.stringify({ 'jackyun-official-1': publicKey }));
    const cfg = loadSecurityConfig(dataDir);
    assert.equal(cfg.requireSignature, true);
    assert.deepEqual(cfg.trustedKeyIds, ['jackyun-official-1']);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
