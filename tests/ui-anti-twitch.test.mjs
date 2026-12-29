import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('overlays have no self-retriggering useCallback -> useEffect state loops', () => {
  const overlaysDir = path.join(root, 'overlays');
  const files = fs.readdirSync(overlaysDir).filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));
  const offenders = [];

  for (const name of files) {
    const src = fs.readFileSync(path.join(overlaysDir, name), 'utf8');
    const lines = src.split('\n');
    const cbRe = /const\s+(\w+)\s*=\s*useCallback\s*\(/g;
    let m;
    while ((m = cbRe.exec(src))) {
      const startLine = src.slice(0, m.index).split('\n').length;
      const slice = lines.slice(startLine - 1, startLine + 100).join('\n');
      const depMatch = slice.match(/\},\s*\[([^\]]*)\]\s*\)/);
      if (!depMatch) continue;
      const body = slice.slice(0, depMatch.index);
      const deps = depMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
      for (const dep of deps) {
        if (!/^[a-z]\w*$/.test(dep)) continue;
        const setter = `set${dep[0].toUpperCase()}${dep.slice(1)}`;
        if (body.includes(`${setter}(`)) {
          const inEffect = new RegExp(`useEffect\\([\\s\\S]{0,600}\\[[^\\]]*\\b${m[1]}\\b[^\\]]*\\]`).test(src);
          if (inEffect) {
            offenders.push(`${name}:${startLine} (${m[1]} sets ${setter} while depending on ${dep})`);
          }
        }
      }
    }
  }

  assert.deepEqual(offenders, [], `Found self-retriggering useCallback/useEffect loops:\n${offenders.join('\n')}`);
});

test('desktop-design-system.css avoids hover hit-box displacement flicker on buttons and nav links', () => {
  const css = fs.readFileSync(path.join(root, 'overlays', 'desktop-design-system.css'), 'utf8');
  assert.doesNotMatch(
    css,
    /\.jy-nav-link:hover\s*\{[^}]*translate3d\(/,
    '.jy-nav-link:hover must not shift its own hit-box horizontally with translate3d',
  );
  assert.doesNotMatch(
    css,
    /:is\(button,\s*a\[role="button"\]\)[^\{]*:hover\s*\{[^}]*translate3d\(/,
    'button:hover must not shift its own hit-box vertically with translate3d',
  );
});
