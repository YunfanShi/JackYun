import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  RELEASE_CHANNELS,
  getActiveReleaseChannel,
  selectReleaseForChannel,
  classifyReleaseTag,
  seedChannelFromStableReadOnly,
} = require('../src/release-channel.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');
const { snapshotSqliteDatabasesBeforeUpdate } = require('../src/remote-updater.cjs');
const { createDesktopHarness } = require('../src/agent-harness.cjs');

test('1. Stable, Beta, and Dev channels have physically distinct bundle IDs, ports, LAN ports, and data dirs', () => {
  const channels = [RELEASE_CHANNELS.stable, RELEASE_CHANNELS.beta, RELEASE_CHANNELS.dev];
  assert.equal(new Set(channels.map((c) => c.bundleId)).size, 3);
  assert.equal(new Set(channels.map((c) => c.localPort)).size, 3);
  assert.equal(new Set(channels.map((c) => c.lanPort)).size, 3);
  assert.equal(new Set(channels.map((c) => c.dataDirName)).size, 3);
  assert.equal(new Set(channels.map((c) => c.appName)).size, 3);

  const betaConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.beta.conf.json'), 'utf8'));
  const devConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.dev.conf.json'), 'utf8'));
  assert.equal(betaConf.productName, RELEASE_CHANNELS.beta.appName);
  assert.equal(betaConf.identifier, RELEASE_CHANNELS.beta.bundleId);
  assert.equal(devConf.productName, RELEASE_CHANNELS.dev.appName);
  assert.equal(devConf.identifier, RELEASE_CHANNELS.dev.bundleId);
});

test('2. Physical SQLite data isolation: writing a CUE in Dev is invisible to Stable and Beta', () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-3track-iso-'));
  try {
    const stableDir = path.join(baseTmp, RELEASE_CHANNELS.stable.dataDirName);
    const betaDir = path.join(baseTmp, RELEASE_CHANNELS.beta.dataDirName);
    const devDir = path.join(baseTmp, RELEASE_CHANNELS.dev.dataDirName);
    fs.mkdirSync(stableDir, { recursive: true });
    fs.mkdirSync(betaDir, { recursive: true });
    fs.mkdirSync(devDir, { recursive: true });

    const devDb = openLearningDb(devDir);
    devDb.createCue({ subjectName: 'Physics', unit: 'DevOnly', prompt: 'Dev test cue', answer: '42' });
    const stableDb = openLearningDb(stableDir);
    const betaDb = openLearningDb(betaDir);

    assert.equal(devDb.queryCues({ subject: 'Physics' }).items.length, 1);
    assert.equal(stableDb.queryCues({ subject: 'Physics' }).items.length, 0);
    assert.equal(betaDb.queryCues({ subject: 'Physics' }).items.length, 0);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('3. Stable strictly rejects Beta and Dev updates; Beta accepts Beta+Stable; Dev accepts all', () => {
  const releases = [
    { tag_name: 'v0.6.0-dev.3', prerelease: true, draft: false },
    { tag_name: 'v0.6.0-beta.1', prerelease: true, draft: false },
    { tag_name: 'v0.5.12', prerelease: false, draft: false },
  ];
  assert.equal(classifyReleaseTag('v0.6.0-dev.3', true), 'dev');
  assert.equal(classifyReleaseTag('v0.6.0-beta.1', true), 'beta');
  assert.equal(classifyReleaseTag('v0.5.12', false), 'stable');

  assert.equal(selectReleaseForChannel(releases, 'stable')?.tag_name, 'v0.5.12');
  assert.equal(selectReleaseForChannel(releases, 'beta')?.tag_name, 'v0.6.0-beta.1');
  assert.equal(selectReleaseForChannel(releases, 'dev')?.tag_name, 'v0.6.0-dev.3');

  assert.equal(getActiveReleaseChannel({ JACKYUN_DESKTOP_DATA_DIR: '/tmp/top.jackyun.desktop.dev' }).id, 'dev');
  assert.equal(getActiveReleaseChannel({ JACKYUN_DESKTOP_DATA_DIR: '/tmp/top.jackyun.desktop.beta' }).id, 'beta');
});

test('4. Pre-update SQLite snapshot preserves databases for atomic rollback on failed upgrade', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-upd-snap-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'learning.sqlite'), 'stable-db-bytes');
    fs.writeFileSync(path.join(tmpDir, 'focus.sqlite'), 'focus-db-bytes');
    const snap = snapshotSqliteDatabasesBeforeUpdate(tmpDir, 'upd12345');
    assert.equal(snap.count, 2);
    assert.ok(fs.existsSync(path.join(snap.snapDir, 'learning.sqlite')));
    assert.equal(fs.readFileSync(path.join(snap.snapDir, 'learning.sqlite'), 'utf8'), 'stable-db-bytes');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('5. GitHub Actions release-desktop.yml supports 3-track builds and prerelease flags', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/release-desktop.yml'), 'utf8');
  assert.match(yml, /tauri\.dev\.conf\.json/);
  assert.match(yml, /tauri\.beta\.conf\.json/);
  assert.match(yml, /JackYun Dev\.app/);
  assert.match(yml, /JackYun Beta\.app/);
  assert.match(yml, /--prerelease/);
});

