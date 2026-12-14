'use strict';

/**
 * JackYun Desktop — Hybrid Vector + BM25 RAG Engine
 * - Auto-detects local Ollama embedding models (nomic-embed-text, bge-m3, mxbai-embed-large, etc.)
 * - Zero-dependency 384-dim dense local semantic vectorizer fallback (CJK + EN + code + char 3-grams)
 * - Cosine Similarity + BM25 + Reciprocal Rank Fusion (RRF)
 */

const http = require('node:http');

const LOCAL_VECTOR_DIM = 384;
const LOCAL_VECTOR_MODEL = 'local-semantic-384';
const OLLAMA_PORT = 11434;
const PREFERRED_OLLAMA_EMBED_MODELS = [
  'nomic-embed-text',
  'bge-m3',
  'mxbai-embed-large',
  'snowflake-arctic-embed',
  'qwen3-embedding',
  'bge-large',
  'all-minilm',
];

let cachedOllamaEmbedProbe = { at: 0, online: false, model: '' };

function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function extractRagTokens(text) {
  const normalized = String(text || '').toLowerCase().trim();
  if (!normalized) return [];
  const out = [];
  const words = normalized.match(/[a-z0-9_+#.-]{2,}/g) || [];
  for (const w of words) {
    out.push(w);
    if (w.length >= 5) {
      if (w.endsWith('ing')) out.push(w.slice(0, -3));
      else if (w.endsWith('tion') || w.endsWith('sion')) out.push(w.slice(0, -4));
      else if (w.endsWith('ed') || w.endsWith('es')) out.push(w.slice(0, -2));
      else if (w.endsWith('s')) out.push(w.slice(0, -1));
    }
  }
  const cjkRuns = normalized.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i += 1) {
      out.push(run[i]);
      if (i + 1 < run.length) out.push(run.slice(i, i + 2));
      if (i + 2 < run.length) out.push(run.slice(i, i + 3));
    }
  }
  return out;
}

function computeLocalSemanticVector(text, dim = LOCAL_VECTOR_DIM) {
  const vec = new Float32Array(dim);
  const tokens = extractRagTokens(text);
  if (tokens.length === 0) return vec;

  const tf = new Map();
  for (const tok of tokens) {
    tf.set(tok, (tf.get(tok) || 0) + 1);
  }
  for (const [tok, count] of tf.entries()) {
    const weight = (1 + Math.log(count)) * (tok.length >= 2 ? 1.35 : 0.75);
    const h1 = fnv1a32(tok, 2166136261);
    const h2 = fnv1a32(tok, 1469598103);
    const idx1 = h1 % dim;
    const sign1 = (h2 & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * weight;
    if (tok.length >= 4 && /^[a-z0-9]+$/.test(tok)) {
      for (let i = 0; i <= tok.length - 3; i += 1) {
        const ng = tok.slice(i, i + 3);
        const nh = fnv1a32(ng, 33554467);
        vec[nh % dim] += ((nh & 2) === 0 ? 0.35 : -0.35) * weight;
      }
    }
  }
  let norm = 0;
  for (let i = 0; i < dim; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 1e-8) {
    for (let i = 0; i < dim; i += 1) vec[i] /= norm;
  }
  return vec;
}

function vectorToBuffer(float32Arr) {
  return Buffer.from(float32Arr.buffer, float32Arr.byteOffset, float32Arr.byteLength);
}

function bufferToVector(buf) {
  if (!buf || !(buf instanceof Uint8Array) || buf.byteLength < 4) return null;
  const count = Math.floor(buf.byteLength / 4);
  if (buf.byteOffset % 4 === 0) {
    return new Float32Array(buf.buffer, buf.byteOffset, count);
  }
  const aligned = Buffer.from(buf);
  return new Float32Array(aligned.buffer, aligned.byteOffset, count);
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

function localHttpJson({ method = 'GET', path = '/', port = OLLAMA_PORT, body = null, timeoutMs = 1500 }) {
  return new Promise((resolve) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: 'localhost',
        port,
        path,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
          : undefined,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
              return;
            } catch {}
          }
          resolve(null);
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    if (payload) req.write(payload);
    req.end();
  });
}

