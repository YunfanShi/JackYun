import type { Conversation, Message, MessageVersion } from './desktop-ai-workspace-utils';

// SQLite already stores versions as JSON. Never include a version's own versions or
// message ID, and explicitly clear metadata absent in pre-upgrade snapshots.
type Snapshot = MessageVersion & Pick<Message, 'failed' | 'status' | 'errorMessage' | 'finishReason' | 'ragCitations' | 'toolTrace'>;

function snapshot(m: Snapshot): Snapshot {
  return {
    content: m.content, reasoning: m.reasoning, modelName: m.modelName,
    elapsedMs: m.elapsedMs, charsPerSec: m.charsPerSec,
    failed: m.failed ?? false, status: m.status ?? 'complete',
    errorMessage: m.errorMessage, finishReason: m.finishReason,
    ragCitations: m.ragCitations, toolTrace: m.toolTrace,
  };
}

export function answerVersions(m: Message): MessageVersion[] {
  const versions = Array.isArray(m.versions) ? [...m.versions] : [];
  const selected = versions[m.activeVersion ?? versions.length - 1];
  if (!m.failed && (m.content || m.reasoning) &&
      (!selected || selected.content !== m.content || (selected.reasoning || '') !== (m.reasoning || ''))) {
    // Legacy interrupted replies sometimes have only their predecessors in versions_json.
    versions.push(snapshot(m));
  }
  return versions;
}

export function finishAnswer(m: Message, previous: MessageVersion[]): Message {
  if (!previous.length) return m;
  return { ...m, versions: [...previous, snapshot(m)], activeVersion: previous.length };
}

export function selectAnswer(m: Message, delta: number): Message {
  const versions = m.versions;
  if (!versions || versions.length < 2) return m;
  const index = ((m.activeVersion ?? versions.length - 1) + delta + versions.length) % versions.length;
  return { ...m, ...snapshot(versions[index]), activeVersion: index };
}

export function branchFrom(source: Conversation, history: Message[], makeId: () => string, isEn: boolean): Conversation {
  // Remote browser threads include turns after the fork point. A new branch
  // must start an independent remote thread as well as independent SQLite rows.
  const settings = { ...source.settings };
  delete settings.companionUrl;
  delete settings.companionProvider;
  const title = source.title.replace(/ \((分支|Branch)\)$/, '').slice(0, 32);
  return {
    id: (source.id.startsWith('temp-') ? 'temp-' : '') + makeId(), title: title + (isEn ? ' (Branch)' : ' (分支)'),
    modelKey: source.modelKey, settings, updatedAt: new Date().toISOString(),
    messages: history.map((m) => ({ ...m, id: makeId() })),
  };
}
