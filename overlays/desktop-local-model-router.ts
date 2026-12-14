/**
 * Task-aware automatic local LLM router for JackYun Desktop.
 *
 * Automatically selects the best local model from LM Studio / Ollama / MLX
 * based on the current functional scenario:
 * - 'fast-compare': CUE answer semantic diff, highlighting, mnemonics -> prefers qwen3.5-4b-mlx (fast, non-thinking)
 * - 'cue-coach':    CUE Feynman voice teach-back, Socratic & variant exams -> prefers qwen3.5-4b-mlx (or qwen3.5-9b / gemma-4-e4b)
 * - 'deep-chat':    Complex reasoning & multi-step analysis -> prefers 9B+/reasoning models if loaded
 */

export type LocalAiTaskKind = 'fast-compare' | 'cue-coach' | 'deep-chat';

export interface DiscoveredLocalModel {
  id: string;
  label: string;
  serverName: string;
  port: number;
  protocol: string;
  loaded: boolean;
  state: 'loaded' | 'not-loaded' | 'unknown';
  visionCapability: 'yes' | 'no' | 'unknown';
  score: number;
}

interface DiscoverModelRecord {
  id?: string;
  kind?: string;
  loaded?: boolean;
  state?: string;
  supportsVision?: boolean;
}

interface DiscoverServerRecord {
  name?: string;
  port?: number;
  protocol?: string;
  online?: boolean;
  models?: Array<string | DiscoverModelRecord>;
  modelDetails?: DiscoverModelRecord[];
}

const ROUTING_PREFS_KEY = 'jackyun_local_model_routing_v1';

export type LocalModelRoutingPrefs = Partial<Record<LocalAiTaskKind, string>>;

export function loadLocalModelRoutingPrefs(): LocalModelRoutingPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(ROUTING_PREFS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as LocalModelRoutingPrefs : {};
  } catch {
    return {};
  }
}

export function saveLocalModelRoutingPref(task: LocalAiTaskKind, modelKey: string) {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadLocalModelRoutingPrefs();
    if (!modelKey || modelKey === 'auto') delete prev[task];
    else prev[task] = modelKey;
    window.localStorage.setItem(ROUTING_PREFS_KEY, JSON.stringify(prev));
  } catch {
    // ignore
  }
}

function scoreModelForTask(id: string, loaded: boolean, task: LocalAiTaskKind): number {
  const lower = id.toLowerCase();
  // Always strongly prefer models already loaded in memory (avoids 5-15s reload stalls in LM Studio)
  let score = loaded ? 200 : 0;

  if (lower.includes('mlx')) score += 24;

  if (task === 'fast-compare' || task === 'cue-coach') {
    // User's preferred ultra-fast bilingual model: qwen3.5-4b-mlx
    if (lower === 'qwen3.5-4b-mlx' || lower.includes('qwen3.5-4b-mlx')) score += 120;
    else if (lower.includes('qwen3.5-4b') || lower.includes('qwen3-4b')) score += 95;
    else if (lower.includes('qwen2.5-7b') || lower.includes('gemma-4-e4b')) score += 75;
    else if (lower.includes('qwen3.5-9b') || lower.includes('gemma-3')) score += 65;
    else if (lower.includes('4b') || lower.includes('3b') || lower.includes('7b') || lower.includes('8b')) score += 45;

    // Penalize slow reasoning / huge models for interactive CUE tasks
    if (lower.includes('deepseek-r1') || lower.includes('-r1-') || lower.includes('qwq')) score -= 80;
    if (lower.includes('30b') || lower.includes('32b') || lower.includes('70b') || lower.includes('glm-4.7')) score -= 45;
    return score;
  }

  // 'deep-chat': favor stronger 9B+ / reasoning models when loaded
  if (lower.includes('qwen3.5-9b') || lower.includes('mimo') || lower.includes('glm-4.7')) score += 80;
  if (lower.includes('deepseek-r1') || lower.includes('14b') || lower.includes('30b')) score += 65;
  if (lower.includes('qwen3.5-4b-mlx')) score += 55;
  return score;
}

export function rankLocalModelsForTask(
  servers: DiscoverServerRecord[],
  task: LocalAiTaskKind,
  preferredKey?: string,
): { models: DiscoveredLocalModel[]; picked: DiscoveredLocalModel | null } {
  const models: DiscoveredLocalModel[] = [];
  const seen = new Set<string>();
  for (const srv of servers) {
    if (!srv?.online || typeof srv.port !== 'number' || !Number.isInteger(srv.port) || srv.port < 1 || srv.port > 65_535) continue;
    const entries = Array.isArray(srv.modelDetails) && srv.modelDetails.length ? srv.modelDetails : Array.isArray(srv.models) ? srv.models : [];
    const protocol = srv.protocol || 'openai';
    for (const entry of entries) {
      const m = typeof entry === 'string' ? { id: entry, state: 'unknown' } : entry;
      if (typeof m?.id !== 'string' || !m.id.trim() || m.kind === 'embedding') continue;
      const loaded = m.loaded === true || m.state === 'loaded';
      models.push({
        id: m.id,
        label: `${m.id} (${srv.name || `:${srv.port}`})`,
        serverName: srv.name || `:${srv.port}`,
        port: srv.port,
        protocol,
        loaded,
        state: loaded ? 'loaded' : m.state === 'not-loaded' ? 'not-loaded' : 'unknown',
        visionCapability: m.supportsVision === true || m.kind === 'vision'
          ? 'yes'
          : m.supportsVision === false || m.kind === 'chat' ? 'no' : 'unknown',
        score: scoreModelForTask(m.id, loaded, task),
      });
    }
  }
  models.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const uniqueModels = models.filter(model => {
    const key = `${model.port}::${model.protocol}::${model.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const savedKey = preferredKey ?? loadLocalModelRoutingPrefs()[task];
  const matchedSaved = savedKey
    ? uniqueModels.find((m) => `${m.port}::${m.id}` === savedKey || m.id === savedKey)
    : undefined;

  return {
    models: uniqueModels,
    picked: matchedSaved ?? uniqueModels[0] ?? null,
  };
}

export async function discoverLocalModelForTask(
  task: LocalAiTaskKind,
  signal?: AbortSignal,
): Promise<{ models: DiscoveredLocalModel[]; picked: DiscoveredLocalModel | null }> {
  const res = await fetch('/__desktop/v1/local-ai/discover', { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`无法扫描本地模型（HTTP ${res.status}）。`);
  const data = await res.json();
  const servers = data?.result?.servers as DiscoverServerRecord[] | undefined;
  if (!Array.isArray(servers)) throw new Error('本地模型服务返回了无效的模型列表。');
  return rankLocalModelsForTask(servers, task);
}
