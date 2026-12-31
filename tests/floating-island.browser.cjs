const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('../website/jackyun-portal/node_modules/playwright');

const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-island-ui-'));
const portal = join(__dirname, '../src-tauri/resources/portal');
const secret = randomBytes(32).toString('hex');
const base = 'http://127.0.0.1:45841';
const server = spawn(join(portal, '../runtime/node'), ['--require', './desktop-guard.cjs', './server.js'], {
  cwd: portal,
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '45841', NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function main() {
  let browser;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Desktop server timeout')), 15_000);
      server.on('exit', () => { clearTimeout(timeout); reject(new Error('Desktop server exited')); });
      let output = '';
      server.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timeout); resolve(); }
      });
    });
    browser = await chromium.launch({ executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 480, height: 320 } });
    let classesActive = false;
    const lesson = { id: 'class-1', subject: '物理', startTime: '10:00', endTime: '11:00', room: 'Lab', color: '#6366f1' };
    await context.route('**/__desktop/v1/timetable', route => route.fulfill({
      json: { result: { live: { current: classesActive ? { ...lesson, remainingSec: 1200, progress: 0.65 } : null, next: null, todayEntries: classesActive ? [lesson] : [], completedCount: 0, todayTotal: classesActive ? 1 : 0 } } },
    }));
    let manualFocus = false;
    await context.route('**/__desktop/v1/focus', route => route.fulfill({
      json: { result: { status: { active: manualFocus, source: manualFocus ? 'manual' : 'idle', label: '复习物理', remainingSec: 900 } } },
    }));
    await context.route('**/__desktop/v1/lan', route => route.fulfill({
      json: { result: { running: false, peerCount: 0, music: null } },
    }));

    await context.route('**/__desktop/v1/lyrics', route => route.fulfill({ json: { result: { active: false } } }));
    const writer = await context.newPage();
    await writer.route('**/activity-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }));
    await writer.goto(base + '/activity-fixture');

    const island = await context.newPage();
    island.setDefaultTimeout(10_000);
    const commands = [];
    await island.route('**/__desktop/v1/windows', route => {
      commands.push(route.request().postDataJSON());
      return route.fulfill({ json: { result: {} } });
    });
    await island.goto(`${base}/__desktop_bootstrap?token=${secret}&next=%2Ffloat%2Ftimetable`);
    const timetableBtn = island.getByRole('button', { name: '展开课表', exact: true });
    await timetableBtn.waitFor();
    await island.waitForLoadState('networkidle');
    assert.ok(commands.some(command => command.action === 'resize' && command.width >= 360 && command.height >= 44));

    async function publish(key, value) {
      await writer.evaluate(({ key, value }) => {
        const channel = new BroadcastChannel('jackyun-indexeddb-storage');
        channel.postMessage({ owner: 'guest', key, value: value === null ? null : JSON.stringify(value) });
        channel.close();
      }, { key, value });
    }

    const taskKey = 'jackyun-tasks-active-focus-v1';
    classesActive = true;
    await timetableBtn.getByText('物理').waitFor();

    // Paused task timer should not hijack the island, and manual focus stays suppressed while stopwatch exists
    const paused = { taskTitle: '复习物理', startedAtMs: Date.now(), accumulatedSec: 45, paused: true, targetMinutes: 25 };
    await publish(taskKey, paused);
    manualFocus = true;
    for (let i = 0; i < 2; i++) await island.waitForResponse(response => response.url().endsWith('/v1/focus'));
    assert.equal(await island.getByText(/任务计时|专注|00:45/).count(), 0);

    // Running task timer triggers Apple Dynamic Island Dual Split-View:
    // Main Activity Pill (大视窗) + Detached Minimal Timetable Bubble (小视窗)
    await publish(taskKey, { ...paused, startedAtMs: Date.now() - 9000, paused: false });
    const liveTask = island.getByRole('button', { name: '任务计时 · 复习物理', exact: true });
    await liveTask.waitFor();
    await timetableBtn.getByText('物理').waitFor();
    await island.waitForTimeout(250);
    assert.ok(commands.some(command => command.action === 'resize' && command.width >= 440 && command.height >= 44));

    await liveTask.click();
    await island.getByRole('button', { name: '前往工作台', exact: true }).click();
    await island.waitForLoadState('networkidle');
    assert.ok(commands.some(command => command.action === 'focus-main' && command.path === '/study/tasks'));

    // Pausing timer collapses split-view cleanly back to Timetable Pill
    await publish(taskKey, paused);
    await liveTask.waitFor({ state: 'detached' });
    await timetableBtn.getByText('物理').waitFor();
    assert.equal(await island.getByText(/专注|00:45/).count(), 0);

    // On-demand Whisper live activity also summons Split-View and disappears cleanly
    const whisperKey = 'jackyun-desktop-activity-v1:whisper:test-1';
    await publish(whisperKey, { label: '语音转写中', pct: 48, expiresAt: Date.now() + 60_000 });
    const whisperBtn = island.getByRole('button', { name: 'Whisper · 语音转写中', exact: true });
    await whisperBtn.waitFor().catch(async error => { console.error('Island state:', (await island.locator('body').innerText()).slice(0, 1200)); throw error; });
    await timetableBtn.getByText('物理').waitFor();
    await publish(whisperKey, null);
    await whisperBtn.waitFor({ state: 'detached' });

    // On-demand AI live activity summons Split-View with AI indicator and disappears cleanly
    const aiKey = 'jackyun-desktop-activity-v1:ai:test-1';
    await publish(aiKey, { label: '正在深度思考…', subtitle: 'DeepSeek', pct: 64, path: '/ai', accent: '#60a5fa', expiresAt: Date.now() + 60_000 });
    const aiBtn = island.getByRole('button', { name: 'AI 助手 · 正在深度思考…', exact: true });
    await aiBtn.waitFor();
    await timetableBtn.getByText('物理').waitFor();
    await publish(aiKey, null);
    await aiBtn.waitFor({ state: 'detached' });

    // Expanding timetable shows today's full schedule with zero clutter buttons
    await timetableBtn.click();
    await island.getByText('物理 · Lab', { exact: true }).waitFor();
    await island.waitForTimeout(300);
    assert.ok(commands.some(command => command.action === 'resize' && command.width === 492 && command.height === 400));
    assert.equal(await island.getByRole('button', { name: '快捷工具' }).count(), 0);

    console.log('Dynamic Island E2E passed: idle timetable pill, dual split-view (timer + mini timetable), Whisper/AI on-demand takeover, and expanded schedule.');
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
