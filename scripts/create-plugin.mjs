import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawId = (process.argv[2] || '').trim().toLowerCase();
const displayName = (process.argv[3] || rawId).trim();

if (!/^[a-z][a-z0-9-]{0,63}$/.test(rawId)) {
  console.error('Usage: npm run create:plugin <plugin-id> [display-name]');
  console.error('Example: npm run create:plugin my-timer "我的局域网计时器"');
  process.exit(1);
}

const srcDir = join(desktop, 'examples', rawId);
const outDir = join(desktop, 'dist-packages', `${rawId}-1.0.0`);
await mkdir(srcDir, { recursive: true });

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${displayName}</title>
  <script src="/__desktop/v1/sdk.js"></script>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 16px; line-height: 1.5; }
    button { padding: 8px 12px; border-radius: 8px; border: 1px solid #8884; background: transparent; color: inherit; cursor: pointer; }
  </style>
</head>
<body>
  <h3>${displayName} (v1.0.0)</h3>
  <p id="info">正在连接 JackYun Desktop SDK...</p>
  <button id="saveBtn" type="button">写入一条隔离存储测试数据</button>
  <script>
    const sdk = window.JackYunDesktop;
    const info = document.getElementById('info');
    sdk.system.health().then((h) => {
      info.textContent = '已连接桌面核心 v' + h.desktopVersion + '（SDK ' + sdk.sdkVersion + '，空源沙箱模式）';
    });
    document.getElementById('saveBtn').onclick = async () => {
      await sdk.storage.set('hello', { at: new Date().toISOString() });
      const list = await sdk.storage.list();
      info.textContent = '已保存！当前模块隔离存储共有 ' + list.length + ' 条记录。';
    };
  </script>
</body>
</html>
`;

await writeFile(join(srcDir, 'index.html'), html);
const packed = await createPackageFromDir(srcDir, outDir, {
  id: rawId,
  name: displayName,
  description: `自定义 JackYun 桌面插件：${displayName}`,
  version: '1.0.0',
  kind: 'module',
  entry: 'index.html',
  capabilities: ['ui', 'storage'],
  permissions: ['module-storage'],
  ui: { title: displayName, entry: 'index.html' },
  minDesktopVersion: DESKTOP_CORE_VERSION,
});

console.log(`Created plugin source at: ${srcDir}`);
console.log(`Packed installable package at: ${packed.outDir}`);
