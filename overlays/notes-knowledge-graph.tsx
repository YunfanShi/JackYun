'use client';

import { useMemo } from 'react';

export interface GraphNoteItem {
  filename: string;
  title: string;
  tags: string[];
  links: string[];
}

interface Props {
  notes: GraphNoteItem[];
  activeFile: string;
  onSelectNote: (filename: string) => void;
  onClose: () => void;
  isEn?: boolean;
}

export default function NotesKnowledgeGraph({ notes, activeFile, onSelectNote, onClose, isEn = false }: Props) {
  const { nodes, edges } = useMemo(() => {
    const visible = notes.slice(0, 48);
    const byKey = new Map<string, GraphNoteItem>();
    for (const n of visible) {
      byKey.set(n.filename.toLowerCase(), n);
      byKey.set(n.filename.replace(/\.md$/i, '').toLowerCase(), n);
      byKey.set(n.title.toLowerCase(), n);
    }

    const cx = 360;
    const cy = 230;
    const radius = Math.min(185, 85 + visible.length * 4);
    const computedNodes = visible.map((n, idx) => {
      const angle = (idx / Math.max(1, visible.length)) * Math.PI * 2 - Math.PI / 2;
      const r = n.filename === activeFile ? 0 : radius * (0.72 + ((idx % 3) * 0.14));
      return {
        ...n,
        x: Math.round(cx + Math.cos(angle) * r),
        y: Math.round(cy + Math.sin(angle) * r),
      };
    });

    const nodeMap = new Map(computedNodes.map((n) => [n.filename, n]));
    const computedEdges: Array<{ from: string; to: string; kind: 'wiki' | 'tag' }> = [];
    const seen = new Set<string>();

    for (const n of computedNodes) {
      for (const rawLink of n.links || []) {
        const clean = rawLink.replace(/^\[\[|\]\]$/g, '').split('|')[0].trim().toLowerCase();
        const target = byKey.get(clean);
        if (target && target.filename !== n.filename && nodeMap.has(target.filename)) {
          const key = [n.filename, target.filename].sort().join('::');
          if (!seen.has(key)) {
            seen.add(key);
            computedEdges.push({ from: n.filename, to: target.filename, kind: 'wiki' });
          }
        }
      }
    }

    // Also link notes sharing the same #tag (lightweight dashed edges)
    for (let i = 0; i < computedNodes.length; i += 1) {
      for (let j = i + 1; j < computedNodes.length; j += 1) {
        const a = computedNodes[i];
        const b = computedNodes[j];
        const shared = (a.tags || []).some((t) => (b.tags || []).includes(t));
        if (shared) {
          const key = [a.filename, b.filename].sort().join('::');
          if (!seen.has(key)) {
            seen.add(key);
            computedEdges.push({ from: a.filename, to: b.filename, kind: 'tag' });
          }
        }
      }
    }

    return { nodes: computedNodes, edges: computedEdges };
  }, [notes, activeFile]);

  const nodeByFile = useMemo(() => new Map(nodes.map((n) => [n.filename, n])), [nodes]);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div className="flex w-full max-w-[820px] flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card-elevated)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--card-border)] px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-[var(--foreground)]">
              {isEn ? 'Knowledge Graph (Obsidian View)' : '知识关联图谱（双向链接 & 标签网络）'}
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              {isEn
                ? `${nodes.length} notes · ${edges.length} connections (solid = [[wiki-link]], dashed = shared #tag)`
                : `${nodes.length} 篇笔记 · ${edges.length} 条关联（实线 = [[双向链接]]，虚线 = 共同 #标签）`}
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/10">
            ✕
          </button>
        </div>

        <div className="relative bg-[var(--background)] p-3">
          <svg viewBox="0 0 720 460" className="h-[440px] w-full select-none">
            {edges.map((e, idx) => {
              const a = nodeByFile.get(e.from);
              const b = nodeByFile.get(e.to);
              if (!a || !b) return null;
              const touchesActive = e.from === activeFile || e.to === activeFile;
              return (
                <line
                  key={idx}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={touchesActive ? '#60a5fa' : 'currentColor'}
                  strokeOpacity={e.kind === 'wiki' ? (touchesActive ? 0.85 : 0.35) : 0.16}
                  strokeWidth={e.kind === 'wiki' ? (touchesActive ? 2 : 1.3) : 1}
                  strokeDasharray={e.kind === 'tag' ? '4 4' : undefined}
                />
              );
            })}
            {nodes.map((n) => {
              const isActive = n.filename === activeFile;
              return (
                <g
                  key={n.filename}
                  transform={`translate(${n.x}, ${n.y})`}
                  onClick={() => {
                    onSelectNote(n.filename);
                    onClose();
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <circle
                    r={isActive ? 11 : 7}
                    fill={isActive ? '#3b82f6' : '#6366f1'}
                    fillOpacity={isActive ? 1 : 0.78}
                    stroke="#ffffff"
                    strokeOpacity={isActive ? 0.9 : 0.3}
                    strokeWidth={isActive ? 2 : 1}
                  />
                  <text
                    y={isActive ? 23 : 18}
                    textAnchor="middle"
                    fill="currentColor"
                    fontSize={isActive ? 11.5 : 10}
                    fontWeight={isActive ? 700 : 500}
                    opacity={isActive ? 1 : 0.78}
                  >
                    {n.title.slice(0, 14)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}
