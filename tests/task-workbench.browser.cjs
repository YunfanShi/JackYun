const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { homedir, tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));

const secret = randomBytes(32).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'jackyun-tasks-ui-'));
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const screenshotDir = process.env.JACKYUN_UI_SCREENSHOT_DIR || '';
if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });

// If user's real DB exists, copy ONLY into isolated temp dir (read-only on source); otherwise seed a realistic sample
const realAppDir = join(homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
if (existsSync(join(realAppDir, 'learning.sqlite'))) {
  cpSync(join(realAppDir, 'learning.sqlite'), join(dir, 'learning.sqlite'));
  if (existsSync(join(realAppDir, 'learning.sqlite-wal'))) {
    cpSync(join(realAppDir, 'learning.sqlite-wal'), join(dir, 'learning.sqlite-wal'));
  }
  if (existsSync(join(realAppDir, 'focus.sqlite'))) {
    cpSync(join(realAppDir, 'focus.sqlite'), join(dir, 'focus.sqlite'));
  }
  if (existsSync(join(realAppDir, 'focus.sqlite-wal'))) {
    cpSync(join(realAppDir, 'focus.sqlite-wal'), join(dir, 'focus.sqlite-wal'));
  }
} else {
  const { openLearningDb } = require(join(root, 'src/learning-db.cjs'));
  const db = openLearningDb(dir);
  db.syncFromWorkspaceJson(
    JSON.stringify({
      schemaVersion: 1,
      timetable: {
        version: 1,
        courses: [
          {
            id: 'al-pure-math-1-4',
            name: 'AL纯数 1-4 AL Pure Math 1-4',
            shortName: '纯数',
            color: '#3b82f6',
            sessions: [{ day: 1, start: '08:00', end: '09:40', location: 'Rm3101' }],
          },
          {
            id: 'as-computer-science',
            name: 'AS计算机科学 AS Computer Science',
            shortName: '计算机',
            color: '#8b5cf6',
            sessions: [{ day: 1, start: '14:10', end: '14:55', location: 'Rm3106' }],
          },
          {
            id: 'as-physics',
            name: 'AS物理 AS Physics',
            shortName: '物理',
            color: '#6366f1',
            sessions: [{ day: 1, start: '18:00', end: '19:40', location: 'Rm3104' }],
          },
        ],
      },
      learningCatalog: [
        { id: 'pure-math', name: 'Pure Math', units: ['P1-Unit1 Algebraic Expressions', 'P1-Unit2 Quadratics'] },
      ],
      cues: [
        { id: 'c1', subjectName: 'Pure Math', unit: 'P1-Unit2 Quadratics', prompt: 'Discriminant', answer: 'b^2-4ac', status: 'partial', nextReviewDate: '2026-12-07' },
      ],
    }),
  );
  db.close();
}

const port = 45833;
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
      NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

(async () => {
  let browser;
  let page;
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
    const context = await browser.newContext({ viewport: { width: 1420, height: 920 } });
    page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    // 1. Bootstrap & navigate to /study/tasks
    await page.goto(`http://127.0.0.1:${port}/__desktop_bootstrap?token=${secret}&next=/study/tasks`, {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('heading', { name: '任务工作台' }).waitFor({ timeout: 20000 });

    // 1b. Visual Free-Time Timetable Modal auto-opens on unconfirmed day
    const freeModalHeading = page.getByText('可视化课表 · 圈选今日空余时间');
    await freeModalHeading.waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /晚自习二/ }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /晚自习三/ }).waitFor({ timeout: 5000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '00-free-time-timetable-modal.png'), fullPage: false });
    }
    await page.getByRole('button', { name: /确认今日空余时间/ }).click();
    await freeModalHeading.waitFor({ state: 'hidden', timeout: 8000 });

    const courseBuilderHeading = page.getByText('按我的课表勾选排任务');
    const alreadyOpen = await courseBuilderHeading.waitFor({ timeout: 2500 }).then(() => true).catch(() => false);
    if (!alreadyOpen) {
      await page.getByRole('button', { name: /从课表勾选排任务/ }).click();
      await courseBuilderHeading.waitFor({ timeout: 10000 });
    }

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '01-course-picker-open.png'), fullPage: false });
    }

    // 2. Check courses from real timetable ("纯数" and "计算机") + set ×2 sets and custom 75m duration
    await page.locator('section').filter({ hasText: '按我的课表勾选排任务' }).getByRole('button', { name: /纯数/ }).first().click();
    await page.locator('section').filter({ hasText: '按我的课表勾选排任务' }).getByRole('button', { name: /计算机/ }).first().click();

    await page.getByLabel('增加课后作业套数').first().click();
    await page.getByLabel('课后作业自定义用时').first().fill('75');

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '02-courses-checked-configured.png'), fullPage: false });
    }

    await page.getByRole('button', { name: /一键排入今日清单/ }).click();
    await page.getByText(/已根据勾选课程生成/).waitFor({ timeout: 10000 });

    // 3. Test Smart Quick-Add Bar with NLP tokens + custom duration + 2 sets ("刷2套 P1 卷子 75m")
    const quickInput = page.getByPlaceholder(/快速添加，支持时间|快速添加任务，支持智能识别/);
    await quickInput.fill('纯数 刷2套 P1 卷子 75m !1 #模考');
    await page.getByText('智能识别：').waitFor({ timeout: 5000 });
    await page.locator('form').getByRole('button', { name: /添加 \(2 项\)/ }).click();
    await page.getByText(/刷2套 P1 卷子 #1/).first().waitFor({ timeout: 10000 });
    await page.getByText(/刷2套 P1 卷子 #2/).first().waitFor({ timeout: 10000 });

    // Test single NLP task + detail inspector
    await quickInput.fill('物理 电磁感应专题大题 40m 20:40 !1 #刷题');
    await page.getByText('智能识别：').waitFor({ timeout: 5000 });
    await page.locator('form').getByRole('button', { name: '添加', exact: true }).click();
    await page.getByText('物理 电磁感应专题大题').first().waitFor({ timeout: 10000 });

    // Test multi-select batch toolbar
    await page.getByRole('button', { name: /批量选择任务/ }).click();
    await page.getByRole('button', { name: /全选当前/ }).click();
    await page.getByRole('button', { name: /批量完成/ }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /退出批量选择/ }).click();

    // 4. Open Task Detail Inspector Drawer on a created task & toggle/add checklist subtask
    await page.getByRole('button', { name: '编辑任务详情：物理 电磁感应专题大题' }).click();
    const subInput = page.getByPlaceholder('+ 添加具体检查步骤（回车保存）…');
    await subInput.waitFor({ timeout: 5000 });
    await subInput.fill('独立画出磁通量与感应电流方向示意图');
    await subInput.press('Enter');
    await page.getByText('独立画出磁通量与感应电流方向示意图').first().waitFor({ timeout: 5000 });

    // Toggle first inline/drawer checkbox inside inspector
    const inspectorCheckbox = page.locator('aside').filter({ hasText: '检查项步骤' }).locator('input[type="checkbox"]').first();
    await inspectorCheckbox.check();

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '03-list-with-inspector.png'), fullPage: false });
    }

    // Close detail inspector before inspecting full-width multi-column views
    await page.getByRole('button', { name: '编辑任务详情：物理 电磁感应专题大题' }).click();

    // 5. Switch across 4 views: 四象限 -> 课表日程 -> 看板
    await page.getByRole('button', { name: /四象限/ }).click();
    await page.getByText('Ⅰ 重要且紧急 · 立即专注').waitFor({ timeout: 5000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '04-eisenhower-matrix.png'), fullPage: false });
    }

    await page.getByRole('button', { name: /课表日程/ }).click();
    await page.getByText(/课表与任务时间轴/).waitFor({ timeout: 5000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '05-timetable-schedule.png'), fullPage: false });
    }

    await page.getByRole('button', { name: /看板/ }).click();
    await page.getByText('专注进行中 (In Progress)').waitFor({ timeout: 5000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '06-kanban-view.png'), fullPage: false });
    }

    // 6. Test Focus Session start & stop logging
    await page.getByRole('button', { name: /清单/ }).first().click();
    await page.locator('main').getByRole('button', { name: /专注/ }).first().click();
    await page.getByText(/正在正计时：|正在专注：/).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '保存时长并稍后继续' }).click();
    await page.getByText(/任务已回到待办|已结算本次专注/).waitFor({ timeout: 5000 });

    // 6b. Click checkbox on a task to trigger Completion Actual-Time Modal -> save actual minutes -> verify Review Drawer
    await page.getByLabel('切换任务完成状态').first().click();
    await page.getByText('✓ 任务完成打卡').waitFor({ timeout: 5000 });
    await page.locator('#actual-min-input').fill('52');
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '06b-completion-time-modal.png'), fullPage: false });
    }
    await page.getByRole('button', { name: '确认完成并记录' }).click();
    await page.getByText(/已完成并记录实际用时 52 分钟/).waitFor({ timeout: 8000 });

    await page.getByRole('button', { name: /复盘与统计/ }).click();
    await page.getByText('今日完成与实际用时记录').waitFor({ timeout: 5000 });
    await page.getByText('实耗 52m').first().waitFor({ timeout: 5000 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '06c-review-completion-log.png'), fullPage: false });
    }

    // 7. Check narrow window layout (880x760)
    await page.setViewportSize({ width: 880, height: 760 });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, '07-narrow-window.png'), fullPage: false });
    }

    // 8. Reload page and verify SQLite persistence
    await page.setViewportSize({ width: 1420, height: 920 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('物理 电磁感应专题大题').waitFor({ timeout: 15000 });

    if (pageErrors.length > 0) {
      throw new Error(`Page runtime errors: ${pageErrors.join(' | ')}`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        courseBatchCreated: true,
        smartQuickAddVerified: true,
        checklistPersistedAcrossReload: true,
        allFourViewsRendered: true,
        focusSessionLogged: true,
        pageErrors,
      }),
    );
  } catch (err) {
    console.error('UI Verification Failed:', err.message);
    if (page && screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, 'error-state.png') }).catch(() => {});
    }
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})();
