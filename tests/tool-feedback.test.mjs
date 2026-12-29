import test from 'node:test';
import assert from 'node:assert/strict';
import { formatToolFeedback } from '../overlays/desktop-tool-feedback.ts';

test('tool feedback distinguishes pending, rejected, failed and successful operations', () => {
  const text = formatToolFeedback([
    { call: { name: 'pending' }, output: { pendingApproval: true } },
    { call: { name: 'rejected' }, output: { rejected: true } },
    { call: { name: 'failed' }, output: { error: '不存在' } },
    { call: { name: 'returned_failure' }, output: { result: { ok: false } } },
    { call: { name: 'done' }, output: { result: { ok: true } } },
    { call: { name: 'unknown' }, output: {} },
  ]);
  assert.match(text, /工具「pending」：等待用户确认，尚未执行/);
  assert.match(text, /工具「rejected」：用户已拒绝，未执行/);
  assert.match(text, /工具「failed」：执行失败/);
  assert.match(text, /工具「returned failure」：执行失败/);
  assert.match(text, /工具「done」：已执行，结果已返回/);
  assert.match(text, /工具「unknown」：状态未知/);
});
