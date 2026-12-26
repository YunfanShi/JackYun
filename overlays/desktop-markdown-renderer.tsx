'use client';

import React, { createContext, useContext, useEffect, useId, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkEmoji from 'remark-emoji';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.min.css';
import { useLanguage } from '@/components/language-provider';
import DesktopInteractiveViz from './desktop-interactive-viz';
import { DesktopInteractiveQuiz, DesktopMermaidDiagram } from './desktop-interactive-labs-ext';

const MarkdownStreamingContext = createContext(false);

interface DesktopMarkdownRendererProps {
  content: string;
  streaming?: boolean;
  className?: string;
}

const customSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'mark',
    'math', 'semantics', 'annotation', 'mrow', 'mi', 'mn', 'mo', 'mfrac', 'msqrt',
    'msup', 'msub', 'msubsup', 'mover', 'munder', 'munderover', 'mtable', 'mtr', 'mtd',
    'mpadded', 'mtext', 'mspace', 'mstyle', 'merror', 'mphantom', 'mroot', 'menclose',
    'svg', 'path', 'line', 'rect', 'g', 'polygon', 'circle',
  ],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] || []), 'className', 'style', 'encoding', 'ariaHidden', 'focusable'],
    code: [...(defaultSchema.attributes?.code || []), 'className'],
    span: [...(defaultSchema.attributes?.span || []), 'className', 'style'],
    div: [...(defaultSchema.attributes?.div || []), 'className', 'style'],
    pre: [...(defaultSchema.attributes?.pre || []), 'className'],
    math: [...(defaultSchema.attributes?.math || []), 'xmlns', 'display'],
    annotation: [...(defaultSchema.attributes?.annotation || []), 'encoding'],
    svg: ['xmlns', 'width', 'height', 'viewBox', 'preserveAspectRatio', 'className', 'style'],
    path: ['d', 'fill', 'stroke', 'strokeWidth'],
    line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'strokeWidth'],
    rect: ['x', 'y', 'width', 'height', 'fill', 'stroke', 'rx', 'ry'],
    g: ['transform', 'fill', 'stroke'],
  },
};

