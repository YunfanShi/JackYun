'use strict';

const crypto = require('node:crypto');
const tls = require('node:tls');

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH_OFFSET_SEC = 11644473600;
const MAX_TEXT_CHARS = 3000;
const MAX_CACHE_ENTRIES = 60;

const EDGE_ENDPOINTS = [
  {
    name: 'bing-readaloud',
    host: 'speech.platform.bing.com',
    port: 443,
    buildPath: (connId, secMsGec) =>
      `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connId}`,
  },
  {
    name: 'msedgeservices',
    host: 'api.msedgeservices.com',
    port: 443,
    buildPath: (connId, secMsGec) =>
      `/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connId}`,
  },
];

// Sec-MS-GEC v2 constants (aligned with rany2/edge-tts drm.py)
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];

const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];

const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_CONSTANTS = [
  ...SHA256_ROUND_CONSTANTS.slice(0, 14),
  SHA256_ADJUSTMENT,
  ...SHA256_ROUND_CONSTANTS.slice(15),
];
const SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80;
const SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0;

const CS64_COEFFICIENTS = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];

const CS64_FACTOR = 0x82893933;
const CS64_ADJUSTMENT0 = 0xf2f90b1a;
const CS64_ADJUSTMENT1 = 0x0b1a0000;

let clockSkewSeconds = 0;

const EDGE_NEURAL_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 (Xiaoxiao · 温暖自然)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-CN-YunxiNeural', name: '云希 (Yunxi · 阳光清澈)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊 (Xiaoyi · 活泼亲切)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-CN-YunjianNeural', name: '云健 (Yunjian · 沉稳播音)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏 (Yunxia · 少年清晰)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北 (Xiaobei · 东北风趣)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-HK-HiuGaaiNeural', name: '曉佳 (HiuGaai · 粤语女声)', lang: 'zh-HK', gender: 'Female' },
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻 (HsiaoChen · 台湾女声)', lang: 'zh-TW', gender: 'Female' },
  { id: 'en-US-AriaNeural', name: 'Aria (US · Natural Expressive)', lang: 'en-US', gender: 'Female' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava Multilingual (EN/ZH Fluent)', lang: 'en-US', gender: 'Female' },
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew Multilingual (EN/ZH Fluent)', lang: 'en-US', gender: 'Male' },
  { id: 'en-US-GuyNeural', name: 'Guy (US · Warm Clear)', lang: 'en-US', gender: 'Male' },
  { id: 'en-US-JennyNeural', name: 'Jenny (US · Friendly)', lang: 'en-US', gender: 'Female' },
  { id: 'en-GB-SoniaNeural', name: 'Sonia (UK · British Female)', lang: 'en-GB', gender: 'Female' },
  { id: 'en-GB-RyanNeural', name: 'Ryan (UK · British Male)', lang: 'en-GB', gender: 'Male' },
];

const VALID_VOICE_IDS = new Set(EDGE_NEURAL_VOICES.map((v) => v.id));
const audioCache = new Map();

function rotr32(v, n) {
  return ((v >>> n) | (v << (32 - n))) >>> 0;
}

function rol16(v) {
  return ((v << 16) | (v >>> 16)) >>> 0;
}

function sigma0(v) {
  return (rotr32(v, 7) ^ rotr32(v, 18) ^ (v >>> 3)) >>> 0;
}

function sigma1(v) {
  return (rotr32(v, 17) ^ rotr32(v, 19) ^ (v >>> 10)) >>> 0;
}

function expandSha256Schedule(words, firstWord = 16) {
  for (let i = firstWord; i < 64; i += 1) {
    const s1 = sigma1(words[i - 2]);
    const s0 = sigma0(words[i - 15]);
    words[i] = (s1 + words[i - 7] + s0 + words[i - 16]) >>> 0;
  }
}

function sha256Rounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const constants = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
  for (let i = firstRound; i < 64; i += 1) {
    const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
    const ch = (g ^ (e & (f ^ g))) >>> 0;
    const t1 = (h + S1 + ch + constants[i] + words[i]) >>> 0;
    const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
    const maj = ((a & b) | (c & (a | b))) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}

function sha256Init(data7) {
  const words = new Array(64).fill(0);
  words[14] = ((data7[0] << 16) | (data7[1] << 8) | data7[2]) >>> 0;
  words[15] = data7.readUInt32BE(3);
  for (let i = 16; i < 30; i += 1) {
    let val = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) {
      const s1 = sigma1(words[i - 2]);
      val += i === 16 ? (s1 ^ SHA256_SIGMA1_ADJUSTMENT) >>> 0 : s1;
    }
    if (i - 7 >= 14) {
      val += words[i - 7];
    }
    if (i - 15 >= 14) {
      const s0 = sigma0(words[i - 15]);
      val += i === 29 ? (s0 ^ SHA256_SIGMA0_ADJUSTMENT) >>> 0 : s0;
    }
    words[i] = val >>> 0;
  }
  words[30] = (
    sigma1(words[28]) +
    words[23] +
    sigma0(words[15]) +
    words[14] +
    SHA256_ADJUSTMENT -
    SHA256_ROUND_CONSTANTS[14] +
    0x100000000
  ) >>> 0;
  expandSha256Schedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}

