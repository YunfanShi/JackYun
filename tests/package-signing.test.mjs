import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPackageFromDir, installPackage, listPackages } from '../src/package-store.mjs';

const require = createRequire(import.meta.url);
const { generateSigningKeyPair, signManifest, verifyManifestSignature } = require('../src/package-signing.cjs');
const { loadSecurityConfig } = require('../src/package-api.cjs');

test('Ed25519 signing verifies valid packages and rejects unsigned or tampered packages in strict mode', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-signing-'));
  try {
    const { publicKey, privateKey } = generateSigningKeyPair();
    const trustedPublicKeys = { 'jackyun-official-1': publicKey };
    const src = join(root, 'src');
    const pkgDir = join(root, 'pkg');
    const store = join(root, 'store');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'index.html'), '<h1>Signed Module</h1>');

    await createPackageFromDir(src, pkgDir, {
      id: 'signed-mod',
      name: '已签名模块',
      version: '1.0.0',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui'],
      ui: { title: '已签名模块', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });

    // Strict mode rejects unsigned package
    await assert.rejects(
      installPackage(store, pkgDir, { requireSignature: true, trustedPublicKeys }),
      /signature verification failed: unsigned/,
    );

    // Sign manifest -> strict mode accepts and marks trust='verified'
    const manifestPath = join(pkgDir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const signed = signManifest(manifest, privateKey, 'jackyun-official-1');
    assert.equal(verifyManifestSignature(signed, trustedPublicKeys).verified, true);
    await writeFile(manifestPath, JSON.stringify(signed, null, 2));

    const installed = await installPackage(store, pkgDir, { requireSignature: true, trustedPublicKeys });
    assert.equal(installed.trust, 'verified');
    assert.equal(installed.signerKeyId, 'jackyun-official-1');

    const listed = await listPackages(store);
    assert.equal(listed[0].trust, 'verified');
    assert.equal(listed[0].signerKeyId, 'jackyun-official-1');

    // Tampering with signed manifest causes verification failure even in non-strict mode when trusted keys are configured
    const tamperedDir = join(root, 'pkg-tampered');
    await createPackageFromDir(src, tamperedDir, {
      id: 'signed-mod',
      name: '已签名模块',
      version: '1.0.1',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui'],
      ui: { title: '已签名模块', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });
    const m2 = JSON.parse(await readFile(join(tamperedDir, 'manifest.json'), 'utf8'));
    const signed2 = signManifest(m2, privateKey, 'jackyun-official-1');
    signed2.name = '被篡改的名称';
    await writeFile(join(tamperedDir, 'manifest.json'), JSON.stringify(signed2, null, 2));

    await assert.rejects(
      installPackage(store, tamperedDir, { requireSignature: false, trustedPublicKeys }),
      /invalid or untrusted/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