async function detectOllamaEmbedModel(force = false) {
  const now = Date.now();
  if (!force && now - cachedOllamaEmbedProbe.at < 60_000) {
    return cachedOllamaEmbedProbe;
  }
  const data = await localHttpJson({ method: 'GET', path: '/api/tags', timeoutMs: 1200 });
  if (!data || !Array.isArray(data.models)) {
    cachedOllamaEmbedProbe = { at: now, online: false, model: '' };
    return cachedOllamaEmbedProbe;
  }
  const models = data.models.map((m) => String(m?.name || ''));
  let picked = '';
  for (const pref of PREFERRED_OLLAMA_EMBED_MODELS) {
    const match = models.find((m) => m.toLowerCase().startsWith(pref));
    if (match) {
      picked = match;
      break;
    }
  }
  if (!picked) {
    picked = models.find((m) => /embed|bge|minilm|e5/i.test(m)) || '';
  }
  cachedOllamaEmbedProbe = { at: now, online: true, model: picked };
  return cachedOllamaEmbedProbe;
}

async function embedWithOllama(texts, model) {
  const data = await localHttpJson({
    method: 'POST',
    path: '/api/embed',
    body: { model, input: texts },
    timeoutMs: 15_000,
  });
  if (data && Array.isArray(data.embeddings) && data.embeddings.length === texts.length) {
    return data.embeddings.map((arr) => Float32Array.from(arr));
  }
  return null;
}

async function embedTexts(texts, options = {}) {
  const list = Array.isArray(texts) ? texts.map((t) => String(t || '').slice(0, 4000)) : [];
  if (list.length === 0) return { vectors: [], model: LOCAL_VECTOR_MODEL, dim: LOCAL_VECTOR_DIM };
  const preferredEngine = String(options.engine || 'auto');
  if (preferredEngine !== 'local') {
    const probe = await detectOllamaEmbedModel(Boolean(options.forceProbe));
    if (probe.online && probe.model) {
      const ollamaVecs = await embedWithOllama(list, probe.model);
      if (ollamaVecs && ollamaVecs.length === list.length && ollamaVecs[0]?.length > 0) {
        return { vectors: ollamaVecs, model: `ollama:${probe.model}`, dim: ollamaVecs[0].length };
      }
    }
  }
  const localVecs = list.map((t) => computeLocalSemanticVector(t, LOCAL_VECTOR_DIM));
  return { vectors: localVecs, model: LOCAL_VECTOR_MODEL, dim: LOCAL_VECTOR_DIM };
}

function computeBm25Scores(rows, queryTokens, qLower) {
  const N = rows.length;
  if (N === 0 || queryTokens.length === 0) return new Map();
  const docTfMaps = new Array(N);
  const docLengths = new Array(N);
  let totalLen = 0;
  for (let i = 0; i < N; i += 1) {
    const dToks = extractRagTokens(`${rows[i].docTitle} ${rows[i].content}`);
    const tfMap = new Map();
    for (const t of dToks) tfMap.set(t, (tfMap.get(t) || 0) + 1);
    docTfMaps[i] = tfMap;
    docLengths[i] = dToks.length;
    totalLen += dToks.length;
  }
  const avgdl = totalLen / Math.max(1, N);
  const df = new Map();
  for (const qTok of queryTokens) {
    let count = 0;
    for (let i = 0; i < N; i += 1) {
      if (docTfMaps[i].has(qTok)) count += 1;
    }
    df.set(qTok, count);
  }
  const k1 = 1.5;
  const b = 0.75;
  const scores = new Map();
  for (let i = 0; i < N; i += 1) {
    const r = rows[i];
    const dl = docLengths[i] || 1;
    const tfMap = docTfMaps[i];
    let bm25 = 0;
    for (const qTok of queryTokens) {
      const tf = tfMap.get(qTok) || 0;
      if (tf === 0) continue;
      const nq = df.get(qTok) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / Math.max(1, avgdl)))));
    }
    const hay = `${r.docTitle} ${r.content}`.toLowerCase();
    if (qLower.length >= 2 && hay.includes(qLower)) bm25 += 4.0;
    scores.set(r.id, bm25);
  }
  return scores;
}