function sha256TokenDigest(data) {
  const length = 57 + data.length;
  const padZeroLen = (((55 - length) % 64) + 64) % 64;
  const bitLenBuf = Buffer.alloc(8);
  bitLenBuf.writeBigUInt64BE(BigInt(length) * 8n, 0);
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(padZeroLen), bitLenBuf]);

  let state = sha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = new Array(64);
    for (let i = 0; i < 16; i += 1) {
      words[i] = padded.readUInt32BE(offset + i * 4);
    }
    expandSha256Schedule(words, 16);
    const working = sha256Rounds(state, words, 0);
    state = state.map((x, idx) => (x + working[idx]) >>> 0);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 8; i += 1) {
    out.writeUInt32BE(state[i], i * 4);
  }
  return out;
}

function wordsLe4Even(data) {
  const rem = data.length % 4;
  const padded = rem === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - rem)]);
  const words = [];
  for (let i = 0; i < padded.length; i += 4) {
    words.push(padded.readUInt32LE(i));
  }
  if (words.length % 2 === 1) {
    words.push(0);
  }
  return words;
}

function cs64Digest(data, digest) {
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const factor0 = Math.imul(keyA, CS64_FACTOR) >>> 0;
  const factor1 = Math.imul(keyB, CS64_FACTOR) >>> 0;

  const terms = CS64_COEFFICIENTS.map(([coeff], idx) =>
    Math.imul(coeff, idx % 2 === 0 ? factor0 : factor1) >>> 0,
  );
  const offsets = CS64_COEFFICIENTS.map(([, offset]) => offset >>> 0);

  const prefixed = Buffer.concat([Buffer.from([0]), data]);
  const leWords = wordsLe4Even(prefixed);
  for (let i = 0; i < leWords.length; i += 1) {
    const word = leWords[i];
    let term = Math.imul(word, i % 2 === 0 ? keyA : keyB) >>> 0;
    let offset = Math.imul(rol16(word), i % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0;
    if (i === 0) {
      term = (term + (Math.imul(CS64_ADJUSTMENT0, factor0) >>> 0)) >>> 0;
      offset = (offset + CS64_ADJUSTMENT1) >>> 0;
    }
    terms.push(term);
    offsets.push(offset);
  }

  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;

  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i];
    const y = terms[i + 1];

    let t = rol16((offsets[i] + x) >>> 0);
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    swapAcc = (swapAcc + ((Math.imul(rol16(q), 0xc3efea97) + q) >>> 0)) >>> 0;

    t = rol16((offsets[i + 1] + y) >>> 0);
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    swapLast = (Math.imul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = (Math.imul(state, keyA) + x) >>> 0;
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0;
    acc = (acc + state) >>> 0;

    t = (Math.imul(state, keyB) + y) >>> 0;
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0;
    state = Math.imul(rol16(Math.imul(rol16(t), 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }

  const out = Buffer.alloc(8);
  out.writeUInt32LE((swapLast ^ state) >>> 0, 0);
  out.writeUInt32LE((swapAcc ^ acc) >>> 0, 4);
  return out.toString('hex').toUpperCase();
}

function generateSecMsGecV2(unixTimestampSec = null) {
  let ticks = unixTimestampSec === null
    ? Date.now() / 1000 + clockSkewSeconds
    : Number(unixTimestampSec);
  ticks += WIN_EPOCH_OFFSET_SEC;
  ticks -= ticks % 300;
  ticks *= 1e7; // S_TO_NS / 100
  const data = Buffer.from(`${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`, 'ascii');
  const digest = sha256TokenDigest(data);
  const cs64 = cs64Digest(data, digest);
  return `${cs64}-${digest.toString('hex').toUpperCase()}`;
}

function generateMuid() {
  return crypto.randomBytes(16).toString('hex').toUpperCase();
}

function adjustClockSkewFromHeaders(headerText) {
  const match = headerText.match(/^date:\s*(.+)$/im);
  if (!match) return false;
  const serverMs = Date.parse(match[1].trim());
  if (!Number.isFinite(serverMs)) return false;
  const clientSec = Date.now() / 1000 + clockSkewSeconds;
  const delta = serverMs / 1000 - clientSec;
  if (Math.abs(delta) < 1) return false;
  clockSkewSeconds += delta;
  return true;
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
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

function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatRate(rateNum) {
  const r = Number.isFinite(Number(rateNum)) ? Math.max(0.5, Math.min(2.0, Number(rateNum))) : 1.0;
  const pct = Math.round((r - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function formatPitch(pitchNum) {
  const p = Number.isFinite(Number(pitchNum)) ? Math.max(0.5, Math.min(2.0, Number(pitchNum))) : 1.0;
  const hz = Math.round((p - 1) * 50);
  return hz >= 0 ? `+${hz}Hz` : `${hz}Hz`;
}

function buildWsFrame(payloadBuf, opcode = 0x1) {
  const len = payloadBuf.length;
  const maskKey = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
    maskKey.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    maskKey.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    maskKey.copy(header, 10);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payloadBuf[i] ^ maskKey[i & 3];
  }
  return Buffer.concat([header, masked]);
}

function synthesizeOnce({ endpoint, cleanText, safeVoice, rateStr, pitchStr, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const connId = crypto.randomUUID().replace(/-/g, '');
    const reqId = crypto.randomUUID().replace(/-/g, '');
    const secMsGec = generateSecMsGecV2();
    const wsKey = crypto.randomBytes(16).toString('base64');
    const wsPath = endpoint.buildPath(connId, secMsGec);
    const muid = generateMuid();

    let settled = false;
    let upgraded = false;
    let recvBuf = Buffer.alloc(0);
    const audioChunks = [];

    const finish = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      if (err) {
        reject(err);
      } else {
        resolve(buf);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('Edge 语音合成超时，请检查网络连接'));
    }, timeoutMs);

    const socket = tls.connect(
      {
        host: endpoint.host,
        port: endpoint.port,
        servername: endpoint.host,
      },
      () => {
        const handshake = [
          `GET ${wsPath} HTTP/1.1`,
          `Host: ${endpoint.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          'Pragma: no-cache',
          'Cache-Control: no-cache',
          'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          `Cookie: muid=${muid};`,
          `User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_FULL_VERSION} Safari/537.36 Edg/${CHROMIUM_FULL_VERSION}`,
          '\r\n',
        ].join('\r\n');
        socket.write(handshake);
      },
    );

    const sendSynthesisMessages = () => {
      const ts = new Date().toUTCString();
      const configMsg =
        `X-Timestamp:${ts}\r\n` +
        'Content-Type:application/json; charset=utf-8\r\n' +
        'Path:speech.config\r\n\r\n' +
        '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}';

      const ssmlBody =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
        `<voice name='${safeVoice}'>` +
        `<prosody pitch='${pitchStr}' rate='${rateStr}' volume='+0%'>${escapeXml(cleanText)}</prosody>` +
        `</voice></speak>`;

      const ssmlMsg =
        `X-RequestId:${reqId}\r\n` +
        'Content-Type:application/ssml+xml\r\n' +
        `X-Timestamp:${ts}\r\n` +
        'Path:ssml\r\n\r\n' +
        ssmlBody;

      socket.write(buildWsFrame(Buffer.from(configMsg, 'utf8'), 0x1));
      socket.write(buildWsFrame(Buffer.from(ssmlMsg, 'utf8'), 0x1));
    };

    const processFrames = () => {
      while (recvBuf.length >= 2) {
        const b0 = recvBuf[0];
        const b1 = recvBuf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (recvBuf.length < 4) return;
          payloadLen = recvBuf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (recvBuf.length < 10) return;
          payloadLen = Number(recvBuf.readBigUInt64BE(2));
          offset = 10;
        }

        const maskLen = masked ? 4 : 0;
        if (recvBuf.length < offset + maskLen + payloadLen) return;

        let payload = recvBuf.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = recvBuf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i += 1) {
            unmasked[i] = payload[i] ^ mask[i & 3];
          }
          payload = unmasked;
        }
        recvBuf = recvBuf.subarray(offset + maskLen + payloadLen);

        if (opcode === 0x8) {
          if (audioChunks.length > 0) {
            finish(null, Buffer.concat(audioChunks));
          } else {
            finish(new Error('Edge 语音服务关闭了连接'));
          }
          return;
        }
        if (opcode === 0x9) {
          socket.write(buildWsFrame(payload, 0xa));
          continue;
        }
        if (opcode === 0x1) {
          const textFrame = payload.toString('utf8');
          if (textFrame.includes('Path:turn.end')) {
            if (audioChunks.length > 0) {
              finish(null, Buffer.concat(audioChunks));
            } else {
              finish(new Error('Edge 语音合成未返回音频数据'));
            }
            return;
          }
        } else if (opcode === 0x2) {
          if (payload.length >= 2) {
            const headerLen = payload.readUInt16BE(0);
            const audioStart = 2 + headerLen;
            if (audioStart < payload.length) {
              const headerStr = payload.subarray(2, audioStart).toString('utf8');
              if (headerStr.includes('Path:audio')) {
                audioChunks.push(Buffer.from(payload.subarray(audioStart)));
              }
            }
          }
        }
      }
    };

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      if (!upgraded) {
        const headerEnd = recvBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerText = recvBuf.subarray(0, headerEnd).toString('utf8');
        if (!/^HTTP\/1\.1 101\b/i.test(headerText)) {
          const firstLine = headerText.split('\r\n')[0] || 'HTTP error';
          const err = new Error(`Edge 语音握手失败 (${endpoint.name})：${firstLine}`);
          err.statusCode = / 403\b/.test(firstLine) ? 403 : 0;
          err.rawHeaders = headerText;
          finish(err);
          return;
        }
        upgraded = true;
        recvBuf = recvBuf.subarray(headerEnd + 4);
        sendSynthesisMessages();
      }
      processFrames();
    });

    socket.on('error', (err) => {
      finish(new Error(`Edge 语音连接失败 (${endpoint.name})：${err.message}`));
    });

    socket.on('end', () => {
      if (!settled) {
        if (audioChunks.length > 0) {
          finish(null, Buffer.concat(audioChunks));
        } else {
          finish(new Error(`Edge 语音连接提前中断 (${endpoint.name})`));
        }
      }
    });
  });
}

async function synthesizeEdgeTts({ text, voice = 'zh-CN-XiaoxiaoNeural', rate = 1.0, pitch = 1.0, timeoutMs = 15_000 }) {
  const cleanText = String(text || '').trim().slice(0, MAX_TEXT_CHARS);
  if (!cleanText) throw new Error('朗读文本不能为空');

  const safeVoice = VALID_VOICE_IDS.has(voice) ? voice : 'zh-CN-XiaoxiaoNeural';
  const rateStr = formatRate(rate);
  const pitchStr = formatPitch(pitch);
  const cacheKey = `${safeVoice}|${rateStr}|${pitchStr}|${cleanText}`;

  if (audioCache.has(cacheKey)) {
    const hit = audioCache.get(cacheKey);
    audioCache.delete(cacheKey);
    audioCache.set(cacheKey, hit);
    return hit;
  }

  let lastErr = null;
  for (const endpoint of EDGE_ENDPOINTS) {
    try {
      const buf = await synthesizeOnce({ endpoint, cleanText, safeVoice, rateStr, pitchStr, timeoutMs });
      if (buf && buf.length > 0) {
        audioCache.set(cacheKey, buf);
        while (audioCache.size > MAX_CACHE_ENTRIES) {
          const firstKey = audioCache.keys().next().value;
          audioCache.delete(firstKey);
        }
        return buf;
      }
    } catch (err) {
      lastErr = err;
      if (err && err.statusCode === 403 && err.rawHeaders && adjustClockSkewFromHeaders(err.rawHeaders)) {
        try {
          const retryBuf = await synthesizeOnce({ endpoint, cleanText, safeVoice, rateStr, pitchStr, timeoutMs });
          if (retryBuf && retryBuf.length > 0) {
            audioCache.set(cacheKey, retryBuf);
            while (audioCache.size > MAX_CACHE_ENTRIES) {
              const firstKey = audioCache.keys().next().value;
              audioCache.delete(firstKey);
            }
            return retryBuf;
          }
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
    }
  }

  throw lastErr || new Error('Edge 语音合成失败');
}

function handleTtsApi(request, response, url) {
  if (url.pathname === '/__desktop/v1/tts/voices' && request.method === 'GET') {
    sendJson(response, 200, { ok: true, engine: 'edge-neural', voices: EDGE_NEURAL_VOICES });
    return true;
  }

  if (url.pathname === '/__desktop/v1/tts/speak' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) {
          sendJson(response, 400, { ok: false, error: '缺少朗读文本 text' });
          return;
        }
        const voice = typeof body.voice === 'string' && body.voice.trim()
          ? body.voice.trim()
          : 'zh-CN-XiaoxiaoNeural';
        const rate = typeof body.rate === 'number' ? body.rate : Number(body.rate) || 1.0;
        const pitch = typeof body.pitch === 'number' ? body.pitch : Number(body.pitch) || 1.0;

        const mp3Buf = await synthesizeEdgeTts({ text, voice, rate, pitch });
        response.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(mp3Buf.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(mp3Buf);
      } catch (err) {
        sendJson(response, 502, {
          ok: false,
          error: err instanceof Error ? err.message : 'Edge 语音合成失败',
        });
      }
    })();
    return true;
  }

  return false;
}

module.exports = {
  EDGE_NEURAL_VOICES,
  generateSecMsGecV2,
  synthesizeEdgeTts,
  handleTtsApi,
};
