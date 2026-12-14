import test from 'node:test';
import assert from 'node:assert/strict';
import { hasRunawayRepetition } from '../overlays/desktop-repetition-guard.ts';

test('detects repeated substantial sentences without flagging ordinary text', () => {
  const sentence = '这张图片可能描绘了一座被圆形结构包围的高大建筑物';
  const padding = '其他观察内容提供了更多上下文和细节。'.repeat(30);
  assert.equal(hasRunawayRepetition(padding + `${sentence}。`.repeat(4)), true);
  assert.equal(hasRunawayRepetition(padding + `${sentence}。`.repeat(3)), false);
  assert.equal(hasRunawayRepetition('是的。'.repeat(300)), false);
  assert.equal(hasRunawayRepetition('不同内容'.repeat(40)), false);
});
