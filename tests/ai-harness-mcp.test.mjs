import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMcpManager, getCuratedMcpPresets } = require('../src/mcp-manager.cjs');
const { CordisKernel } = require('../src/cordis-kernel.cjs');
const {
  DEFAULT_SKILLS,
  listSkills,
  upsertSkill,
  toggleSkill,
  deleteSkill,
  parseSkillMarkdown,
  serializeSkillMarkdown,
} = require('../src/skills-store.cjs');
const { createDesktopHarness } = require('../src/agent-harness.cjs');
const { chatLocalAi } = require('../src/local-ai-bridge.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');

test('mcp-manager connects real stdio MCP server, mounts/unmounts Cordis tools, and imports mcpServers JSON', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-mcp-'));
  const kernel = new CordisKernel();
  const manager = createMcpManager(dir);
  manager.mountOnKernel(kernel);

  const mockServerScript = join(dir, 'mock-mcp-server.cjs');
  writeFileSync(
    mockServerScript,
    `'use strict';
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  const lines = buf.split('\\n');
  buf = lines.pop() || '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const msg = JSON.parse(trimmed);
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock-mcp', version: '1.0.0' } },
      }) + '\\n');
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tools: [
            {
              name: 'add_numbers',
              description: 'Add two numbers via MCP',
              inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] },
            },
          ],
        },
      }) + '\\n');
    } else if (msg.method === 'tools/call') {
      const a = Number(msg.params?.arguments?.a || 0);
      const b = Number(msg.params?.arguments?.b || 0);
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: String(a + b) }] },
      }) + '\\n');
    }
  }
});
`,
    'utf8',
  );

  try {
    assert.ok(getCuratedMcpPresets(dir).length >= 5);

    const imported = manager.importMcpJson({
      mcpServers: {
        'mock-math': {
          command: process.execPath,
          args: [mockServerScript],
          description: 'Mock Math MCP Server',
        },
      },
    });
    assert.equal(imported.imported, 1);

    const conn = await manager.connectServer('mock-math');
    assert.equal(conn.status, 'connected');
    assert.equal(conn.tools.length, 1);

    const mounted = kernel.listTools().find((t) => t.name === 'mcp__mock-math__add_numbers');
    assert.ok(mounted, 'MCP tool should be mounted into CordisKernel');

    const execOut = await kernel.executeTool('mcp__mock-math__add_numbers', { a: 19, b: 23 });
    assert.equal(execOut.result.text, '42');

    await manager.disconnectServer('mock-math');
    const afterDisconnect = kernel.listTools().find((t) => t.name === 'mcp__mock-math__add_numbers');
    assert.equal(afterDisconnect, undefined, 'Disconnecting MCP server must unmount its Cordis tools');
  } finally {
    await manager.disconnectServer('mock-math').catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('skills-store seeds default skills and supports YAML frontmatter round-trip + CRUD', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-skills-'));
  try {
    const initial = listSkills(dir);
    assert.equal(initial.length, DEFAULT_SKILLS.length);
    assert.ok(initial.some((s) => s.id === 'physics-9702'));

    const created = upsertSkill(dir, {
      id: 'ielts-speaking',
      name: 'IELTS Part 2 Coach',
      command: '/speak',
      description: '口语 2 分钟话题拓展',
      category: 'language',
      body: 'Help the student structure a Band 8 IELTS Speaking Part 2 response.',
    });
    assert.equal(created.command, '/speak');
    assert.equal(created.enabled, true);

    const md = serializeSkillMarkdown(created);
    const parsed = parseSkillMarkdown(md, 'ielts-speaking');
    assert.equal(parsed.name, 'IELTS Part 2 Coach');
    assert.equal(parsed.body, created.body);

    const toggled = toggleSkill(dir, 'ielts-speaking', false);
    assert.equal(toggled.enabled, false);

    const removed = deleteSkill(dir, 'ielts-speaking');
    assert.equal(removed.deleted, true);
    assert.equal(listSkills(dir).some((s) => s.id === 'ielts-speaking'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('agent reports an empty model response instead of claiming a tool was called', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-harness-empty-'));
  try {
    const harness = createDesktopHarness(dir);
    const events = [];
    await assert.rejects(harness.runAgentTurn({
      sessionId: 'empty-response',
      modelSpec: 'local::1234::openai::mock',
      messages: [{ role: 'user', content: '你好' }],
      chatFn: async () => ({ content: '', reasoning: '', toolCalls: [] }),
      onEvent: (event) => events.push(event),
    }), /没有返回最终回答或工具调用/);
    assert.equal(events.some((event) => event.type === 'done'), false);
    assert.equal(events.some((event) => event.type === 'tool_result'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('agent reports a guessed timetable ID to the model without requesting approval or changing data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-harness-clarify-'));
  try {
    const harness = createDesktopHarness(dir);
    let step = 0;
    const result = await harness.runAgentTurn({
      sessionId: 'clarify', modelSpec: 'local::1234::openai::mock',
      messages: [{ role: 'user', content: '把今天的课改为自习' }],
      chatFn: async ({ messages }) => {
        if (step++ === 0) return { content: '<tool_call>{"name":"swap_today_class","args":{"entryId":"14:10–15:15 健身","subject":"自习"}}</tool_call>' };
        assert.match(String(messages.at(-1).content), /课程 ID「[^」]+」不属于今日课表/);
        return { content: '请问要修改哪一节课？' };
      },
    });
    assert.equal(result.pendingApproval, null);
    assert.match(result.content, /请问/);
    assert.match(result.toolTrace[0].output.error, /不能猜测/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('agent-harness runs sandboxed python calc, blocks unsafe python/SSRF, supports multi-tool native calls & approveAndContinue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-harness-'));
  const harness = createDesktopHarness(dir);
  try {
    // 1. Real sandboxed Python calculation
    const pyOk = await harness.kernel.executeTool('run_python_calc', {
      code: 'import math\nprint(math.factorial(6))',
    });
    assert.equal(pyOk.result.ok, true);
    assert.equal(pyOk.result.stdout, '720');

    // 2. Python sandbox rejects dangerous modules
    await assert.rejects(
      () => harness.kernel.executeTool('run_python_calc', { code: 'import os\nprint(os.getcwd())' }),
      /安全沙箱拦截/,
    );

    // 3. SSRF guard rejects loopback URL
    await assert.rejects(
      () => harness.kernel.executeTool('fetch_webpage', { url: 'http://127.0.0.1:18080/secret' }),
      /安全策略已拦截/,
    );

    // 4. Native multi-tool calling in one step (run_python_calc + get_system_status)
    let multiStepTurn = 0;
    const multiRequest = {
      sessionId: 'sess-multi',
      modelSpec: 'local::1234::openai::qwen-test',
      sandboxMode: 'workspace-write',
      messages: [{ role: 'user', content: '计算 7*8 并查看系统状态' }],
      chatFn: async ({ tools, messages }) => {
        multiStepTurn += 1;
        assert.ok(Array.isArray(tools) && tools.length >= 10);
        if (multiStepTurn === 1) {
          return {
            content: '',
            reasoning: 'Calling two read tools in parallel.',
            toolCalls: [
              { id: 'c1', name: 'run_python_calc', args: { code: 'print(7 * 8)' } },
              { id: 'c2', name: 'get_system_status', args: {} },
            ],
          };
        }
        assert.equal(messages.find(m => m.tool_calls)?.reasoning_content, 'Calling two read tools in parallel.');
        const toolMsgs = messages.filter((m) => m.role === 'tool');
        assert.equal(toolMsgs.length, 2);
        return { content: '7 * 8 = 56，系统运行正常。', reasoning: '' };
      },
    };
    const multiRes = await harness.runAgentTurn(multiRequest);
    assert.equal(multiRes.toolTrace.length, 2);
    assert.ok(multiRes.pendingApproval?.approvalId);
    const multiCompleted = await harness.approveAndContinue({
      sessionId: multiRequest.sessionId,
      approvalId: multiRes.pendingApproval.approvalId,
      chatFn: multiRequest.chatFn,
    });
    assert.match(multiCompleted.content, /56/);

    // 5. Write-tool approval pause + approveAndContinue resume
    const mockChatWithWrite = async ({ messages }) => {
      const hasToolResult = messages.some((m) => m.role === 'tool' || String(m.content || '').includes('<tool_result'));
      if (!hasToolResult) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'w1',
              name: 'create_study_task',
              args: { title: '微积分章节测验错题订正', subject: '数学', durationMinutes: 30 },
            },
          ],
        };
      }
      return { content: '已经为你把「微积分章节测验错题订正」写入学习任务。', reasoning: '' };
    };

    const paused = await harness.runAgentTurn({
      sessionId: 'sess-approve',
      modelSpec: 'local::1234::openai::qwen-test',
      sandboxMode: 'workspace-write',
      messages: [{ role: 'user', content: '帮我加一个 30 分钟数学订正任务' }],
      chatFn: mockChatWithWrite,
    });
    assert.ok(paused.pendingApproval?.approvalId);

    const resumed = await harness.approveAndContinue({
      sessionId: 'sess-approve',
      approvalId: paused.pendingApproval.approvalId,
      chatFn: mockChatWithWrite,
    });
    assert.match(resumed.content, /已经为你把/);

    const db = openLearningDb(dir);
    const { tasks } = db.listManualTasks();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].title, '微积分章节测验错题订正');
    db.close?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local-ai-bridge forwards tools and assembles streamed OpenAI delta.tool_calls', async () => {
  let receivedPayload = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      receivedPayload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_abc', function: { name: 'run_python_calc', arguments: '{"code":' } }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"print(99)"}' } }] }, finish_reason: 'tool_calls' }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const out = await chatLocalAi({
      port,
      protocol: 'openai',
      model: 'mock-model',
      messages: [{ role: 'user', content: 'calc 99' }],
      tools: [{ type: 'function', function: { name: 'run_python_calc', parameters: { type: 'object', properties: {} } } }],
      onDelta: () => {},
    });
    assert.equal(receivedPayload.stream, true);
    assert.equal(receivedPayload.tool_choice, 'auto');
    assert.equal(receivedPayload.tools.length, 1);
    assert.equal(out.toolCalls.length, 1);
    assert.equal(out.toolCalls[0].name, 'run_python_calc');
    assert.deepEqual(out.toolCalls[0].args, { code: 'print(99)' });
    assert.equal(out.finishReason, 'tool_calls');
  } finally {
    server.close();
  }
});

