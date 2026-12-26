import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDesktopHarness, WRITE_TOOLS, COMMAND_TOOLS } = require('../src/agent-harness.cjs');

test('Codex workspace edit_workspace_file generates unified diff and rolls back cleanly', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-codex-data-'));
  const wsDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-codex-ws-'));
  const fileAbs = path.join(wsDir, 'notes.txt');
  fs.writeFileSync(fileAbs, 'line 1\nold value\nline 3\n', 'utf8');

  try {
    const harness = createDesktopHarness(() => dataDir);
    harness.addWorkspaceRoot({ targetPath: wsDir, label: 'TestWS' });
    assert.ok(WRITE_TOOLS.has('edit_workspace_file'));
    assert.ok(WRITE_TOOLS.has('write_workspace_file'));
    assert.ok(COMMAND_TOOLS.has('run_workspace_command'));

    const editTool = harness.kernel.listTools().find((t) => t.name === 'edit_workspace_file');
    assert.ok(editTool, 'edit_workspace_file tool must be registered');

    const res = await harness.kernel.executeTool('edit_workspace_file', {
      filePath: 'notes.txt',
      target: 'old value',
      replacement: 'new value',
    });
    assert.equal(res.result.ok, true);
    assert.equal(res.result.addedLines, 1);
    assert.equal(res.result.removedLines, 1);
    assert.match(res.result.diffText, /-old value/);
    assert.match(res.result.diffText, /\+new value/);
    assert.ok(res.result.checkpointId);
    assert.equal(fs.readFileSync(fileAbs, 'utf8'), 'line 1\nnew value\nline 3\n');

    // Rollback checkpoint restores exact original content
    const rb = harness.rollbackCheckpoint(res.result.checkpointId);
    assert.equal(rb.ok, true);
    assert.equal(rb.restored, 'reverted_content');
    assert.equal(fs.readFileSync(fileAbs, 'utf8'), 'line 1\nold value\nline 3\n');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Codex write_workspace_file creates file, blocks traversal/secrets, and rolls back deletion', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-codex-data2-'));
  const wsDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-codex-ws2-'));

  try {
    const harness = createDesktopHarness(() => dataDir);
    harness.addWorkspaceRoot({ targetPath: wsDir, label: 'TestWS2' });

    // Block path traversal & sensitive .env
    await assert.rejects(
      () => harness.kernel.executeTool('write_workspace_file', { filePath: '../escape.txt', content: 'x' }),
      /安全沙箱拦截/,
    );
    await assert.rejects(
      () => harness.kernel.executeTool('write_workspace_file', { filePath: '.env', content: 'SECRET=1' }),
      /安全沙箱拦截/,
    );

    const created = await harness.kernel.executeTool('write_workspace_file', {
      filePath: 'sub/hello.md',
      content: '# Hello Codex\n',
    });
    assert.equal(created.result.ok, true);
    assert.equal(created.result.created, true);
    const createdAbs = path.join(wsDir, 'sub/hello.md');
    assert.equal(fs.readFileSync(createdAbs, 'utf8'), '# Hello Codex\n');

    const rb = harness.rollbackCheckpoint(created.result.checkpointId);
    assert.equal(rb.restored, 'deleted_created_file');
    assert.equal(fs.existsSync(createdAbs), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Codex run_workspace_command executes safe commands and blocks dangerous shell commands', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-codex-data3-'));
  const wsDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-codex-ws3-'));

  try {
    const harness = createDesktopHarness(() => dataDir);
    harness.addWorkspaceRoot({ targetPath: wsDir, label: 'TestWS3' });

    const out = await harness.kernel.executeTool('run_workspace_command', {
      command: 'echo codex-ok',
    });
    assert.equal(out.result.ok, true);
    assert.equal(out.result.exitCode, 0);
    assert.match(out.result.stdout, /codex-ok/);

    await assert.rejects(
      () => harness.kernel.executeTool('run_workspace_command', { command: 'sudo rm -rf /' }),
      /安全沙箱拦截/,
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