function transformOutsideInlineCode(segment: string): string {
  // Split by inline code spans (`...`) so code examples like `\alpha` or `\(x\)` stay untouched.
  const parts = segment.split(/(`+[^`]*`+)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
        .replace(/==([^=\n]{1,240})==/g, '<mark class="rounded bg-amber-300/35 px-1 py-0.5 text-inherit dark:bg-amber-400/25">$1</mark>')
        .replace(/\[\[([^\]\n]{1,80})\]\]/g, '<span class="inline-flex items-center rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[0.9em] font-medium text-sky-600 dark:text-sky-400">$1</span>');
    })
    .join('');
}

/**
 * Normalizes LLM LaTeX delimiters (`\[...\]`, `\(...\)`) into remark-math `$...$` / `$$...$$`
 * strictly outside fenced code blocks and inline code spans.
 */
export function normalizeLatexDelimiters(raw: string): string {
  if (!raw) return '';
  const lines = String(raw).split('\n');
  const chunks: string[] = [];
  let plainBuf: string[] = [];
  let fenceChar: string | null = null;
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

function extractReactText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractReactText).join('');
  if (React.isValidElement(node)) {
    return extractReactText((node.props as { children?: React.ReactNode })?.children);
  }
  return '';
}

const PREVIEW_RUNTIME_SHIM = `<script>(function(){
  function makeMemStorage(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};},key:function(i){return Object.keys(m)[i]||null;},get length(){return Object.keys(m).length;}};}
  try{void window.localStorage;}catch(e){try{Object.defineProperty(window,'localStorage',{value:makeMemStorage(),configurable:true});}catch(_){}}
  try{void window.sessionStorage;}catch(e){try{Object.defineProperty(window,'sessionStorage',{value:makeMemStorage(),configurable:true});}catch(_){}}
  var shown=[];
  function showErr(msg){
    if(!msg)return;
    shown.push(String(msg));
    if(shown.length>5)shown=shown.slice(-5);
    function mount(){
      var root=document.body||document.documentElement;
      if(!root)return;
      var el=document.getElementById('__jy_preview_err');
      if(!el){
        el=document.createElement('div');
        el.id='__jy_preview_err';
        el.style.cssText='position:fixed;left:10px;right:10px;bottom:10px;z-index:2147483647;background:rgba(24,24,27,0.94);color:#fecaca;border:1px solid rgba(248,113,113,0.45);border-radius:10px;padding:8px 12px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;max-height:120px;overflow:auto;box-shadow:0 8px 24px rgba(0,0,0,0.35);';
        root.appendChild(el);
      }
      el.textContent='JS 运行错误：'+shown.join(' | ');
    }
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});
    else mount();
  }
  window.addEventListener('error',function(ev){showErr((ev.message||'Script error')+(ev.lineno?' (行 '+ev.lineno+')':''));});
  window.addEventListener('unhandledrejection',function(ev){var r=ev.reason;showErr(r&&r.message?r.message:String(r||'Unhandled promise rejection'));});
  function postHeight(){
    try{
      var h=Math.max(document.body?document.body.scrollHeight:0,document.documentElement?document.documentElement.scrollHeight:0);
      if(h>40&&window.parent){window.parent.postMessage({__jyVizHeight:h,__jyVizId:window.__JY_VIZ_ID||''},'*');}
    }catch(_){}
  }
  window.addEventListener('load',function(){postHeight();setTimeout(postHeight,150);});
  if(typeof ResizeObserver!=='undefined'){try{new ResizeObserver(postHeight).observe(document.documentElement);}catch(_){}}
})();<\/script>`;

export function detectIncompleteHtml(rawCode: string, language: string): boolean {
  const trimmed = rawCode.trim();
  if (!trimmed || language === 'svg' || trimmed.startsWith('<svg')) return false;
  const openScripts = (trimmed.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (trimmed.match(/<\/script\s*>/gi) || []).length;
  if (openScripts > closeScripts) return true;
  if (/<!doctype\s+html|<html\b/i.test(trimmed) && !/<\/html\s*>/i.test(trimmed) && !/<\/body\s*>/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function buildSafeHtmlPreviewSrcDoc(rawCode: string, language: string, vizId = '', darkFrame = false): string {
  const trimmed = rawCode.trim();
  if (!trimmed) return '';
  const idShim = vizId ? `<script>window.__JY_VIZ_ID=${JSON.stringify(vizId)};<\/script>` : '';
  const fullShim = `${idShim}${PREVIEW_RUNTIME_SHIM}`;
  const bgColor = darkFrame ? '#0d1017' : '#ffffff';
  const fgColor = darkFrame ? '#f4f4f5' : '#111827';
  if (language === 'svg' || trimmed.startsWith('<svg')) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8">${fullShim}<style>html,body{margin:0;padding:16px;min-height:100vh;box-sizing:border-box;display:flex;justify-content:center;align-items:center;background:${bgColor};color:${fgColor};font-family:system-ui,-apple-system,sans-serif;}svg{max-width:100%;height:auto;}</style></head><body>${rawCode}</body></html>`;
  }
  if (/<head\b[^>]*>/i.test(rawCode)) {
    return rawCode.replace(/<head\b[^>]*>/i, (m) => `${m}${fullShim}`);
  }
  if (/<html\b[^>]*>/i.test(rawCode)) {
    return rawCode.replace(/<html\b[^>]*>/i, (m) => `${m}<head><meta charset="utf-8">${fullShim}</head>`);
  }
  if (/<!doctype\s+html/i.test(rawCode)) {
    return `${fullShim}${rawCode}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${fullShim}<style>html,body{margin:0;padding:16px;background:${bgColor};color:${fgColor};font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;}</style></head><body>${rawCode}</body></html>`;
}

const STRUCTURED_VIZ_LANGS = new Set(['jackyun-viz', 'viz', 'interactive-viz']);
const STRUCTURED_QUIZ_LANGS = new Set(['jackyun-quiz', 'quiz', 'interactive-quiz']);
const MERMAID_LANGS = new Set(['mermaid', 'flowchart']);
const AUTO_INLINE_HTML_LANGS = new Set(['interactive', 'interactive-html', 'viz-html', 'html-viz']);

