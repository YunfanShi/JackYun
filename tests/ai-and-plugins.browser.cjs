const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');

const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const { openAiChatDb } = require(join(root, 'src/ai-chat-db.cjs'));

const secret = randomBytes(32).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'jackyun-ai-plugins-ui-'));
// Test-only fixture: bypass the onboarding overlay in this isolated data directory.
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const screenshotDir = process.env.JACKYUN_UI_SCREENSHOT_DIR || '';
if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });

// Seed rich conversation in isolated SQLite so we can verify KaTeX, code preview, and approval cards deterministically
const chatDb = openAiChatDb(dir);
const nowIso = new Date().toISOString();
chatDb.upsertConversation({
  id: 'conv-ui-verify',
  title: '简谐振动推导与 SVG 可视化',
  modelKey: 'local::1234::openai::mock',
  updatedAt: nowIso,
});
chatDb.upsertMessage(
  'conv-ui-verify',
  {
    id: 'msg-u1',
    role: 'user',
    content: '推导弹簧振子周期公式并用 SVG 画一个示意图标。',
  },
  0,
);
chatDb.upsertMessage(
  'conv-ui-verify',
  {
    id: 'msg-a1',
    role: 'assistant',
    status: 'complete',
    modelName: 'Harness Verify',
    reasoning: '先验证角频率 ω = √(k/m)，再整理公式表格与 SVG 图示。',
    toolTrace: [
      {
        step: 1,
        call: { name: 'run_python_calc', args: { code: 'import math\nprint(round(2 * math.pi, 4))' } },
        output: { tool: 'run_python_calc', durationMs: 22, result: { ok: true, stdout: '6.2832' } },
      },
      {
        step: 2,
        call: { name: 'create_study_task', args: { title: '完成物理 9702 SHM 专题复习', durationMinutes: 35 } },
        output: {
          tool: 'create_study_task',
          approvalId: 'appr-demo-preview',
          pendingApproval: true,
          summary: '写入学习任务「完成物理 9702 SHM 专题复习」（35 分钟）',
        },
      },
    ],
    content: [
      '简谐振动周期公式为 \\(T = 2\\pi \\sqrt{\\frac{m}{k}}\\)，系统总机械能满足：',
      '',
      '\\[ E_{\\text{total}} = \\frac{1}{2} k A^2 \\]',
      '',
      '| 物理量 | 公式 | 国际单位 |',
      '| --- | --- | --- |',
      '| 周期 | `T = 2π/ω` | s |',
      '| 弹性势能 | `1/2 k x^2` | J |',
      '',
      '```svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="80" viewBox="0 0 220 80"><circle cx="110" cy="40" r="26" fill="#4285F4"/><text x="110" y="45" fill="#fff" font-size="12" text-anchor="middle">SHM</text></svg>',
      '```',
    ].join('\n'),
  },
  1,
);
chatDb.close?.();

