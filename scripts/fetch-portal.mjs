import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = join(root, 'website');
const { repository, ref } = JSON.parse(await readFile(join(root, 'website-version.json'), 'utf8'));
if (repository !== 'https://github.com/YunfanShi/YunfanShi.github.io' || !/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid upstream repository or revision.');
if (await access(destination).then(() => true, () => false)) throw new Error('website/ already exists; refusing to overwrite it.');
for (const args of [['clone', '--no-checkout', repository, destination], ['-C', destination, 'checkout', '--detach', ref]]) {
  const result = spawnSync('git', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Unable to fetch the pinned website version.');
}