function CodeBlockFrame({ preProps, children }: { preProps: React.HTMLAttributes<HTMLPreElement>; children: React.ReactNode }) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const isStreaming = useContext(MarkdownStreamingContext);
  const vizId = useId();
  const [copied, setCopied] = useState(false);
  const [expandedCanvas, setExpandedCanvas] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [pyRunning, setPyRunning] = useState(false);
  const [pyOutput, setPyOutput] = useState<{ ok?: boolean; stdout?: string; stderr?: string; error?: string; durationMs?: number } | null>(null);

  const codeChild = React.Children.toArray(children).find((el) => React.isValidElement(el)) as React.ReactElement<{ className?: string; children?: React.ReactNode }> | undefined;
  const className = String(codeChild?.props?.className || '');
  const langMatch = className.match(/language-([a-zA-Z0-9_+-]+)/);
  const language = (langMatch ? langMatch[1] : '').toLowerCase();
  const rawCode = useMemo(() => extractReactText(children).replace(/\n$/, ''), [children]);

  const isStructuredViz = STRUCTURED_VIZ_LANGS.has(language);
  const isStructuredQuiz = STRUCTURED_QUIZ_LANGS.has(language);
  const isMermaid = MERMAID_LANGS.has(language);
  const isAutoInlineHtml = AUTO_INLINE_HTML_LANGS.has(language);
  const [previewMode, setPreviewMode] = useState(isAutoInlineHtml);
  const [iframeHeight, setIframeHeight] = useState(isAutoInlineHtml ? 380 : 480);

  useEffect(() => {
    if (!isAutoInlineHtml) return;
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data as { __jyVizHeight?: number; __jyVizId?: string } | null;
      if (d && d.__jyVizId === vizId && typeof d.__jyVizHeight === 'number' && Number.isFinite(d.__jyVizHeight)) {
        setIframeHeight(Math.max(240, Math.min(680, Math.ceil(d.__jyVizHeight) + 12)));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [isAutoInlineHtml, vizId]);

  const canLivePreview = useMemo(() => {
    if (isAutoInlineHtml || ['html', 'htm', 'svg'].includes(language)) return true;
    const trimmed = rawCode.trim();
    return !language && (trimmed.startsWith('<svg') || trimmed.startsWith('<!DOCTYPE html') || trimmed.startsWith('<html'));
  }, [isAutoInlineHtml, language, rawCode]);

  const canRunPython = useMemo(
    () => process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && ['python', 'py', 'python3'].includes(language) && rawCode.trim().length > 0,
    [language, rawCode],
  );

  const possiblyIncomplete = useMemo(
    () => canLivePreview && detectIncompleteHtml(rawCode, language),
    [canLivePreview, rawCode, language],
  );

  const srcDoc = useMemo(() => {
    if (!canLivePreview) return '';
    return buildSafeHtmlPreviewSrcDoc(rawCode, language, vizId, isAutoInlineHtml);
  }, [canLivePreview, language, rawCode, vizId, isAutoInlineHtml]);

  if (isStructuredViz) {
    return <DesktopInteractiveViz rawJson={rawCode} streaming={isStreaming} />;
  }
  if (isStructuredQuiz) {
    return <DesktopInteractiveQuiz rawJson={rawCode} streaming={isStreaming} />;
  }
  if (isMermaid) {
    return <DesktopMermaidDiagram code={rawCode} streaming={isStreaming} />;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleDownloadArtifact = () => {
    try {
      const isSvg = language === 'svg' || rawCode.trim().startsWith('<svg');
      const blob = new Blob([rawCode], { type: isSvg ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jackyun-artifact-${Date.now()}.${isSvg ? 'svg' : 'html'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Ignore download errors
    }
  };

  const handleRunPython = async () => {
    setPyRunning(true);
    setPyOutput(null);
    try {
      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'execute-tool',
          name: 'run_python_calc',
          args: { code: rawCode },
          sandboxMode: 'read-only',
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPyOutput({ ok: false, error: j?.error || 'Python 沙箱执行失败' });
      } else {
        const inner = j?.result?.result ?? j?.result ?? {};
        setPyOutput({
          ok: inner.ok !== false && !inner.error,
          stdout: inner.stdout || '',
          stderr: inner.stderr || '',
          error: inner.error || j?.result?.error || '',
          durationMs: inner.durationMs ?? j?.result?.durationMs,
        });
      }
    } catch (err) {
      setPyOutput({ ok: false, error: err instanceof Error ? err.message : '执行失败' });
    } finally {
      setPyRunning(false);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-zinc-800 bg-[#0d1117] text-zinc-100 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#161b22] px-3 py-1.5 text-[11px] font-medium text-zinc-400">
        <span className="inline-flex items-center gap-1.5 font-mono uppercase tracking-wider text-zinc-300">
          {isAutoInlineHtml && <span className="material-icons-round text-[14px] text-indigo-400">tune</span>}
          {isAutoInlineHtml ? (isEn ? 'Interactive Visualization' : '交互式可视化') : (language || (canLivePreview ? 'html/svg' : 'code'))}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {canRunPython && (
            <button
              type="button"
              disabled={pyRunning}
              onClick={() => void handleRunPython()}
              className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/30 disabled:opacity-50"
            >
              {pyRunning ? (isEn ? 'Running…' : '运行中…') : (isEn ? '▶ Run Python' : '▶ 运行 Python')}
            </button>
          )}
          {canLivePreview && (
            <>
              <button
                type="button"
                onClick={() => setPreviewMode((v) => !v)}
                className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                  previewMode
                    ? 'bg-[#4285F4]/25 text-[#8ab4f8]'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {previewMode ? (isEn ? 'View Source' : '查看源码') : (isEn ? 'Live Preview' : '实时预览')}
              </button>
              {previewMode && (
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {isEn ? 'Reload' : '重新运行'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpandedCanvas(true)}
                className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {isEn ? 'Expand Canvas' : '全屏画布'}
              </button>
              <button
                type="button"
                onClick={handleDownloadArtifact}
                className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {isEn ? 'Download' : '下载'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            {copied ? (isEn ? 'Copied ✓' : '已复制 ✓') : (isEn ? 'Copy Code' : '复制代码')}
          </button>
        </div>
      </div>

      {previewMode && canLivePreview ? (
        isAutoInlineHtml && isStreaming && possiblyIncomplete ? (
          <div className="flex items-center gap-2.5 bg-[#0d1017] px-4 py-6 text-xs text-zinc-300">
            <span className="material-icons-round animate-spin text-[16px] text-indigo-400">autorenew</span>
            <span>{isEn ? 'Generating interactive visualization…' : '正在生成交互式可视化组件…'}</span>
          </div>
        ) : (
          <div className={isAutoInlineHtml ? 'bg-[#0d1017]' : 'bg-white'}>
            {possiblyIncomplete && (
              <div className="border-b border-amber-500/30 bg-amber-950/90 px-3 py-1.5 text-[11px] text-amber-200">
                {isEn
                  ? 'This HTML/JS snippet appears truncated (missing closing tags). Click View Source to inspect or regenerate.'
                  : '检测到 HTML/JS 代码可能未生成完整（缺少结束标签），若画面空白请点击「查看源码」核对或重新生成。'}
              </div>
            )}
            <iframe
              key={reloadNonce}
              title={isAutoInlineHtml ? 'Interactive Visualization' : 'Code Live Preview'}
              sandbox="allow-scripts allow-forms allow-modals allow-downloads"
              srcDoc={srcDoc}
              style={{ height: `${iframeHeight}px` }}
              className={`min-h-[240px] w-full resize-y border-0 ${isAutoInlineHtml ? 'bg-[#0d1017]' : 'bg-white'}`}
            />
          </div>
        )
      ) : (
        <pre
          {...preProps}
          className="!m-0 overflow-x-auto !border-0 !bg-transparent px-3.5 py-3 text-[12.5px] leading-relaxed"
        >
          {children}
        </pre>
      )}

      {pyOutput && (
        <div className="border-t border-white/10 bg-[#090d12] px-3.5 py-2.5 text-[11.5px]">
          <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-400">
            <span className={pyOutput.ok ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
              {pyOutput.ok ? (isEn ? 'Python Sandbox Output' : 'Python 沙箱运行结果') : (isEn ? 'Python Execution Error' : 'Python 运行异常')}
              {pyOutput.durationMs !== undefined ? ` · ${pyOutput.durationMs}ms` : ''}
            </span>
            <button type="button" onClick={() => setPyOutput(null)} className="text-zinc-500 hover:text-zinc-200">
              {isEn ? 'Clear' : '收起'}
            </button>
          </div>
          {pyOutput.stdout && (
            <pre className="!m-0 max-h-48 overflow-auto whitespace-pre-wrap !border-0 !bg-transparent !p-0 font-mono text-xs text-emerald-200">
              {pyOutput.stdout}
            </pre>
          )}
          {(pyOutput.stderr || pyOutput.error) && (
            <pre className="!m-0 mt-1 max-h-40 overflow-auto whitespace-pre-wrap !border-0 !bg-transparent !p-0 font-mono text-xs text-rose-300">
              {pyOutput.error || pyOutput.stderr}
            </pre>
          )}
          {!pyOutput.stdout && !pyOutput.stderr && !pyOutput.error && (
            <div className="font-mono text-xs text-zinc-500">{isEn ? '(No stdout output)' : '（无标准输出，请使用 print() 输出结果）'}</div>
          )}
        </div>
      )}

      {expandedCanvas && canLivePreview && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setExpandedCanvas(false)}
        >
          <div
            className="flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0d1117] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 bg-[#161b22] px-4 py-2.5 text-xs text-zinc-200">
              <span className="font-semibold">
                {isEn ? 'Interactive Artifact Canvas' : '交互式 Artifact 全屏画布'} · {(language || 'html').toUpperCase()}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadArtifact}
                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] hover:bg-white/10"
                >
                  {isEn ? 'Download' : '下载文件'}
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedCanvas(false)}
                  className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold hover:bg-white/20"
                >
                  {isEn ? 'Close' : '关闭'}
                </button>
              </div>
            </div>
            <iframe
              key={`exp-${reloadNonce}`}
              title="Expanded Artifact Canvas"
              sandbox="allow-scripts allow-forms allow-modals allow-downloads"
              srcDoc={srcDoc}
              className="flex-1 w-full border-0 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function MarkdownPre({ children, ...rest }: React.HTMLAttributes<HTMLPreElement>) {
  return <CodeBlockFrame preProps={rest}>{children}</CodeBlockFrame>;
}

function MarkdownCode({ className: codeClass, children, ...rest }: React.HTMLAttributes<HTMLElement>) {
  const isBlock = Boolean(codeClass && /language-|hljs/.test(codeClass));
  if (isBlock) {
    return (
      <code className={`${codeClass || ''} !bg-transparent !p-0 font-mono text-[12.5px]`} {...rest}>
        {children}
      </code>
    );
  }
  return (
    <code
      className="rounded bg-black/8 px-1.5 py-0.5 font-mono text-[12px] text-[var(--foreground)] dark:bg-white/12"
      {...rest}
    >
      {children}
    </code>
  );
}

function MarkdownTable({ children, ...rest }: React.TableHTMLAttributes<HTMLTableElement>) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [copiedTsv, setCopiedTsv] = useState(false);

  const extractRows = (): string[][] => {
    const tbl = tableRef.current;
    if (!tbl) return [];
    const rows: string[][] = [];
    tbl.querySelectorAll('tr').forEach((tr) => {
      const cells: string[] = [];
      tr.querySelectorAll('th, td').forEach((cell) => {
        cells.push((cell.textContent || '').replace(/\s+/g, ' ').trim());
      });
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  };

  const handleCopyTsv = async () => {
    const rows = extractRows();
    if (!rows.length) return;
    const tsv = rows.map((r) => r.map((c) => c.replace(/\t/g, ' ')).join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedTsv(true);
      setTimeout(() => setCopiedTsv(false), 1600);
    } catch {}
  };

  const handleDownloadCsv = () => {
    const rows = extractRows();
    if (!rows.length) return;
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\n');
    try {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jackyun-table-${Date.now()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
  };

  return (
    <div className="group/tbl relative my-2.5 overflow-hidden rounded-xl border border-[var(--card-border)]/70 bg-[var(--foreground)]/[0.02]">
      <div className="flex items-center justify-end gap-1.5 border-b border-[var(--card-border)]/50 bg-[var(--foreground)]/[0.03] px-2.5 py-1 opacity-70 transition-opacity group-hover/tbl:opacity-100">
        <button
          type="button"
          onClick={() => void handleCopyTsv()}
          className="rounded-md px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
        >
          {copiedTsv ? (isEn ? 'Copied!' : '已复制表格') : (isEn ? 'Copy Excel' : '复制表格')}
        </button>
        <button
          type="button"
          onClick={handleDownloadCsv}
          className="rounded-md px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
        >
          {isEn ? 'CSV' : '导出 CSV'}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table ref={tableRef} className="m-0 w-full border-collapse text-left text-[13px]" {...rest}>
          {children}
        </table>
      </div>
    </div>
  );
}

function MarkdownTh({ children, ...rest }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th className="border-b border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs font-semibold" {...rest}>
      {children}
    </th>
  );
}

function MarkdownTd({ children, ...rest }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className="border-b border-[var(--card-border)] px-3 py-2 align-top" {...rest}>
      {children}
    </td>
  );
}

function MarkdownLink({ children, href, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  );
}

const REMARK_PLUGINS = [remarkGfm, remarkMath, remarkEmoji];
const REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeSanitize, customSchema],
  [rehypeKatex, { strict: false, throwOnError: false }],
  [rehypeHighlight, { detect: true, ignoreMissing: true }],
] as never;
const MARKDOWN_COMPONENTS = {
  pre: MarkdownPre,
  code: MarkdownCode,
  table: MarkdownTable,
  th: MarkdownTh,
  td: MarkdownTd,
  a: MarkdownLink,
};

/**
 * Splits normalized Markdown into top-level blocks while keeping fenced code blocks
 * and display math (`$$...$$`) intact so earlier completed blocks can be React.memo'd
 * during streaming (120fps long-message rendering).
 */
function splitMarkdownBlocks(src: string): string[] {
  if (!src) return [];
  const lines = src.split('\n');
  const blocks: string[] = [];
  let buf: string[] = [];
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let inDisplayMath = false;

  const flush = () => {
    const joined = buf.join('\n').trim();
    if (joined) blocks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!fenceChar) {
      const openFence = trimmed.match(/^(`{3,}|~{3,})/);
      if (openFence) {
        fenceChar = openFence[1][0];
        fenceLen = openFence[1].length;
        buf.push(line);
        continue;
      }
      if (trimmed === '$$') {
        inDisplayMath = !inDisplayMath;
        buf.push(line);
        continue;
      }
      if (!inDisplayMath && trimmed === '') {
        flush();
        continue;
      }
      buf.push(line);
    } else {
      buf.push(line);
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  flush();
  return blocks;
}

/**
 * Prevents red KaTeX error flashes on incomplete streaming LaTeX expressions
 * (e.g. an unclosed `$$ \frac{1}{` at the tail of an active stream).
 */
function stabilizeStreamingTail(block: string): string {
  if (!block) return block;
  // Don't touch fenced code blocks
  if (/^\s*(`{3,}|~{3,})/.test(block)) return block;
  // Count unescaped `$$` occurrences
  const ddMatches = block.match(/(?<!\\)\$\$/g) || [];
  if (ddMatches.length % 2 === 1) {
    // Strip the incomplete trailing display-math delimiter so it renders cleanly as plain text until closed
    const idx = block.lastIndexOf('$$');
    if (idx >= 0) {
      return `${block.slice(0, idx)}\n\`${block.slice(idx + 2).trim() || '…'}\``;
    }
  }
  return block;
}

const MemoMarkdownBlock = React.memo(function MemoMarkdownBlock({ block }: { block: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      components={MARKDOWN_COMPONENTS}
    >
      {block}
    </ReactMarkdown>
  );
});

const DesktopMarkdownRenderer = React.memo(function DesktopMarkdownRenderer({
  content,
  streaming = false,
  className = '',
}: DesktopMarkdownRendererProps) {
  const normalized = useMemo(() => normalizeLatexDelimiters(content), [content]);
  const blocks = useMemo(() => splitMarkdownBlocks(normalized), [normalized]);

  if (!normalized && !streaming) return null;

  return (
    <div
      className={`desktop-markdown prose prose-sm max-w-none dark:prose-invert
        prose-headings:mt-3 prose-headings:mb-1.5 prose-headings:font-semibold prose-headings:text-[var(--foreground)]
        prose-p:my-1.5 prose-p:text-[var(--foreground)] prose-p:leading-relaxed
        prose-a:text-[#4285F4] prose-a:no-underline hover:prose-a:underline
        prose-strong:text-[var(--foreground)] prose-strong:font-semibold
        prose-code:before:content-none prose-code:after:content-none
        prose-blockquote:my-2 prose-blockquote:border-l-2 prose-blockquote:border-[#4285F4]/40 prose-blockquote:pl-3 prose-blockquote:text-[var(--muted-text)]
        prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-li:text-[var(--foreground)]
        prose-img:rounded-xl
        [&_.katex]:text-[1.03em] [&_.katex-display]:my-2.5 [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1 ${className}`}
    >
      <MarkdownStreamingContext.Provider value={streaming}>
        {blocks.map((blk, idx) => {
          const isLast = idx === blocks.length - 1;
          const safeBlock = streaming && isLast ? stabilizeStreamingTail(blk) : blk;
          return <MemoMarkdownBlock key={idx} block={safeBlock} />;
        })}
      </MarkdownStreamingContext.Provider>
      {streaming && (
        <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-indigo-400 align-middle" />
      )}
    </div>
  );
});

export default DesktopMarkdownRenderer;