const port = 45839;
const server = spawn(
  join(root, 'src-tauri/resources/runtime/node'),
  ['--require', join(root, 'src-tauri/resources/portal/desktop-guard.cjs'), join(root, 'src-tauri/resources/portal/server.js')],
  {
    cwd: join(root, 'src-tauri/resources/portal'),
    env: {
      ...process.env,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'production',
      JACKYUN_DESKTOP_SECRET: secret,
      JACKYUN_DESKTOP_DATA_DIR: dir,
      JACKYUN_DISABLE_KEYCHAIN: '1',
      NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

(async () => {
  let browser;
  try {
    await new Promise((resolveReady, rejectReady) => {
      let out = '';
      const timer = setTimeout(() => rejectReady(new Error('server startup timeout')), 15000);
      server.stdout.on('data', (chunk) => {
        out += String(chunk);
        if (out.includes('JACKYUN_DESKTOP_READY')) {
          clearTimeout(timer);
          resolveReady();
        }
      });
      server.on('exit', (code) => rejectReady(new Error(`server exited early (${code})`)));
    });

    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      args: ['--no-sandbox'],
    });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // 1. Navigate to /ai and verify Markdown, KaTeX, SVG Live Preview, Approval Card, Slash Skills & Branching
    await page.goto(`http://127.0.0.1:${port}/__desktop_bootstrap?token=${secret}&next=/ai`, {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('.desktop-markdown').getByText('简谐振动周期公式为').waitFor({ timeout: 20000 });

    const katexCount = await page.locator('.katex').count();
    assert.ok(katexCount >= 2, `Expected >=2 rendered .katex elements, got ${katexCount}`);

    const tableCount = await page.locator('.desktop-markdown table').count();
    assert.equal(tableCount, 1, 'Expected GFM table to render');

    // Toggle SVG code block Live Preview iframe
    const previewBtn = page.getByRole('button', { name: '实时预览' }).first();
    await previewBtn.click();
    const iframe = page.locator('iframe[title="Code Live Preview"]');
    await iframe.waitFor({ timeout: 5000 });
    assert.match(await iframe.getAttribute('sandbox') || '', /allow-scripts/);

    // Verify Confirm & Continue button is shown on pending approval card
    await page.getByRole('button', { name: '确认并继续生成' }).waitFor({ timeout: 5000 });

    // Open Slash palette & verify Skills loaded from /__desktop/v1/skills
    const composer = page.locator('textarea').first();
    await composer.fill('/');
    await page.getByText('/physics').waitFor({ timeout: 8000 });

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'ai-desktop.png'), fullPage: false });
    }

    // Press Escape to close slash menu cleanly
    await composer.press('Escape');
    assert.equal(await composer.inputValue(), '');

    // Narrow viewport check (880x760)
    await page.setViewportSize({ width: 880, height: 760 });
    await page.waitForTimeout(250);
    const overflowAi = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflowAi <= 2, `Narrow /ai viewport horizontal overflow too large: ${overflowAi}`);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'ai-narrow.png'), fullPage: false });
    }

    // 2. Navigate to /plugins at desktop size and verify MCP & Agent Harness tab + Skills tab
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`http://127.0.0.1:${port}/plugins`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /MCP 与 Agent/ }).click({ timeout: 15000 });
    await page.getByText(/Cordis 微内核已挂载 Agent 工具/).waitFor({ timeout: 15000 });
    await page.getByText('run_python_calc').waitFor({ timeout: 10000 });

    // Run live read-only python calc tool test
    const pythonCard = page.locator('div').filter({ hasText: 'run_python_calc' }).filter({ hasText: '测试调用' }).last();
    await pythonCard.getByRole('button', { name: '测试调用' }).click();
    await page.getByRole('button', { name: '运行只读测试' }).click();
    await page.getByText(/78\.5398/).waitFor({ timeout: 10000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'plugins-harness.png'), fullPage: false });
    }

    // Switch to Prompt Skills tab & create a new skill
    await page.getByRole('button', { name: /Prompt 技能/ }).click();
    await page.getByText('/physics').waitFor({ timeout: 8000 });
    await page.getByPlaceholder('技能名称（如 物理 9702 考官）').fill('UI Verification Skill');
    await page.getByPlaceholder('斜杠指令（如 /phy）').fill('/uicheck');
    await page.getByPlaceholder('输入 System Prompt / 学科指南正文…').fill('Verify Markdown skill persistence.');
    await page.getByRole('button', { name: '保存技能' }).click();
    await page.getByText('/uicheck').waitFor({ timeout: 8000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'plugins-skills.png'), fullPage: false });
    }

    // Switch to Extensions & Store tab
    await page.getByRole('button', { name: /插件 \(\d+\)/ }).click();
    await page.getByRole('button', { name: /已安装/ }).first().waitFor({ timeout: 8000 });

    // Switch to Creator Mode tab & click Python Sidecar + Agent Tool template
    await page.getByRole('button', { name: /HTML \/ Sidecar 创作|插件工坊|Creator/ }).first().click();
    await page.getByRole('button', { name: 'Python Sidecar + Agent 工具' }).click();
    await page.getByText(/向 AI Agent 暴露的 Tool 清单/).waitFor({ timeout: 8000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'plugins-creator.png'), fullPage: false });
    }

    assert.deepEqual(pageErrors, [], `Unexpected pageerrors: ${pageErrors.join('; ')}`);
    // Filter out expected benign offline errors if any
    const realConsoleErrors = consoleErrors.filter((msg) => !msg.includes('offline.invalid') && !msg.includes('Failed to load resource'));
    assert.deepEqual(realConsoleErrors, [], `Unexpected console errors: ${realConsoleErrors.join('; ')}`);

    console.log('AI & Plugins Chromium UI verification passed cleanly.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