test('6. Agent submit_cue_assessment enforces strict 3-color mutual exclusion & forbids A when hinted', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-cue-strict-'));
  try {
    const db = openLearningDb(tmpDir);
    const created = db.createCue({ subjectName: 'CS', unit: 'DB', prompt: 'What is 3NF?', answer: 'No transitive dependency' });
    const harness = createDesktopHarness(tmpDir);

    // Overlapping green & yellow point -> rejected
    await assert.rejects(
      () =>
        harness.kernel.executeTool('submit_cue_assessment', {
          cueId: created.id,
          grade: 'B',
          independentPoints: [1],
          hintedPoints: [1],
          missedPoints: [],
        }),
      /严格互斥/,
    );

    // Hinted point cannot be graded A (first-attempt independent mastery)
    await assert.rejects(
      () =>
        harness.kernel.executeTool('submit_cue_assessment', {
          cueId: created.id,
          grade: 'A',
          independentPoints: [1],
          hintedPoints: [2],
          missedPoints: [],
        }),
      /不能评为首次独立掌握 A 档/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('7. Agent checkpoint resume skips already-executed write tools (idempotent recovery)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-resume-idemp-'));
  try {
    const db = openLearningDb(tmpDir);
    const created = db.createCue({ subjectName: 'Math', unit: 'P1', prompt: 'd/dx sin x', answer: 'cos x' });
    const harness = createDesktopHarness(tmpDir);
    const writeArgs = { cueId: created.id, grade: 'B', independentPoints: [1], hintedPoints: [2], missedPoints: [] };

    let callNum = 0;
    const mockChat = async () => {
      callNum += 1;
      if (callNum === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'tc-1', name: 'submit_cue_assessment', args: writeArgs }],
        };
      }
      return { content: 'Done resuming.', toolCalls: [] };
    };

    // Simulate checkpoint where tc-1 ALREADY executed before crash
    const crypto = require('node:crypto');
    const wKey = `submit_cue_assessment:${crypto.createHash('sha256').update(JSON.stringify(writeArgs)).digest('hex').slice(0, 16)}`;
    harness.saveSessionCheckpoint('sess-idemp', {
      status: 'interrupted',
      step: 1,
      resolvedModelSpec: 'local::1234::openai::test',
      target: { port: 1234, protocol: 'openai', modelId: 'test' },
      workingMessages: [{ role: 'user', content: 'grade cue' }],
      mode: 'full-auto',
      permissionMode: 'turbo',
      executedWriteKeys: [wKey],
      toolTrace: [],
    });

    const resumed = await harness.resumeSession({ sessionId: 'sess-idemp', chatFn: mockChat });
    assert.equal(resumed.toolTrace[0].output.result.skippedDuplicate, true);
    assert.equal(resumed.toolTrace[0].output.result.alreadyExecuted, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. Dev/Beta automatically seeds a safe read-only snapshot from Stable without ever mutating Stable', () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-stable-seed-'));
  try {
    const stableDir = path.join(baseTmp, RELEASE_CHANNELS.stable.dataDirName);
    const devDir = path.join(baseTmp, RELEASE_CHANNELS.dev.dataDirName);
    fs.mkdirSync(path.join(stableDir, 'notes'), { recursive: true });

    const stableDb = openLearningDb(stableDir);
    stableDb.createCue({ subjectName: 'Physics', unit: 'Waves', prompt: 'Stable real CUE', answer: 'v = f lambda' });
    fs.writeFileSync(path.join(stableDir, 'notes', 'waves.md'), '# Waves\nReal stable note', 'utf8');

    // First launch seed into empty Dev dir
    const seeded = seedChannelFromStableReadOnly({ channelId: 'dev', targetDataDir: devDir, stableDataDir: stableDir });
    assert.equal(seeded.seeded, true);
    assert.ok(seeded.filesCopied.includes('learning.sqlite'));
    assert.equal(seeded.notesCopied, 1);

    // Dev now sees Stable's CUE and note
    const devDb = openLearningDb(devDir);
    assert.equal(devDb.queryCues({ subject: 'Physics' }).items.length, 1);
    assert.equal(fs.readFileSync(path.join(devDir, 'notes', 'waves.md'), 'utf8'), '# Waves\nReal stable note');

    // Mutating Dev NEVER touches Stable
    devDb.createCue({ subjectName: 'Physics', unit: 'DevExp', prompt: 'Dev experimental CUE', answer: 'test' });
    assert.equal(devDb.queryCues({ subject: 'Physics' }).items.length, 2);
    assert.equal(stableDb.queryCues({ subject: 'Physics' }).items.length, 1);

    // Second launch without force preserves Dev's own experimental data
    const second = seedChannelFromStableReadOnly({ channelId: 'dev', targetDataDir: devDir, stableDataDir: stableDir, force: false });
    assert.equal(second.seeded, false);
    assert.equal(second.reason, 'already_initialized');
    assert.equal(devDb.queryCues({ subject: 'Physics' }).items.length, 2);
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});
