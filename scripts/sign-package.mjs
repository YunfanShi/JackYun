import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { generateSigningKeyPair, signManifest, verifyManifestSignature } = require('../src/package-signing.cjs');

const [command, ...args] = process.argv.slice(2);

if (command === 'keygen') {
  const outDir = resolve(args[0] || '.signing-keys');
  const { publicKey, privateKey } = generateSigningKeyPair();
  await writeFile(join(outDir, 'ed25519-public.pem'), publicKey, { mode: 0o644 });
  await writeFile(join(outDir, 'ed25519-private.pem'), privateKey, { mode: 0o600 });
  console.log(`Generated Ed25519 signing keypair in ${outDir}`);
} else if (command === 'sign') {
  const [packageDir, privateKeyPath, keyId = 'jackyun-official-1'] = args;
  if (!packageDir || !privateKeyPath) {
    console.error('Usage: node scripts/sign-package.mjs sign <packageDir> <privateKeyPem> [keyId]');
    process.exit(1);
  }
  const manifestPath = join(resolve(packageDir), 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const privateKey = await readFile(resolve(privateKeyPath), 'utf8');
  const signed = signManifest(manifest, privateKey, keyId);
  await writeFile(manifestPath, JSON.stringify(signed, null, 2));
  console.log(`Signed ${manifest.id}@${manifest.version} with keyId=${keyId}`);
} else if (command === 'verify') {
  const [packageDir, publicKeyPath, keyId = 'jackyun-official-1'] = args;
  if (!packageDir || !publicKeyPath) {
    console.error('Usage: node scripts/sign-package.mjs verify <packageDir> <publicKeyPem> [keyId]');
    process.exit(1);
  }
  const manifest = JSON.parse(await readFile(join(resolve(packageDir), 'manifest.json'), 'utf8'));
  const publicKey = await readFile(resolve(publicKeyPath), 'utf8');
  const result = verifyManifestSignature(manifest, { [keyId]: publicKey });
  console.log(JSON.stringify(result, null, 2));
  if (!result.verified) process.exit(1);
} else {
  console.error('Usage: node scripts/sign-package.mjs <keygen|sign|verify> ...');
  process.exit(1);
}
