import type { Message } from './desktop-ai-workspace-utils';

export function indexThread(messages: Message[]) {
  const cards: { question: Message; answer: Message }[] = [];
  const code: { id: string; messageId: string; language: string; body: string }[] = [];
  let question: Message | undefined;
  for (const m of messages) {
    if (m.isContextDivider) { question = undefined; continue; }
    if (m.role === 'user') question = m;
    if (m.failed || m.status === 'streaming' || m.status === 'interrupted') continue;
    if (m.role === 'assistant' && question?.content.trim() && m.content.trim()) {
      cards.push({ question, answer: m });
      question = undefined;
    }
    for (const match of m.content.matchAll(/^```([^\n`]*)\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)) {
      const language = match[1].trim().split(/\s/)[0] || 'text';
      code.push({ id: m.id + '-' + match.index, messageId: m.id, language, body: match[2].trimEnd() });
    }
  }
  return { cards, code };
}

export function formatSelection(messages: Message[], selected: Set<string>, isEn: boolean) {
  return messages.filter(m => selected.has(m.id) && !m.isContextDivider).map(m => {
    const label = m.role === 'user' ? (isEn ? 'You' : '我') : 'AI';
    return '### ' + label + '\n\n' + m.content;
  }).join('\n\n');
}
