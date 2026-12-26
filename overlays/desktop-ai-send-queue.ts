import type { DraftEntry } from './desktop-ai-workspace-utils';

export type PendingSend = DraftEntry & {
  id: string;
  conversationId: string;
  route: string;
  paused?: boolean;
};

export type QueueAction =
  | { type: 'append'; item: PendingSend }
  | { type: 'remove'; id: string }
  | { type: 'edit'; id: string; text: string }
  | { type: 'pause' | 'discard'; conversationId: string }
  | { type: 'resume'; conversationId: string; route: string };

// Only unsent drafts live here. Never persist a queue with local attachments
// or silently replay a prompt after reopening the app.
export function updateSendQueue(queue: PendingSend[], action: QueueAction): PendingSend[] {
  switch (action.type) {
    case 'append':
      return [...queue, action.item];
    case 'remove':
      return queue.filter(item => item.id !== action.id);
    case 'edit':
      return queue.map(item => item.id === action.id ? { ...item, text: action.text } : item);
    case 'discard':
      return queue.filter(item => item.conversationId !== action.conversationId);
    case 'pause':
      if (!queue.some(item => item.conversationId === action.conversationId && !item.paused)) return queue;
      return queue.map(item => item.conversationId === action.conversationId ? { ...item, paused: true } : item);
    case 'resume':
      return queue.map(item => item.conversationId === action.conversationId ? { ...item, paused: false, route: action.route } : item);
  }
}

export function mayAdvanceQueue(answer: {
  content: string;
  finishReason?: string;
  toolTrace?: { output?: { pendingApproval?: boolean } }[];
}, aborted: boolean) {
  return !aborted && Boolean(answer.content.trim())
    && (!answer.finishReason || ['stop', 'end_turn', 'completed'].includes(answer.finishReason))
    && !answer.toolTrace?.some(step => step.output?.pendingApproval);
}
