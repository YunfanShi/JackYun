'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { extractPdfText, extractPdfTextAsync } = require('./kb-store.cjs');
let mammoth = null;
try { mammoth = require('mammoth'); } catch {}
let XLSX = null;
try { XLSX = require('xlsx'); } catch {}

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB raw binary upload limit
const DEFAULT_MAX_CHARS = 64_000;

/**
 * Pure Node.js PKZIP entry reader (supports Stored method 0 & Deflate method 8)
 * Reads Central Directory from end of buffer so data descriptors (flags bit 3) work reliably.
 */
function readZipEntries(buffer) {
  const entries = new Map();
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('文件不是有效的 ZIP/Office 容器');
  }
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('未找到 ZIP 目录尾记录，文件可能已损坏');
  }
  const cdCount = buffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < cdCount && cdOffset + 46 <= buffer.length; i += 1) {
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cdOffset + 10);
    const compSize = buffer.readUInt32LE(cdOffset + 20);
    const nameLen = buffer.readUInt16LE(cdOffset + 28);
    const extraLen = buffer.readUInt16LE(cdOffset + 30);
    const commentLen = buffer.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buffer.readUInt32LE(cdOffset + 42);
    const name = buffer.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) continue;

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    try {
      if (method === 0) {
        entries.set(name, rawSlice);
      } else if (method === 8) {
        entries.set(name, zlib.inflateRawSync(rawSlice, { maxOutputLength: 32 * 1024 * 1024 }));
      }
    } catch {
      // Skip corrupt individual entry
    }
  }
  return entries;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const cp = parseInt(h, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : '';
    });
}

function extractDocxText(buffer) {
  const entries = readZipEntries(buffer);
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) throw new Error('DOCX 中未找到 word/document.xml');
  const xml = docBuf.toString('utf8');
  const paragraphs = [];
  const pMatches = xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi);
  for (const pm of pMatches) {
    const pXml = pm[1].replace(/<w:tab\b[^>]*\/>/gi, '\t').replace(/<w:br\b[^>]*\/>/gi, '\n');
    const runs = [...pXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi)].map((m) => decodeXmlEntities(m[1]));
    const line = runs.join('').trim();
    if (line) paragraphs.push(line);
  }
  return { text: paragraphs.join('\n\n'), pages: Math.max(1, Math.ceil(paragraphs.length / 25)) };
}

function extractPptxText(buffer) {
  const entries = readZipEntries(buffer);
  const slideNames = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });
  if (slideNames.length === 0) throw new Error('PPTX 中未找到幻灯片内容');
  const slides = [];
  for (let idx = 0; idx < slideNames.length; idx += 1) {
    const xml = entries.get(slideNames[idx]).toString('utf8');
    const texts = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)]
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter(Boolean);
    if (texts.length > 0) {
      slides.push(`--- Slide ${idx + 1} ---\n${texts.join('\n')}`);
    }
  }
  return { text: slides.join('\n\n'), pages: slideNames.length };
}

function extractXlsxText(buffer) {
  if (XLSX) {
    try {
      const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
      const names = Array.isArray(wb.SheetNames) ? wb.SheetNames : [];
      if (names.length > 0) {
        const sheetsOut = [];
        for (const sheetName of names) {
          const sheet = wb.Sheets[sheetName];
          if (!sheet) continue;
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
          const lines = [];
          for (const r of rows) {
            if (!Array.isArray(r)) continue;
            const cells = r.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
            if (cells.some(Boolean)) lines.push(cells.join(' | '));
            if (lines.length >= 400) break;
          }
          if (lines.length > 0) sheetsOut.push(`--- ${sheetName} ---\n${lines.join('\n')}`);
        }
        if (sheetsOut.length > 0) return { text: sheetsOut.join('\n\n'), pages: names.length };
      }
    } catch {
      // Fall back to lightweight ZIP XML parser for minimal or non-standard workbooks
    }
  }
  const entries = readZipEntries(buffer);
  const sharedStrings = [];
  const ssBuf = entries.get('xl/sharedStrings.xml');
  if (ssBuf) {
    const ssXml = ssBuf.toString('utf8');
    for (const si of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
      const parts = [...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(parts.join(''));
    }
  }
  const sheetNames = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });
  if (sheetNames.length === 0) throw new Error('XLSX 中未找到工作表');
  const sheetsOut = [];
  for (let idx = 0; idx < sheetNames.length; idx += 1) {
    const xml = entries.get(sheetNames[idx]).toString('utf8');
    const rows = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const cells = [];
      for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const attrs = cellMatch[1] || '';
        const body = cellMatch[2] || '';
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch ? typeMatch[1] : '';
        if (cellType === 'inlineStr') {
          const val = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => decodeXmlEntities(m[1])).join('');
          cells.push(val.replace(/\s+/g, ' ').trim());
        } else {
          const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
          if (!vMatch) {
            cells.push('');
          } else if (cellType === 's') {
            const si = Number(vMatch[1]);
            cells.push(String(sharedStrings[si] ?? '').replace(/\s+/g, ' ').trim());
          } else {
            cells.push(decodeXmlEntities(vMatch[1]).trim());
          }
        }
      }
      if (cells.some(Boolean)) rows.push(cells.join(' | '));
      if (rows.length >= 300) break;
    }
    if (rows.length > 0) {
      sheetsOut.push(`--- Sheet ${idx + 1} ---\n${rows.join('\n')}`);
    }
  }
  return { text: sheetsOut.join('\n\n'), pages: sheetNames.length };
}

