import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isBackupableLegacyKey,
  isPortableLocalRecoveryKey,
  legacyBackupPage,
} from '../website/jackyun-portal/src/lib/backup/pages.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('unified backup includes portable local study drafts and excludes sensitive keys', () => {
  const mustInclude = [
    ['jackyun_cue_answer_draft_v1:["cue_1","step_a"]', 'study'],
    ['jackyun_stepwise_recitations_v1', 'study'],
    ['jackyun_novel_position_v2:book-01', 'reader'],
    ['jackyun:seiue-course-review:v1:caie-phys', 'study'],
    ['jackyun_schedule_control_v1', 'schedule'],
    ['jackyun_fixed_blocks', 'schedule'],
    ['jackyun_ielts_writing_draft_v1', 'ielts'],
    ['poemSettings', 'poetry'],
    ['jackyun_igcountdown', 'countdown'],
    ['w3_playlists', 'music'],
    ['qw_history', 'quiz'],
    ['jackyun_interface_customization', 'settings'],
  ];

  for (const [key, expectedPage] of mustInclude) {
    assert.equal(isBackupableLegacyKey(key), true, `Expected backup to include ${key}`);
    assert.equal(legacyBackupPage(key), expectedPage, `Expected ${key} -> ${expectedPage}`);
  }

  assert.equal(isPortableLocalRecoveryKey('jackyun_cue_answer_draft_v1:["c1","s1"]'), true);
  assert.equal(isPortableLocalRecoveryKey('jackyun_stepwise_recitations_v1'), true);
  assert.equal(isPortableLocalRecoveryKey('jackyun_cue_answer_draft_v1:invalid'), false);

  const mustExclude = [
    'jackyun-ai-config',
    'llm_key',
    'ds_key',
    'jack_sk_ds',
    'enforcer_pin',
    'sync_deviceId',
    'bili_sync_broadcast',
    'jackyun_guest_mode',
  ];
  for (const key of mustExclude) {
    assert.equal(isBackupableLegacyKey(key), false, `Expected backup to exclude sensitive/device key ${key}`);
  }
});

test('desktop motion system provides dialog/tab/status motion and honors reduced-motion flags', () => {
  const css = fs.readFileSync(path.join(ROOT, 'overlays/desktop-design-system.css'), 'utf8');
  assert.match(css, /@keyframes jyDialogEnter/);
  assert.match(css, /\[role="dialog"\]:not\(\.jy-ai-exit\)/);
  assert.match(css, /\[data-portal-main\] \[role="tab"\]/);
  assert.match(css, /html\[data-reduced-motion="true"\]/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('desktop panels avoid web-centric portal labels and login-required sync copy', () => {
  const pkgPanel = fs.readFileSync(path.join(ROOT, 'overlays/desktop-packages-panel.tsx'), 'utf8');
  assert.doesNotMatch(pkgPanel, /网页主包|重启网页服务|内置网页构建/);

  const syncPanel = fs.readFileSync(
    path.join(ROOT, 'website/jackyun-portal/src/components/settings/sync-center-panel.tsx'),
    'utf8',
  );
  assert.match(syncPanel, /NEXT_PUBLIC_JACKYUN_DESKTOP === '1'/);
  assert.match(syncPanel, /桌面本地优先模式/);

  const transfer = fs.readFileSync(path.join(ROOT, 'overlays/desktop-data-transfer.tsx'), 'utf8');
  assert.match(transfer, /pendingFile/);
  assert.match(transfer, /promptText|prompt/);

  const workspacePanel = fs.readFileSync(path.join(ROOT, 'overlays/desktop-workspace-panel.tsx'), 'utf8');
  assert.match(workspacePanel, /importRepositoryRecordIfMissing/);
});