async function embedChunksForDoc(db, docId, options = {}) {
  const rows = db
    .prepare('SELECT id, content FROM kb_chunks WHERE doc_id = ? ORDER BY chunk_index ASC')
    .all(String(docId || ''));
  if (rows.length === 0) return { embedded: 0, model: LOCAL_VECTOR_MODEL, dim: LOCAL_VECTOR_DIM };
  const BATCH = 24;
  let embedded = 0;
  let usedModel = LOCAL_VECTOR_MODEL;
  let usedDim = LOCAL_VECTOR_DIM;
  const updateStmt = db.prepare('UPDATE kb_chunks SET embedding = ?, embedding_model = ?, embedding_dim = ? WHERE id = ?');
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    const { vectors, model, dim } = await embedTexts(slice.map((r) => r.content), options);
    usedModel = model;
    usedDim = dim;
    db.exec('BEGIN');
    try {
      for (let j = 0; j < slice.length; j += 1) {
        updateStmt.run(vectorToBuffer(vectors[j]), model, dim, slice[j].id);
        embedded += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return { embedded, model: usedModel, dim: usedDim };
}

async function embedAllChunks(db, { force = false } = {}) {
  const probe = await detectOllamaEmbedModel(true);
  const targetModel = probe.online && probe.model ? `ollama:${probe.model}` : LOCAL_VECTOR_MODEL;
  const rows = force
    ? db.prepare('SELECT id, content FROM kb_chunks').all()
    : db
        .prepare('SELECT id, content FROM kb_chunks WHERE embedding IS NULL OR embedding_model = ? OR embedding_model != ?')
        .all('', targetModel);
  if (rows.length === 0) {
    return { embedded: 0, model: targetModel, totalChunks: db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get()?.n || 0 };
  }
  const BATCH = 24;
  let embedded = 0;
  let usedModel = targetModel;
  const updateStmt = db.prepare('UPDATE kb_chunks SET embedding = ?, embedding_model = ?, embedding_dim = ? WHERE id = ?');
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    const { vectors, model, dim } = await embedTexts(slice.map((r) => r.content));
    usedModel = model;
    db.exec('BEGIN');
    try {
      for (let j = 0; j < slice.length; j += 1) {
        updateStmt.run(vectorToBuffer(vectors[j]), model, dim, slice[j].id);
        embedded += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  const totalChunks = db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get()?.n || 0;
  return { embedded, model: usedModel, totalChunks };
}

async function getRagStatus(db) {
  const totalDocs = db.prepare('SELECT COUNT(*) AS n FROM kb_documents').get()?.n || 0;
  const readyDocs = db.prepare("SELECT COUNT(*) AS n FROM kb_documents WHERE status = 'ready'").get()?.n || 0;
  const totalChunks = db.prepare('SELECT COUNT(*) AS n FROM kb_chunks').get()?.n || 0;
  const embeddedChunks =
    db.prepare('SELECT COUNT(*) AS n FROM kb_chunks WHERE embedding IS NOT NULL AND embedding_dim > 0').get()?.n || 0;
  const modelRows = db
    .prepare("SELECT embedding_model AS model, COUNT(*) AS count FROM kb_chunks WHERE embedding_model != '' GROUP BY embedding_model")
    .all();
  const probe = await detectOllamaEmbedModel(false);
  const activeEngine = probe.online && probe.model ? `ollama:${probe.model}` : LOCAL_VECTOR_MODEL;
  return {
    totalDocs,
    readyDocs,
    totalChunks,
    embeddedChunks,
    ollamaOnline: probe.online,
    ollamaEmbedModel: probe.model || null,
    activeEngine,
    modelsByCount: modelRows,
  };
}

async function searchChunksHybrid(db, { query = '', docIds = [], limit = 6, mode = 'hybrid', tokenizeQuery } = {}) {
  const startedAt = Date.now();
  const safeLimit = Math.max(1, Math.min(20, Number(limit || 6)));
  const safeMode = mode === 'vector' || mode === 'keyword' ? mode : 'hybrid';
  const qLower = String(query || '').trim().toLowerCase();

  let rows;
  if (Array.isArray(docIds) && docIds.length > 0) {
    const placeholders = docIds.map(() => '?').join(',');
    rows = db
      .prepare(`
        SELECT c.id, c.doc_id AS docId, d.title AS docTitle, d.filename,
               c.chunk_index AS chunkIndex, c.page_hint AS pageHint, c.content,
               c.embedding, c.embedding_model AS embeddingModel, c.embedding_dim AS embeddingDim
        FROM kb_chunks c
        JOIN kb_documents d ON d.id = c.doc_id
        WHERE d.status = 'ready' AND c.doc_id IN (${placeholders})
      `)
      .all(...docIds);
  } else {
    rows = db
      .prepare(`
        SELECT c.id, c.doc_id AS docId, d.title AS docTitle, d.filename,
               c.chunk_index AS chunkIndex, c.page_hint AS pageHint, c.content,
               c.embedding, c.embedding_model AS embeddingModel, c.embedding_dim AS embeddingDim
        FROM kb_chunks c
        JOIN kb_documents d ON d.id = c.doc_id
        WHERE d.status = 'ready'
      `)
      .all();
  }

  if (!qLower || rows.length === 0) {
    return {
      chunks: rows.slice(0, safeLimit).map((r) => ({
        id: r.id,
        docId: r.docId,
        docTitle: r.docTitle,
        filename: r.filename,
        chunkIndex: r.chunkIndex,
        pageHint: r.pageHint,
        content: r.content,
        score: 1,
        vectorScore: 0,
        bm25Score: 0,
        hybridScore: 1,
        embeddingModel: r.embeddingModel || LOCAL_VECTOR_MODEL,
        citation: `${r.filename} · 第${r.pageHint}页 · 片段#${r.chunkIndex + 1}`,
      })),
      meta: {
        mode: safeMode,
        engine: LOCAL_VECTOR_MODEL,
        totalChunks: rows.length,
        queryMs: Date.now() - startedAt,
      },
    };
  }

  const missing = rows.filter((r) => !r.embedding || !r.embeddingDim);
  if (missing.length > 0 && safeMode !== 'keyword') {
    const updateStmt = db.prepare('UPDATE kb_chunks SET embedding = ?, embedding_model = ?, embedding_dim = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      for (const r of missing) {
        const v = computeLocalSemanticVector(r.content, LOCAL_VECTOR_DIM);
        const buf = vectorToBuffer(v);
        updateStmt.run(buf, LOCAL_VECTOR_MODEL, LOCAL_VECTOR_DIM, r.id);
        r.embedding = buf;
        r.embeddingModel = LOCAL_VECTOR_MODEL;
        r.embeddingDim = LOCAL_VECTOR_DIM;
      }
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
    }
  }

  const ollamaModelInCorpus = rows.find((r) => String(r.embeddingModel || '').startsWith('ollama:'))?.embeddingModel || '';
  let queryVecOllama = null;
  let activeEngine = LOCAL_VECTOR_MODEL;
  if (safeMode !== 'keyword' && ollamaModelInCorpus) {
    const modelName = ollamaModelInCorpus.slice('ollama:'.length);
    const ollamaVecs = await embedWithOllama([qLower], modelName);
    if (ollamaVecs && ollamaVecs[0]) {
      queryVecOllama = ollamaVecs[0];
      activeEngine = ollamaModelInCorpus;
    }
  }
  const queryVecLocal = computeLocalSemanticVector(qLower, LOCAL_VECTOR_DIM);

  const extraToks = typeof tokenizeQuery === 'function' ? tokenizeQuery(qLower) : [];
  const queryTokens = Array.from(new Set([...extraToks, ...extractRagTokens(qLower)]));
  const bm25Map = computeBm25Scores(rows, queryTokens, qLower);

  const vectorScores = new Map();
  for (const r of rows) {
    if (safeMode === 'keyword') {
      vectorScores.set(r.id, 0);
      continue;
    }
    const storedVec = bufferToVector(r.embedding);
    let vScore = 0;
    if (queryVecOllama && r.embeddingModel === ollamaModelInCorpus && storedVec && storedVec.length === queryVecOllama.length) {
      vScore = Math.max(0, cosineSimilarity(queryVecOllama, storedVec));
    } else if (storedVec && storedVec.length === queryVecLocal.length) {
      vScore = Math.max(0, cosineSimilarity(queryVecLocal, storedVec));
    } else {
      const fallbackVec = computeLocalSemanticVector(r.content, LOCAL_VECTOR_DIM);
      vScore = Math.max(0, cosineSimilarity(queryVecLocal, fallbackVec));
    }
    vectorScores.set(r.id, vScore);
  }

  const byVector = [...rows].sort((a, b) => (vectorScores.get(b.id) || 0) - (vectorScores.get(a.id) || 0));
  const byBm25 = [...rows].sort((a, b) => (bm25Map.get(b.id) || 0) - (bm25Map.get(a.id) || 0));
  const vecRank = new Map(byVector.map((r, idx) => [r.id, idx + 1]));
  const bm25Rank = new Map(byBm25.map((r, idx) => [r.id, idx + 1]));
  let maxBm25 = 1e-6;
  for (const v of bm25Map.values()) {
    if (v > maxBm25) maxBm25 = v;
  }

  const scored = [];
  for (const r of rows) {
    const vScore = vectorScores.get(r.id) || 0;
    const bRaw = bm25Map.get(r.id) || 0;
    const bNorm = bRaw / maxBm25;
    let finalScore = 0;
    if (safeMode === 'vector') {
      finalScore = vScore;
    } else if (safeMode === 'keyword') {
      finalScore = bRaw;
    } else {
      const rrf =
        (vScore > 0.03 ? 1 / (50 + (vecRank.get(r.id) || 999)) : 0) +
        (bRaw > 0 ? 1 / (50 + (bm25Rank.get(r.id) || 999)) : 0);
      finalScore = rrf * 30 + vScore * 0.65 + bNorm * 0.55;
    }
    if (finalScore > 0.04) {
      scored.push({
        id: r.id,
        docId: r.docId,
        docTitle: r.docTitle,
        filename: r.filename,
        chunkIndex: r.chunkIndex,
        pageHint: r.pageHint,
        content: r.content,
        score: Number(finalScore.toFixed(4)),
        vectorScore: Number(vScore.toFixed(4)),
        bm25Score: Number(bRaw.toFixed(4)),
        hybridScore: Number(finalScore.toFixed(4)),
        embeddingModel: r.embeddingModel || LOCAL_VECTOR_MODEL,
        citation: `${r.filename} · 第${r.pageHint}页 · 片段#${r.chunkIndex + 1}`,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);
  return {
    chunks: scored.slice(0, safeLimit),
    meta: {
      mode: safeMode,
      engine: activeEngine,
      totalChunks: rows.length,
      queryMs: Date.now() - startedAt,
    },
  };
}

module.exports = {
  LOCAL_VECTOR_DIM,
  LOCAL_VECTOR_MODEL,
  extractRagTokens,
  computeLocalSemanticVector,
  cosineSimilarity,
  detectOllamaEmbedModel,
  embedTexts,
  embedChunksForDoc,
  embedAllChunks,
  getRagStatus,
  searchChunksHybrid,
};
