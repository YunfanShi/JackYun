import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  deepseekWebSearch,
  deepseekWebFetch,
  clearDeepSeekToolCache,
  buildSearchQuery,
} = require('../src/deepseek-tools.cjs');
const { deepSeekOptions } = require('../src/desktop-ai-local.cjs');
const { compactWorkingMessages, createDesktopHarness, WRITE_TOOLS } = require('../src/agent-harness.cjs');
const { validateToolArgs } = require('../src/cordis-kernel.cjs');

test('buildSearchQuery appends site, after, and lang operators cleanly without duplicates', () => {
  assert.equal(
    buildSearchQuery('A-Level Physics 9702', { site: 'https://papers.xtremepape.rs/foo', after: '2025-01-01', lang: 'en' }),
    'A-Level Physics 9702 site:papers.xtremepape.rs after:2025-01-01 lang:en',
  );
  assert.equal(
    buildSearchQuery('site:github.com deepseek-harness', { site: 'github.com' }),
    'site:github.com deepseek-harness',
  );
});

test('deepseekWebSearch normalizes results, builds sources, caches hits, and retries on 429', async () => {
  clearDeepSeekToolCache();
  let calls = 0;
  const mockFetch = async (url, body) => {
    calls += 1;
    assert.equal(url, 'https://api.deepseek.com/v1/tools/search');
    assert.equal(body.need_content, true);
    if (calls === 1) {
      return { ok: false, status: 429, headers: { 'retry-after': '0' }, json: { error: { message: 'rate limited' } }, text: '' };
    }
    return {
      ok: true,
      status: 200,
      headers: {},
      json: {
        results: [
          {
            title: 'DeepSeek Fetch API Guide',
            url: 'https://api-docs.deepseek.com/zh-cn/guides/fetch/',
            snippet: 'Fetch any webpage as clean Markdown.',
            content: '# Fetch API\nConverts URL to Markdown.',
          },
        ],
      },
      text: '',
    };
  };

  const first = await deepseekWebSearch({
    query: 'DeepSeek fetch api',
    count: 5,
    apiKey: 'sk-test-key',
    fetchImpl: mockFetch,
  });
  assert.equal(calls, 2);
  assert.equal(first.ok, true);
  assert.equal(first.provider, 'deepseek-search');
  assert.equal(first.count, 1);
  assert.equal(first.sources[0].domain, 'api-docs.deepseek.com');
  assert.equal(first.sources[0].index, 1);

  const second = await deepseekWebSearch({
    query: 'DeepSeek fetch api',
    count: 5,
    apiKey: 'sk-test-key',
    fetchImpl: mockFetch,
  });
  assert.equal(calls, 2, 'second identical query should hit 10-minute TTL cache');
  assert.equal(second.cached, true);
});

test('deepseekWebFetch returns clean Markdown, truncates to maxChars, and caches', async () => {
  clearDeepSeekToolCache();
  let calls = 0;
  const mockFetch = async (url, body) => {
    calls += 1;
    assert.equal(url, 'https://api.deepseek.com/v1/tools/fetch');
    assert.equal(body.url, 'https://example.com/guide');
    return {
      ok: true,
      status: 200,
      headers: {},
      json: {
        title: 'Example Guide',
        url: 'https://example.com/guide',
        markdown: 'A'.repeat(1200),
      },
      text: '',
    };
  };

  const res = await deepseekWebFetch({
    url: 'https://example.com/guide',
    maxChars: 600,
    apiKey: 'sk-test-key',
    fetchImpl: mockFetch,
  });
  assert.equal(res.ok, true);
  assert.equal(res.truncated, true);
  assert.equal(res.content.length, 600);
  assert.equal(res.sources[0].title, 'Example Guide');

  const cached = await deepseekWebFetch({
    url: 'https://example.com/guide',
    maxChars: 600,
    apiKey: 'sk-test-key',
    fetchImpl: mockFetch,
  });
  assert.equal(calls, 1);
  assert.equal(cached.cached, true);
});

test('deepSeekOptions configures thinking mode properly for DeepSeek endpoints', () => {
  const dsUrl = new URL('https://api.deepseek.com/v1/chat/completions');
  assert.deepEqual(deepSeekOptions(dsUrl, 'off', 'deepseek-chat'), { thinking: { type: 'disabled' } });
  assert.deepEqual(deepSeekOptions(dsUrl, 'high', 'deepseek-chat'), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'high',
  });
  assert.deepEqual(deepSeekOptions(dsUrl, 'off', 'deepseek-reasoner'), {
    thinking: { type: 'enabled' },
  });
  assert.deepEqual(deepSeekOptions(new URL('https://api.openai.com/v1/chat/completions'), 'high', 'gpt-4o'), {});
});

