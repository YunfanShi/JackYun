import type { Message } from './desktop-ai-workspace-utils';

export function eligibleHistory(messages: Message[], harness: boolean) {
  let start = messages.length;
  while (start && !messages[start - 1].isContextDivider) start--;
  return messages.slice(start).filter(m =>
    m.status !== 'streaming' && m.status !== 'interrupted' &&
    (!m.failed || (harness && Boolean(m.toolTrace?.length))) &&
    (m.content || m.images?.length || m.attachments?.length || m.toolTrace?.length));
}

// The current prompt is separate from the previous N user-led turns.
export function historyWindow(messages: Message[], turns: number, harness: boolean) {
  const eligible = eligibleHistory(messages, harness);
  const limit = Number.isFinite(turns) ? Math.max(0, Math.floor(turns)) : 16;
  if (!limit) return [];
  let count = 0;
  let start = 0;
  for (let i = eligible.length - 1; i >= 0; i--) {
    if (eligible[i].role !== 'user') continue;
    if (++count > limit) return eligible.slice(start).slice(-60);
    start = i;
  }
  return eligible.slice(-60);
}
