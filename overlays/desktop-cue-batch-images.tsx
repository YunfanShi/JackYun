'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudyCue } from '@/lib/learning/schedule-control';
import { rankLocalModelsForTask } from '@/lib/learning/local-model-router';
import { parseAiJson } from '@/lib/ai-json';

interface ModelOption {
  key: string;
  label: string;
  modelSpec: string;
  visionCapability: 'yes' | 'no' | 'unknown';
  loaded?: boolean;
}

type MatchSource = 'number' | 'id' | 'keyword' | 'ai-vision' | 'ai-text' | 'manual' | 'none';

interface PendingImageItem {
  id: string;
  file: File;
  previewUrl: string;
  matchedCueId: string; // '' means unmatched / skip
  matchSource: MatchSource;
  matchNote: string;
  importStatus: 'idle' | 'importing' | 'done' | 'error';
  importError?: string;
}

const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function extractNumberFromFilename(filename: string): number | null {
  const stem = filename.replace(/\.[^.]+$/, '').trim();
  if (!stem) return null;

  // Match explicit prefixes: #3, cue3, cue_03, cue-3, Q3, q03, 题3, 第3题, img3, pic3
  const prefixMatch = stem.match(/^(?:#|cue|q|img|pic|fig|第|题)\s*[-_.]?\s*0*(\d{1,4})(?:[^\d]|$)/i);
  if (prefixMatch) {
    const n = Number(prefixMatch[1]);
    if (Number.isInteger(n) && n >= 1) return n;
  }

  // Match leading number: 1.png, 02-a.jpg, 3_diagram.webp, 4 (1).png, 12.2.png
  const leadingMatch = stem.match(/^0*(\d{1,4})(?:[-_.\s(]|$)/);
  if (leadingMatch) {
    const n = Number(leadingMatch[1]);
    if (Number.isInteger(n) && n >= 1) return n;
  }

  // Match trailing explicit number tag: diagram_#3, circuit-q04
  const trailingMatch = stem.match(/(?:#|cue|q|第|题)\s*[-_.]?\s*0*(\d{1,4})$/i);
  if (trailingMatch) {
    const n = Number(trailingMatch[1]);
    if (Number.isInteger(n) && n >= 1) return n;
  }

  return null;
}

function autoMatchFileToCues(
  filename: string,
  orderedCues: StudyCue[],
): { cueId: string; source: MatchSource; note: string } {
  if (!orderedCues.length) return { cueId: '', source: 'none', note: '当前列表无 CUE' };

  const stem = filename.replace(/\.[^.]+$/, '').trim();
  const lowerStem = stem.toLowerCase();

  // 1. Direct CUE ID match (if filename embeds a cue id >= 6 chars)
  for (const cue of orderedCues) {
    if (cue.id && cue.id.length >= 6 && lowerStem.includes(cue.id.toLowerCase())) {
      const idx = orderedCues.indexOf(cue) + 1;
      return { cueId: cue.id, source: 'id', note: `按 ID 匹配到 #${idx}` };
    }
  }

  // 2. Numbering match (#1 .. #N)
  const num = extractNumberFromFilename(filename);
  if (num !== null && num >= 1 && num <= orderedCues.length) {
    return {
      cueId: orderedCues[num - 1].id,
      source: 'number',
      note: `按文件名编号匹配到 #${num}`,
    };
  }

  // 3. Prompt / unit keyword match (only for descriptive non-generic filenames)
  const cleanTokens = lowerStem
    .replace(/^(img|image|screenshot|screen\s*shot|photo|pic|snip|wechat|wx|pasted|capture|截屏|截图)[-_\s\d]*/gi, '')
    .split(/[-_\s,，。.:：;；()（）[\]【】]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));

  if (cleanTokens.length > 0) {
    let bestScore = 0;
    let secondScore = 0;
    let bestIdx = -1;
    for (let i = 0; i < orderedCues.length; i += 1) {
      const haystack = `${orderedCues[i].prompt} ${orderedCues[i].unit} ${orderedCues[i].subtitle || ''}`.toLowerCase();
      let score = 0;
      for (const tok of cleanTokens) {
        if (haystack.includes(tok)) score += tok.length;
      }
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestIdx = i;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }
    if (bestIdx !== -1 && bestScore >= 3 && bestScore > secondScore) {
      return {
        cueId: orderedCues[bestIdx].id,
        source: 'keyword',
        note: `按文件名关键词匹配到 #${bestIdx + 1}`,
      };
    }
  }

  if (num !== null) {
    return {
      cueId: '',
      source: 'none',
      note: `编号 #${num} 超出当前列表范围（1–${orderedCues.length}）`,
    };
  }

  return { cueId: '', source: 'none', note: '未匹配，可手动选择或点「AI 智能匹配」' };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      if (res) resolve(res);
      else reject(new Error('无法读取图片'));
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

/** Resize image to a compact JPEG dataUrl (max 512px) for fast AI vision matching. */
function makeAiThumbnailDataUrl(file: File, maxDim = 512): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片解码失败'));
    };
    img.src = url;
  });
}

function parseJsonArrayFromLlm(raw: string): Array<Record<string, unknown>> {
  const parsed = parseAiJson(raw);
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
  }
  if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    const nested = rec.items ?? rec.results ?? rec.matches ?? rec.data;
    if (Array.isArray(nested)) {
      return nested.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
    }
  }
  throw new Error('模型未返回有效 JSON 数组');
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DesktopCueBatchImages({
  cues,
  initialSubjectName = '',
  onClose,
}: {
  cues: StudyCue[];
  initialSubjectName?: string;
  onClose: () => void;
}) {
  const [filterSubject, setFilterSubject] = useState(initialSubjectName);
  const [filterUnit, setFilterUnit] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showNumberList, setShowNumberList] = useState(true);

  const [items, setItems] = useState<PendingImageItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // AI matching state
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [aiMatching, setAiMatching] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');

  // Batch upload state
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      for (const u of previewUrlsRef.current) URL.revokeObjectURL(u);
      previewUrlsRef.current = [];
    };
  }, []);

  // Load available local & cloud AI models on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list: ModelOption[] = [];
      try {
        const [discRes, profRes] = await Promise.all([
          fetch('/__desktop/v1/local-ai/discover', { cache: 'no-store' }).catch(() => null),
          fetch('/__desktop/v1/local-ai/profiles', { cache: 'no-store' }).catch(() => null),
        ]);
        const disc = discRes?.ok ? await discRes.json().catch(() => null) : null;
        const prof = profRes?.ok ? await profRes.json().catch(() => null) : null;
        if (Array.isArray(disc?.result?.servers)) {
          for (const m of rankLocalModelsForTask(disc.result.servers, 'deep-chat', '').models) {
            list.push({
              key: `local::${m.port}::${m.protocol}::${m.id}`,
              label: `${m.loaded ? '● ' : '○ '}${m.id}${m.visionCapability === 'yes' ? ' [识图]' : ''}`,
              modelSpec: `local::${m.port}::${m.protocol}::${m.id}`,
              visionCapability: m.visionCapability,
              loaded: m.loaded,
            });
          }
        }
        if (Array.isArray(prof?.result?.profiles)) {
          for (const p of prof.result.profiles as Array<{ id?: string; name?: string; model?: string; hasApiKey?: boolean; visionCapability?: string }>) {
            if (!p?.id || !p.hasApiKey) continue;
            const vc = p.visionCapability === 'yes' || p.visionCapability === 'no' ? p.visionCapability : 'unknown';
            list.push({
              key: `profile::${p.id}`,
              label: `☁️ ${p.name || p.model || p.id}${vc === 'yes' ? ' [识图]' : ''}`,
              modelSpec: `profile::${p.id}`,
              visionCapability: vc,
              loaded: true,
            });
          }
        }
      } catch {
        // ignore
      }
      if (!cancelled) {
        setModels(list);
        if (list.length > 0) {
          // Prefer a vision-capable model, then loaded model
          const visionLoaded = list.find((m) => m.visionCapability === 'yes' && m.loaded);
          const visionAny = list.find((m) => m.visionCapability === 'yes');
          const unknownLoaded = list.find((m) => m.visionCapability === 'unknown' && m.loaded);
          const fallback = list.find((m) => m.loaded) || list[0];
          setSelectedModelKey((visionLoaded || visionAny || unknownLoaded || fallback).key);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const subjects = useMemo(
    () => [...new Set(cues.map((c) => c.subjectName).filter(Boolean))],
    [cues],
  );

  const units = useMemo(() => {
    const base = filterSubject ? cues.filter((c) => c.subjectName === filterSubject) : cues;
    return [...new Set(base.map((c) => c.unit).filter(Boolean))];
  }, [cues, filterSubject]);

  const filteredCues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cues.filter((cue) => {
      if (filterSubject && cue.subjectName !== filterSubject) return false;
      if (filterUnit && cue.unit !== filterUnit) return false;
      if (q) {
        const hay = `${cue.subjectName} ${cue.unit} ${cue.prompt} ${cue.subtitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cues, filterSubject, filterUnit, searchQuery]);

  const cueIndexById = useMemo(() => {
    const map = new Map<string, number>();
    filteredCues.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [filteredCues]);

  const addFiles = useCallback((fileList: FileList | File[]) => {
    setError('');
    setNotice('');
    const incoming = Array.from(fileList).filter((f) => ACCEPTED_TYPES.has(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name));
    if (!incoming.length) {
      setError('请选择 PNG、JPG 或 WebP 格式的图片文件。');
      return;
    }

    const created: PendingImageItem[] = incoming.map((file, i) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.push(previewUrl);
      const match = autoMatchFileToCues(file.name, filteredCues);
      return {
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl,
        matchedCueId: match.cueId,
        matchSource: match.source,
        matchNote: match.note,
        importStatus: 'idle',
      };
    });

    setItems((prev) => [...prev, ...created]);
    const matchedCount = created.filter((c) => c.matchedCueId).length;
    setNotice(`已添加 ${created.length} 张图片，其中 ${matchedCount} 张已自动按编号/关键词匹配。`);
  }, [filteredCues]);

  // Support Ctrl/Cmd+V pasting images directly into the modal
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const files: File[] = [];
      for (const item of Array.from(e.clipboardData?.items || [])) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  const rematchAllByRules = () => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.importStatus === 'done') return item;
        const match = autoMatchFileToCues(item.file.name, filteredCues);
        return {
          ...item,
          matchedCueId: match.cueId,
          matchSource: match.source,
          matchNote: match.note,
        };
      }),
    );
    setNotice('已按当前筛选列表的编号重新匹配所有待导入图片。');
  };

  const copyNumberingTable = async () => {
    if (!filteredCues.length) return;
    const lines = [
      `JackYun CUE 图片编号对照表（共 ${filteredCues.length} 条${filterSubject ? ` · ${filterSubject}` : ''}${filterUnit ? ` / ${filterUnit}` : ''}）`,
      '命名示例：1.png、02-a.jpg、02-b.jpg、cue3.png、#4.webp（同一 CUE 可配多张图）',
      '',
      ...filteredCues.map((c, idx) => `#${idx + 1} [${c.subjectName}${c.unit ? ` / ${c.unit}` : ''}] ${c.prompt.replace(/\s+/g, ' ').slice(0, 100)}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setNotice(`已复制 ${filteredCues.length} 条编号对照表到剪贴板，可直接按编号命名图片或发给 AI 整理。`);
    } catch {
      setError('剪贴板不可用，请手动查看下方编号列表。');
    }
  };

  const activeModel = useMemo(
    () => models.find((m) => m.key === selectedModelKey) ?? models[0] ?? null,
    [models, selectedModelKey],
  );

  const runAiMatching = async (onlyUnmatched = true) => {
    if (aiMatching || importing) return;
    if (!activeModel) {
      setError('未检测到可用 AI 模型，请先启动本地模型（LM Studio / Ollama）或在 AI 工作台配置云端 API。');
      return;
    }
    if (!filteredCues.length) {
      setError('当前筛选范围没有可匹配的 CUE 卡片。');
      return;
    }

    const targets = items.filter((item) =>
      item.importStatus !== 'done' && (onlyUnmatched ? !item.matchedCueId : true),
    );
    if (!targets.length) {
      setNotice(onlyUnmatched ? '所有图片都已匹配完成，无需再次调用 AI。' : '请先添加需要导入的图片。');
      return;
    }

    setError('');
    setNotice('');
    setAiMatching(true);

    const useVision = activeModel.visionCapability !== 'no';
    const cueCatalogText = filteredCues
      .slice(0, 120)
      .map((c, idx) => `#${idx + 1} [${c.subjectName}${c.unit ? `/${c.unit}` : ''}] ${c.prompt.replace(/\s+/g, ' ').slice(0, 90)}`)
      .join('\n');

    const batchSize = useVision ? 4 : 15;
    let totalMatchedByAi = 0;

    try {
      for (let offset = 0; offset < targets.length; offset += batchSize) {
        const batch = targets.slice(offset, offset + batchSize);
        setAiProgressText(
          useVision
            ? `AI 正在识图匹配第 ${offset + 1}–${Math.min(targets.length, offset + batch.length)} / ${targets.length} 张…`
            : `AI 正在按文件名语义匹配第 ${offset + 1}–${Math.min(targets.length, offset + batch.length)} / ${targets.length} 张…`,
        );

        const systemPrompt = `你是 JackYun CUE 图片归类助手。根据图片内容（或文件名）与给定的编号 CUE 列表，将每张图片匹配到最相关的 CUE 编号。
只输出严格合法的 JSON 数组，不要任何解释或代码块，格式：
[{"imageIndex": 0, "cueNumber": 3, "reason": "简短匹配理由"}]
规则：
- imageIndex 从 0 开始，对应本批图片顺序。
- cueNumber 是 1 到 ${Math.min(120, filteredCues.length)} 的整数；如果图片和列表里的 CUE 都明显无关，填 0。`;

        let userContent: unknown;
        if (useVision) {
          const thumbs = await Promise.all(batch.map((b) => makeAiThumbnailDataUrl(b.file).catch(() => '')));
          const parts: Array<Record<string, unknown>> = [
            {
              type: 'text',
              text: `/no_think\n【编号 CUE 列表】\n${cueCatalogText}\n\n【本批待匹配图片（共 ${batch.length} 张，按顺序对应 imageIndex 0..${batch.length - 1}）】\n${batch.map((b, i) => `imageIndex ${i}: ${b.file.name}`).join('\n')}\n请结合下方图片画面与文件名，输出 JSON 数组。`,
            },
          ];
          for (const thumb of thumbs) {
            if (thumb) {
              parts.push({ type: 'image_url', image_url: { url: thumb } });
            }
          }
          userContent = parts;
        } else {
          userContent = `/no_think\n【编号 CUE 列表】\n${cueCatalogText}\n\n【本批待匹配图片文件名】\n${batch.map((b, i) => `imageIndex ${i}: ${b.file.name}`).join('\n')}\n请根据文件名语义匹配到最合适的 CUE 编号，输出 JSON 数组。`;
        }

        const res = await fetch('/__desktop/v1/local-ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: activeModel.modelSpec,
            stream: false,
            temperature: 0.1,
            maxTokens: 1024,
            enableThinking: false,
            thinking_effort: 'off',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userContent },
            ],
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(String(payload?.error?.message || payload?.error || `AI 请求失败 (HTTP ${res.status})`));
        }
        const rawText = String(payload?.result?.content ?? payload?.content ?? payload?.choices?.[0]?.message?.content ?? '').trim();
        const rows = parseJsonArrayFromLlm(rawText);

        const updates = new Map<string, { cueId: string; note: string; source: MatchSource }>();
        for (const row of rows) {
          const imgIdx = Number(row.imageIndex);
          const cueNum = Number(row.cueNumber);
          const reason = typeof row.reason === 'string' ? row.reason.trim().slice(0, 60) : '';
          if (!Number.isInteger(imgIdx) || imgIdx < 0 || imgIdx >= batch.length) continue;
          if (!Number.isInteger(cueNum) || cueNum < 1 || cueNum > filteredCues.length) continue;
          const targetItem = batch[imgIdx];
          updates.set(targetItem.id, {
            cueId: filteredCues[cueNum - 1].id,
            source: useVision ? 'ai-vision' : 'ai-text',
            note: reason ? `AI → #${cueNum}（${reason}）` : `AI 匹配到 #${cueNum}`,
          });
          totalMatchedByAi += 1;
        }

        if (updates.size > 0) {
          setItems((prev) =>
            prev.map((item) => {
              const hit = updates.get(item.id);
              if (!hit) return item;
              return { ...item, matchedCueId: hit.cueId, matchSource: hit.source, matchNote: hit.note };
            }),
          );
        }
      }

      setNotice(
        totalMatchedByAi > 0
          ? `AI 已成功匹配 ${totalMatchedByAi} 张图片${useVision ? '（视觉识图）' : '（文件名语义，切换视觉模型可直接看图）'}。`
          : 'AI 未找到新的高置信度匹配，可在下方下拉框中手动指定。',
      );
    } catch (err) {
      setError(err instanceof Error ? `AI 匹配失败：${err.message}` : 'AI 匹配失败，请切换模型或手动指定。');
    } finally {
      setAiMatching(false);
      setAiProgressText('');
    }
  };

  const runBatchImport = async () => {
    const ready = items.filter((it) => it.matchedCueId && it.importStatus !== 'done');
    if (!ready.length || importing) return;
    setError('');
    setNotice('');
    setImporting(true);
    setImportProgress({ done: 0, total: ready.length });

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < ready.length; i += 1) {
      const target = ready[i];
      setItems((prev) => prev.map((it) => (it.id === target.id ? { ...it, importStatus: 'importing', importError: undefined } : it)));
      try {
        const dataUrl = await readFileAsDataUrl(target.file);
        const res = await fetch('/__desktop/v1/cue-images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'add', cueId: target.matchedCueId, dataUrl }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(String(data?.error || `HTTP ${res.status}`));
        }
        successCount += 1;
        setItems((prev) => prev.map((it) => (it.id === target.id ? { ...it, importStatus: 'done' } : it)));
      } catch (err) {
        failCount += 1;
        const msg = err instanceof Error ? err.message : '写入失败';
        setItems((prev) => prev.map((it) => (it.id === target.id ? { ...it, importStatus: 'error', importError: msg } : it)));
      }
      setImportProgress({ done: i + 1, total: ready.length });
    }

    setImporting(false);
    if (successCount > 0) {
      window.dispatchEvent(new CustomEvent('jackyun-cue-images-updated'));
    }
    setNotice(
      failCount === 0
        ? `✓ 批量导入完成！共成功写入 ${successCount} 张图片到对应 CUE 卡片。`
        : `批量导入结束：成功 ${successCount} 张，失败 ${failCount} 张（可查看行内错误提示）。`,
    );
  };

  const matchedReadyCount = items.filter((it) => it.matchedCueId && it.importStatus !== 'done').length;
  const unmatchedCount = items.filter((it) => !it.matchedCueId && it.importStatus !== 'done').length;
  const doneCount = items.filter((it) => it.importStatus === 'done').length;

  return (
    <div
      className="fixed inset-0 z-[90] grid place-items-center bg-black/55 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="批量 / AI 导入 CUE 图片"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !importing) onClose(); }}
    >
      <div className="flex h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--card-border)] px-5 py-4">
          <div>
            <h3 className="text-lg font-bold">批量 / AI 导入 CUE 图片</h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              支持按编号命名自动归类（如 <code className="rounded bg-black/5 px-1 dark:bg-white/10">1.png</code>、<code className="rounded bg-black/5 px-1 dark:bg-white/10">02-a.jpg</code>、<code className="rounded bg-black/5 px-1 dark:bg-white/10">cue3.webp</code>），也支持 AI 识图一键匹配未命名图片。
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            aria-label="关闭"
            className="grid h-9 w-9 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40"
          >
            <span className="material-icons-round">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-5 lg:grid-cols-[310px_minmax(0,1fr)]">
          {/* Left Column: CUE Filter + Numbering Reference */}
          <div className="flex min-h-0 flex-col gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold">1. 确认 CUE 编号对照表</span>
              <button
                type="button"
                disabled={!filteredCues.length}
                onClick={() => void copyNumberingTable()}
                className="rounded-lg border border-[var(--brand)]/40 bg-[var(--brand)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--brand)] hover:bg-[var(--brand)]/20 disabled:opacity-40"
              >
                复制编号对照表
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <select
                value={filterSubject}
                onChange={(e) => { setFilterSubject(e.target.value); setFilterUnit(''); }}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1.5"
              >
                <option value="">全部学科 ({cues.length})</option>
                {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={filterUnit}
                onChange={(e) => setFilterUnit(e.target.value)}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1.5"
              >
                <option value="">全部单元</option>
                {units.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选 CUE 题干或单元…"
              className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs"
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
              <span>当前共 {filteredCues.length} 条 CUE（编号 #1–#{filteredCues.length}）</span>
              <button
                type="button"
                onClick={() => setShowNumberList((v) => !v)}
                className="text-[var(--brand)] hover:underline"
              >
                {showNumberList ? '收起' : '展开'}
              </button>
            </div>
            {showNumberList && (
              <div className="max-h-72 flex-1 space-y-1 overflow-y-auto pr-1 text-xs lg:max-h-none">
                {filteredCues.length === 0 ? (
                  <p className="py-6 text-center text-[var(--muted-foreground)]">当前筛选下没有 CUE</p>
                ) : (
                  filteredCues.map((cue, idx) => (
                    <div
                      key={cue.id}
                      className="flex items-start gap-2 rounded-lg border border-[var(--card-border)]/70 bg-[var(--card)] px-2.5 py-1.5"
                    >
                      <span className="mt-0.5 shrink-0 rounded bg-[var(--brand)]/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--brand)]">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-[11px] font-medium leading-4">{cue.prompt}</div>
                        <div className="mt-0.5 truncate text-[10px] text-[var(--muted-foreground)]">
                          {cue.subjectName}{cue.unit ? ` · ${cue.unit}` : ''}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Right Column: Dropzone + AI Controls + Preview Table */}
          <div className="flex min-h-0 flex-col gap-3">
            {/* Dropzone */}
            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${
                dragging
                  ? 'border-[var(--brand)] bg-[var(--brand)]/10'
                  : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--brand)]/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.png,.jpg,.jpeg,.webp,.heic,.heif,.gif,.bmp,.tiff,.tif,.avif,.svg"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <span className="material-icons-round text-3xl text-[var(--brand)]">add_photo_alternate</span>
              <p className="mt-1 text-sm font-semibold">拖入多张图片、点击选择，或直接 ⌘V 粘贴</p>
              <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                按编号命名（如 1.png、02-a.jpg、02-b.jpg、#3.png、cue4.jpg）会自动秒配，零 AI 消耗；未命名图片可点下方 AI 归类。
              </p>
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {models.length > 0 && (
                  <select
                    value={selectedModelKey}
                    disabled={aiMatching || importing}
                    onChange={(e) => setSelectedModelKey(e.target.value)}
                    className="max-w-52 truncate rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px]"
                  >
                    {models.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={aiMatching || importing || unmatchedCount === 0 || !models.length}
                  onClick={() => void runAiMatching(true)}
                  className="rounded-lg bg-violet-600 px-3 py-1.5 font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
                >
                  {aiMatching ? 'AI 匹配中…' : `✨ AI 智能匹配未归类 (${unmatchedCount})`}
                </button>
                {items.length > 0 && (
                  <button
                    type="button"
                    disabled={aiMatching || importing}
                    onClick={rematchAllByRules}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1.5 font-medium hover:border-[var(--brand)] disabled:opacity-40"
                  >
                    按当前编号重配
                  </button>
                )}
              </div>
              {items.length > 0 && (
                <button
                  type="button"
                  disabled={aiMatching || importing}
                  onClick={() => {
                    for (const u of previewUrlsRef.current) URL.revokeObjectURL(u);
                    previewUrlsRef.current = [];
                    setItems([]);
                    setNotice('');
                    setError('');
                  }}
                  className="text-[11px] text-[var(--muted-foreground)] hover:text-rose-500 disabled:opacity-40"
                >
                  清空队列
                </button>
              )}
            </div>

            {aiProgressText && (
              <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-700 dark:text-violet-300">
                {aiProgressText}
              </div>
            )}
            {importing && (
              <div className="space-y-1 rounded-xl border border-[var(--brand)]/30 bg-[var(--brand)]/10 px-3 py-2 text-xs">
                <div className="flex justify-between font-medium">
                  <span>正在批量写入图片到对应 CUE…</span>
                  <span className="tabular-nums">{importProgress.done} / {importProgress.total}</span>
                </div>
                <progress max={Math.max(1, importProgress.total)} value={importProgress.done} className="block h-2 w-full accent-[var(--brand)]" />
              </div>
            )}
            {notice && <p role="status" className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">{notice}</p>}
            {error && <p role="alert" className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">{error}</p>}

            {/* Preview List */}
            <div className="min-h-[180px] flex-1 space-y-2 overflow-y-auto pr-1">
              {items.length === 0 ? (
                <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-[var(--card-border)] p-8 text-xs text-[var(--muted-foreground)]">
                  暂未添加图片。先在左侧筛选目标科目/单元，再将图片拖入上方区域即可自动按编号归类。
                </div>
              ) : (
                items.map((item) => {
                  const matchedIdx = item.matchedCueId ? cueIndexById.get(item.matchedCueId) : undefined;
                  const badgeClass =
                    item.importStatus === 'done'
                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : item.importStatus === 'error'
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
                        : item.matchSource === 'number' || item.matchSource === 'id'
                          ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : item.matchSource === 'ai-vision' || item.matchSource === 'ai-text'
                            ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                            : item.matchSource === 'manual' || item.matchSource === 'keyword'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300';

                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs sm:flex-nowrap"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-14 w-14 shrink-0 rounded-lg border border-[var(--card-border)] object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-semibold">{item.file.name}</span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">{formatFileSize(item.file.size)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                            {item.importStatus === 'done'
                              ? '✓ 已导入'
                              : item.importStatus === 'importing'
                                ? '导入中…'
                                : item.importStatus === 'error'
                                  ? `失败：${item.importError || '错误'}`
                                  : matchedIdx
                                    ? `#${matchedIdx} · ${item.matchNote}`
                                    : item.matchNote}
                          </span>
                        </div>
                        <select
                          disabled={importing || item.importStatus === 'done'}
                          value={item.matchedCueId}
                          onChange={(e) => {
                            const nextCueId = e.target.value;
                            const nextNum = nextCueId ? cueIndexById.get(nextCueId) : undefined;
                            setItems((prev) =>
                              prev.map((it) =>
                                it.id === item.id
                                  ? {
                                      ...it,
                                      matchedCueId: nextCueId,
                                      matchSource: nextCueId ? 'manual' : 'none',
                                      matchNote: nextNum ? `手动指定 #${nextNum}` : '跳过不导入',
                                    }
                                  : it,
                              ),
                            );
                          }}
                          className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px]"
                        >
                          <option value="">— 跳过 / 不导入 —</option>
                          {filteredCues.map((cue, idx) => (
                            <option key={cue.id} value={cue.id}>
                              #{idx + 1} [{cue.subjectName}{cue.unit ? ` / ${cue.unit}` : ''}] {cue.prompt.replace(/\s+/g, ' ').slice(0, 68)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => setItems((prev) => prev.filter((it) => it.id !== item.id))}
                        aria-label="移除该图片"
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-black/5 hover:text-rose-500 dark:hover:bg-white/10 disabled:opacity-40"
                      >
                        <span className="material-icons-round text-base">delete_outline</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] bg-[var(--background)] px-5 py-3.5 text-xs">
          <div className="text-[var(--muted-foreground)]">
            待导入 <strong className="text-[var(--foreground)]">{matchedReadyCount}</strong> 张 · 未匹配 {unmatchedCount} 张{doneCount > 0 ? ` · 已完成 ${doneCount} 张` : ''}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="rounded-xl border border-[var(--card-border)] px-4 py-2 font-semibold hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={importing || aiMatching || matchedReadyCount === 0}
              onClick={() => void runBatchImport()}
              className="rounded-xl bg-[var(--brand)] px-5 py-2 font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-40 dark:text-[#202124]"
            >
              {importing ? `导入中 (${importProgress.done}/${importProgress.total})…` : `一键导入 ${matchedReadyCount} 张图片`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