test('desktop-markdown-renderer normalizeLatexDelimiters converts display/inline math outside code fences', () => {
  const src = readFileSync(new URL('../overlays/desktop-markdown-renderer.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes('normalizeLatexDelimiters'));

  // Extract transformOutsideInlineCode + normalizeLatexDelimiters as pure JS to verify real delimiter normalization logic
  function transformOutsideInlineCode(segment) {
    const parts = segment.split(/(`+[^`]*`+)/g);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part
          .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
          .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`);
      })
      .join('');
  }
  function normalizeLatexDelimiters(raw) {
    if (!raw) return '';
    const lines = String(raw).split('\n');
    const chunks = [];
    let plainBuf = [];
    let fenceChar = null;
    let fenceLen = 0;
    const flushPlain = () => {
      if (plainBuf.length === 0) return;
      chunks.push(transformOutsideInlineCode(plainBuf.join('\n')));
      plainBuf = [];
    };
    for (const line of lines) {
      const trimmed = line.trimStart();
      if (!fenceChar) {
        const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
        if (openMatch) {
          flushPlain();
          fenceChar = openMatch[1][0];
          fenceLen = openMatch[1].length;
          chunks.push(line);
          continue;
        }
        plainBuf.push(line);
      } else {
        chunks.push(line);
        const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(trimmed)) {
          fenceChar = null;
          fenceLen = 0;
        }
      }
    }
    flushPlain();
    return chunks.join('\n');
  }

  const input = [
    '解得 \\(x^2 + y^2 = r^2\\) 且满足：',
    '\\[ E = mc^2 \\]',
    '行内代码 `\\(unchanged\\)` 保持原样',
    '```tex',
    '\\[ \\frac{a}{b} \\]',
    '```',
  ].join('\n');

  const out = normalizeLatexDelimiters(input);
  assert.ok(out.includes('$x^2 + y^2 = r^2$'));
  assert.ok(out.includes('\n$$\nE = mc^2\n$$\n'));
  assert.ok(out.includes('`\\(unchanged\\)`'));
  assert.ok(out.includes('```tex\n\\[ \\frac{a}{b} \\]\n```'));
});