test('compactWorkingMessages folds long middle history while preserving system prompt and recent turns', () => {
  const msgs = [{ role: 'system', content: 'SYSTEM_HEAD' }];
  for (let i = 1; i <= 18; i += 1) {
    msgs.push({ role: i % 2 === 1 ? 'user' : 'assistant', content: `Turn ${i}: ` + 'x'.repeat(3500) });
  }
  const out = compactWorkingMessages(msgs, { maxMessages: 14, maxTotalChars: 48_000, keepRecent: 6 });
  assert.equal(out.compacted, true);
  assert.equal(out.removedCount, 12);
  assert.equal(out.messages[0].content, 'SYSTEM_HEAD');
  assert.match(out.messages[1].content, /上下文自动压缩摘要/);
  assert.equal(out.messages.length, 8);
  assert.match(out.messages[out.messages.length - 1].content, /^Turn 18:/);
});

test('createDesktopHarness registers Education Agent Harness P0/P1/P2 tools and session recovery', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-harness-test-'));
  try {
    const harness = createDesktopHarness(tmpDir);
    const tools = harness.kernel.listTools();
    const names = new Set(tools.map((t) => t.name));

    // P0/P1/P2 tools registered
    assert.ok(names.has('spawn_subagent'), 'spawn_subagent should be registered');
    assert.ok(names.has('submit_cue_assessment'), 'submit_cue_assessment should be registered');
    assert.ok(names.has('create_learning_plugin'), 'create_learning_plugin should be registered');
    assert.ok(names.has('web_search'), 'web_search should be registered');
    assert.ok(names.has('fetch_webpage'), 'fetch_webpage should be registered');
    assert.ok(WRITE_TOOLS.has('submit_cue_assessment'), 'submit_cue_assessment must require write permissions');
    assert.ok(WRITE_TOOLS.has('create_learning_plugin'), 'create_learning_plugin must require write permissions');

    // Specialized subagent roles
    const subagent = tools.find((t) => t.name === 'spawn_subagent');
    assert.deepEqual(subagent.parameters.properties.role.enum, [
      'research',
      'exam_grader',
      'knowledge_diagnostician',
      'study_planner',
    ]);

    // Tool Validation Pipeline rejects invalid enum & coerces numeric strings
    const badVal = validateToolArgs(
      { type: 'object', required: ['cueId', 'grade'], properties: { cueId: { type: 'string' }, grade: { type: 'string', enum: ['A', 'B', 'C', 'D', 'SKIP'] }, limit: { type: 'number' } } },
      { cueId: 'cue-1', grade: 'Z', limit: '5' },
    );
    assert.equal(badVal.ok, false);
    assert.match(badVal.error, /不在允许范围/);
    assert.equal(badVal.args.limit, 5);

    await assert.rejects(
      () => harness.kernel.executeTool('submit_cue_assessment', { cueId: 'cue-1', grade: 'INVALID' }),
      /工具参数校验失败/,
    );

    // P2 Plugin Creator creates a valid plugin bundle and emits event
    let createdEvt = null;
    harness.kernel.root.on('plugin:created', (ev) => { createdEvt = ev; });
    const pluginRes = await harness.kernel.executeTool('create_learning_plugin', {
      id: 'trig-intersections',
      name: '三角函数交点练习器',
      description: '交互式三角函数交点计数练习工具',
      htmlContent: '<!doctype html><html><body><h1>Trig Lab</h1></body></html>',
    });
    assert.equal(pluginRes.result.installed, true);
    assert.ok(fs.existsSync(path.join(tmpDir, 'plugins', 'trig-intersections', 'manifest.json')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'plugins', 'trig-intersections', 'index.html')));
    assert.equal(createdEvt?.id, 'trig-intersections');

    // P0 Session Recovery checkpoint save/load/list
    harness.saveSessionCheckpoint('sess-recover-1', {
      status: 'interrupted',
      step: 2,
      resolvedModelSpec: 'profile::deepseek',
      workingMessages: [{ role: 'user', content: 'Analyze my physics errors' }],
      toolTrace: [{ step: 1 }],
    });
    const loaded = harness.loadSessionCheckpoint('sess-recover-1');
    assert.equal(loaded.step, 2);
    const recoverable = harness.listRecoverableSessions();
    assert.equal(recoverable.length, 1);
    assert.equal(recoverable[0].sessionId, 'sess-recover-1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
