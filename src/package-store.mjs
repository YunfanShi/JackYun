import { createHash, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';

const validId = /^[a-z][a-z0-9-]{0,63}$/;
const validVersion = /^\d+\.\d+\.\d+$/;
const validHash = /^[a-f0-9]{64}$/;

function validateManifest(manifest) {
  if (!manifest || manifest.format !== 1 || !validId.test(manifest.id) || !validVersion.test(manifest.version)
    || !manifest.files || Array.isArray(manifest.files) || typeof manifest.files !== 'object' || !Object.keys(manifest.files).length) throw new Error('Invalid package manifest');
  for (const [path, hash] of Object.entries(manifest.files)) {
    if (isAbsolute(path) || path.includes('\\') || path === 'manifest.json' || normalize(path) !== path || path.split('/').some((part) => !part || part === '.' || part === '..') || !validHash.test(hash)) throw new Error('Invalid package file');
  }
}

async function verifyFile(root, path, expected) {
  const parts = path.split('/');
  let current = root;
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (i < parts.length - 1 ? !info.isDirectory() : !info.isFile())) throw new Error('Package contains an invalid file');
  }
  const digest = createHash('sha256').update(await readFile(current)).digest('hex');
  if (digest !== expected) throw new Error(`Package checksum mismatch: ${path}`);
  return current;
}

async function writeState(root, id, state) {
  const dir = join(root, id);
  const temp = join(dir, `.state-${randomUUID()}`);
  try { await writeFile(temp, JSON.stringify(state), { flag: 'wx' }); await rename(temp, join(dir, 'state.json')); }
  finally { await rm(temp, { force: true }); }
}

export async function installPackage(store, source) {
  const root = resolve(store), packageRoot = resolve(source);
  if (root === packageRoot || packageRoot.startsWith(root + sep) || root.startsWith(packageRoot + sep)) throw new Error('Package and store must be separate');
  const manifestPath = join(packageRoot, 'manifest.json');
  if (!(await lstat(manifestPath)).isFile() || (await lstat(manifestPath)).isSymbolicLink()) throw new Error('Invalid manifest file');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  validateManifest(manifest);
  const dir = join(root, manifest.id), versions = join(dir, 'versions');
  await mkdir(versions, { recursive: true });
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  const stage = join(versions, `.stage-${randomUUID()}`), target = join(versions, manifest.version);
  try {
    await mkdir(stage);
    for (const [path, hash] of Object.entries(manifest.files)) {
      const input = await verifyFile(packageRoot, path, hash), output = join(stage, path);
      await mkdir(dirname(output), { recursive: true });
      await cp(input, output, { errorOnExist: true, force: false });
      await verifyFile(stage, path, hash);
    }
    await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx' });
    // A version is immutable. Do not replace files referenced by a previous state.
    await mkdir(target);
    await rm(target, { recursive: true });
    await rename(stage, target);
    let previous = null;
    try { previous = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')).active || null; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await writeState(root, manifest.id, { active: manifest.version, previous });
    return { id: manifest.id, version: manifest.version, previous };
  } finally { await rm(stage, { recursive: true, force: true }); await rm(lock, { recursive: true, force: true }); }
}

export async function rollbackPackage(store, id) {
  if (!validId.test(id)) throw new Error('Invalid package id');
  const root = resolve(store), dir = join(root, id);
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  try {
  const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
  if (!validVersion.test(state.active) || !validVersion.test(state.previous || '')) throw new Error('No previous version available');
  const previous = join(dir, 'versions', state.previous);
  const manifest = JSON.parse(await readFile(join(previous, 'manifest.json'), 'utf8'));
  validateManifest(manifest);
  if (manifest.id !== id || manifest.version !== state.previous) throw new Error('Previous package is invalid');
  for (const [path, hash] of Object.entries(manifest.files)) await verifyFile(previous, path, hash);
  const next = { active: state.previous, previous: state.active };
  await writeState(root, id, next);
  return next;
  } finally { await rm(lock, { recursive: true, force: true }); }
}