function extractViaMacTextutil(buffer, ext) {
  if (process.platform !== 'darwin') return null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-parse-'));
  const tmpFile = path.join(tmpDir, `input${ext}`);
  try {
    fs.writeFileSync(tmpFile, buffer);
    const res = spawnSync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', tmpFile], {
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (res.status === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
      return res.stdout.trim();
    }
    return null;
  } catch {
    return null;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function extractViaMacTextutilAsync(buffer, ext) {
  if (process.platform !== 'darwin') return null;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'jy-parse-'));
  const tmpFile = path.join(tmpDir, `input${ext}`);
  try {
    await fs.promises.writeFile(tmpFile, buffer);
    const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', tmpFile], {
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return typeof stdout === 'string' && stdout.trim() ? stdout.trim() : null;
  } catch {
    return null;
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function stripHtmlTags(html) {
  return decodeXmlEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/?(p|div|br|li|tr|h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
}

function parseUploadedFile({ filename = 'document.txt', mimeType = '', base64Content = '', maxChars = DEFAULT_MAX_CHARS }) {
  const safeName = path.basename(String(filename || 'document.txt')).slice(0, 160);
  const ext = path.extname(safeName).toLowerCase();
  const limitChars = Math.max(1000, Math.min(80_000, Number(maxChars) || DEFAULT_MAX_CHARS));

  if (!base64Content || typeof base64Content !== 'string') {
    return { ok: false, filename: safeName, error: '文件内容为空' };
  }
  const buffer = Buffer.from(base64Content, 'base64');
  if (buffer.length === 0) {
    return { ok: false, filename: safeName, error: '文件为空（0 字节）' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, filename: safeName, error: `文件超过 100 MB 解析上限（当前 ${(buffer.length / (1024 * 1024)).toFixed(1)} MB）` };
  }

  let extracted = '';
  let pages = 1;
  let kind = 'text';

  try {
    if (ext === '.pdf' || mimeType === 'application/pdf') {
      kind = 'pdf';
      const pdfRes = extractPdfText(buffer);
      if (!pdfRes.ok) {
        return { ok: false, filename: safeName, kind, error: pdfRes.error || 'PDF 解析失败' };
      }
      extracted = pdfRes.text || '';
      pages = pdfRes.pages || 1;
    } else if (ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      kind = 'docx';
      const res = extractDocxText(buffer);
      extracted = res.text;
      pages = res.pages;
    } else if (ext === '.pptx' || mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
      kind = 'pptx';
      const res = extractPptxText(buffer);
      extracted = res.text;
      pages = res.pages;
    } else if (ext === '.xlsx' || ext === '.xls' || mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || mimeType === 'application/vnd.ms-excel') {
      kind = ext.slice(1) || 'xlsx';
      const res = extractXlsxText(buffer);
      extracted = res.text;
      pages = res.pages;
    } else if (ext === '.ipynb') {
      kind = 'ipynb';
      const nb = JSON.parse(buffer.toString('utf8'));
      const cells = Array.isArray(nb?.cells) ? nb.cells : [];
      extracted = cells
        .map((c, idx) => {
          const src = Array.isArray(c?.source) ? c.source.join('') : String(c?.source || '');
          const cellType = String(c?.cell_type || 'code');
          return `[Cell ${idx + 1} · ${cellType}]\n${src.trim()}`;
        })
        .filter(Boolean)
        .join('\n\n');
      pages = Math.max(1, cells.length);
    } else if (ext === '.odt' || ext === '.ods' || ext === '.odp') {
      kind = ext.slice(1);
      const entries = readZipEntries(buffer);
      const xmlBuf = entries.get('content.xml');
      if (!xmlBuf) throw new Error(`无效的 ${ext.toUpperCase()} 文档`);
      extracted = stripHtmlTags(xmlBuf.toString('utf8'));
    } else if (ext === '.epub') {
      kind = 'epub';
      const entries = readZipEntries(buffer);
      const htmlEntries = Array.from(entries.entries())
        .filter(([name]) => /\.(xhtml|html|htm)$/i.test(name))
        .sort(([a], [b]) => a.localeCompare(b));
      extracted = htmlEntries.map(([, buf]) => stripHtmlTags(buf.toString('utf8'))).filter(Boolean).join('\n\n');
      pages = Math.max(1, htmlEntries.length);
    } else if (ext === '.rtf' || ext === '.doc') {
      kind = ext.slice(1);
      const txt = extractViaMacTextutil(buffer, ext);
      if (!txt) return { ok: false, filename: safeName, kind, error: `无法解析 ${ext.toUpperCase()} 文档，请转换为 DOCX 或 PDF 后重试` };
      extracted = txt;
    } else if (ext === '.html' || ext === '.htm' || mimeType === 'text/html') {
      kind = 'html';
      extracted = stripHtmlTags(buffer.toString('utf8'));
    } else {
      kind = 'text';
      extracted = buffer.toString('utf8');
    }
  } catch (err) {
    return {
      ok: false,
      filename: safeName,
      kind,
      error: err instanceof Error ? err.message : '文档解析失败',
    };
  }

  const trimmed = String(extracted || '').trim();
  if (!trimmed) {
    return { ok: false, filename: safeName, kind, error: '未在文件中提取到可用文本内容' };
  }

  const originalChars = trimmed.length;
  const truncated = originalChars > limitChars;
  const text = truncated ? trimmed.slice(0, limitChars) : trimmed;

  return {
    ok: true,
    filename: safeName,
    kind,
    pages,
    sizeBytes: buffer.length,
    text,
    originalChars,
    includedChars: text.length,
    truncated,
  };
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 160 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('上传文件超过 160 MB 传输上限'));
        request.destroy();
        return;
      }
      chunks.push(c);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

async function parseUploadedFileAsync({ filename = 'document.txt', mimeType = '', base64Content = '', maxChars = DEFAULT_MAX_CHARS }) {
  const safeName = path.basename(String(filename || 'document.txt')).slice(0, 160);
  const ext = path.extname(safeName).toLowerCase();
  const limitChars = Math.max(1000, Math.min(80_000, Number(maxChars) || DEFAULT_MAX_CHARS));
  if (!base64Content || typeof base64Content !== 'string') {
    return { ok: false, filename: safeName, error: '文件内容为空' };
  }
  const buffer = Buffer.from(base64Content, 'base64');
  if (buffer.length === 0) {
    return { ok: false, filename: safeName, error: '文件为空（0 字节）' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, filename: safeName, error: `文件超过 100 MB 解析上限（当前 ${(buffer.length / (1024 * 1024)).toFixed(1)} MB）` };
  }
  if (ext === '.pdf' || mimeType === 'application/pdf') {
    try {
      const pdfRes = await extractPdfTextAsync(buffer);
      if (!pdfRes.ok) {
        return { ok: false, filename: safeName, kind: 'pdf', error: pdfRes.error || 'PDF 解析失败' };
      }
      const trimmed = String(pdfRes.text || '').trim();
      const originalChars = trimmed.length;
      const truncated = originalChars > limitChars;
      const text = truncated ? trimmed.slice(0, limitChars) : trimmed;
      return { ok: true, filename: safeName, kind: 'pdf', pages: pdfRes.pages || 1, sizeBytes: buffer.length, text, originalChars, includedChars: text.length, truncated };
    } catch (err) {
      return { ok: false, filename: safeName, kind: 'pdf', error: err instanceof Error ? err.message : 'PDF 解析失败' };
    }
  }
  if ((ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') && mammoth) {
    try {
      const res = await mammoth.extractRawText({ buffer });
      const trimmed = String(res?.value || '').trim();
      if (trimmed) {
        const originalChars = trimmed.length;
        const truncated = originalChars > limitChars;
        const text = truncated ? trimmed.slice(0, limitChars) : trimmed;
        return { ok: true, filename: safeName, kind: 'docx', pages: Math.max(1, Math.ceil(trimmed.length / 1800)), sizeBytes: buffer.length, text, originalChars, includedChars: text.length, truncated };
      }
    } catch {}
  }
  if (ext === '.rtf' || ext === '.doc') {
    const kind = ext.slice(1);
    const txt = await extractViaMacTextutilAsync(buffer, ext);
    if (!txt) {
      return { ok: false, filename: safeName, kind, error: `无法解析 ${ext.toUpperCase()} 文档，请转换为 DOCX 或 PDF 后重试` };
    }
    const trimmed = String(txt).trim();
    const originalChars = trimmed.length;
    const truncated = originalChars > limitChars;
    const text = truncated ? trimmed.slice(0, limitChars) : trimmed;
    return { ok: true, filename: safeName, kind, pages: 1, sizeBytes: buffer.length, text, originalChars, includedChars: text.length, truncated };
  }
  return parseUploadedFile({ filename, mimeType, base64Content, maxChars });
}

function handleLocalAiParseFileRoute(request, response) {
  if (request.method !== 'POST') {
    return sendJson(response, 405, { error: 'Method Not Allowed' });
  }
  void (async () => {
    try {
      const body = await readJsonBody(request);
      const parsed = await parseUploadedFileAsync({
        filename: body.filename,
        mimeType: body.mimeType,
        base64Content: body.base64Content,
        maxChars: body.maxChars,
      });
      return sendJson(response, parsed.ok ? 200 : 422, { result: parsed, ...(parsed.ok ? {} : { error: parsed.error }) });
    } catch (err) {
      return sendJson(response, 400, { error: err instanceof Error ? err.message : '文件解析失败' });
    }
  })();
}

module.exports = {
  parseUploadedFile,
  parseUploadedFileAsync,
  extractDocxText,
  extractPptxText,
  extractXlsxText,
  handleLocalAiParseFileRoute,
};
