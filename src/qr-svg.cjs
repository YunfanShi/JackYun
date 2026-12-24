'use strict';

/**
 * Zero-dependency offline ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1..10) SVG generator.
 * Used by JackYun LAN Host Gateway to render crisp, offline-scannable join QR codes with zero network calls.
 */

// GF(256) log / antilog tables for Reed-Solomon (primitive polynomial 0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

// Version 1..10 tables for ECC Level M:
// [version, totalDataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
const VERSION_M_TABLE = [
  null,
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]],
];

// 18-bit BCH version info for versions 7..10
const VERSION_INFO_BITS = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

// 15-bit BCH format info for ECC Level M (00) + masks 0..7, pre-XORed with 0x5412
const FORMAT_INFO_M = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

function selectVersion(byteLen) {
  for (let v = 1; v <= 10; v += 1) {
    const [, totalData] = VERSION_M_TABLE[v];
    // Byte mode header = 4 bits mode + (8 bits for v<=9, 16 bits for v>=10) count
    const headerBits = v <= 9 ? 12 : 20;
    const capacityBytes = Math.floor((totalData * 8 - headerBits) / 8);
    if (byteLen <= capacityBytes) return v;
  }
  throw new Error('QR payload exceeds version 10 capacity');
}

function encodeDataCodewords(bytes, version) {
  const [, totalData] = VERSION_M_TABLE[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  // Mode 0100 (Byte)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) pushBits(bytes[i], 8);
  // Terminator (up to 4 zero bits)
  const maxBits = totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  // Convert to bytes
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  // Pad bytes 0xEC, 0x11
  let toggle = true;
  while (codewords.length < totalData) {
    codewords.push(toggle ? 0xec : 0x11);
    toggle = !toggle;
  }
  return codewords;
}

function buildFinalCodewords(dataCodewords, version) {
  const [, , ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_M_TABLE[version];
  const dataBlocks = [];
  const eccBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1Blocks; i += 1) {
    const slice = dataCodewords.slice(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, ecPerBlock));
  }
  for (let i = 0; i < g2Blocks; i += 1) {
    const slice = dataCodewords.slice(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, ecPerBlock));
  }

  const out = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const ecc of eccBlocks) out.push(ecc[i]);
  }
  return out;
}

function createQrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const version = selectVersion(bytes.length);
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  // 1. Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFunc(r, c, inBox && (inBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // 2. Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // 3. Alignment patterns
  const alignCenters = VERSION_M_TABLE[version][7];
  for (const r of alignCenters) {
    for (const c of alignCenters) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // 4. Dark module & reserve format info areas
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFunc(size - 1 - i, 8, false);
  }

  // 5. Version info (versions >= 7)
  if (version >= 7 && VERSION_INFO_BITS[version]) {
    const bits = VERSION_INFO_BITS[version];
    for (let i = 0; i < 18; i += 1) {
      const bit = Boolean((bits >>> i) & 1);
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  // 6. Place data bits in zigzag
  const dataCodewords = encodeDataCodewords(bytes, version);
  const finalCodewords = buildFinalCodewords(dataCodewords, version);
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (finalCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        modules[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // 7. Apply mask 0 ((r + c) % 2 === 0) — simple, crisp, and write format bits
  const maskId = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!isFunc[r][c] && ((r + c) % 2 === 0)) {
        modules[r][c] ^= 1;
      }
    }
  }

  // Write format info bits for ECC M + maskId
  const fmt = FORMAT_INFO_M[maskId];
  for (let i = 0; i <= 5; i += 1) modules[8][i] = (fmt >>> (14 - i)) & 1;
  modules[8][7] = (fmt >>> 8) & 1;
  modules[8][8] = (fmt >>> 7) & 1;
  modules[7][8] = (fmt >>> 6) & 1;
  for (let i = 9; i < 15; i += 1) modules[14 - i][8] = (fmt >>> (14 - i)) & 1;

  for (let i = 0; i < 8; i += 1) modules[8][size - 1 - i] = (fmt >>> i) & 1;
  for (let i = 0; i < 7; i += 1) modules[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;

  return { size, version, modules };
}

function generateQrSvg(text, { quietZone = 3, darkColor = '#09090d', lightColor = '#ffffff' } = {}) {
  const { size, modules } = createQrMatrix(text);
  const full = size + quietZone * 2;
  const rects = [];
  for (let r = 0; r < size; r += 1) {
    let runStart = -1;
    for (let c = 0; c <= size; c += 1) {
      const dark = c < size && modules[r][c] === 1;
      if (dark && runStart === -1) {
        runStart = c;
      } else if (!dark && runStart !== -1) {
        const w = c - runStart;
        rects.push(`M${runStart + quietZone},${r + quietZone}h${w}v1h-${w}z`);
        runStart = -1;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${lightColor}"/><path d="${rects.join('')}" fill="${darkColor}"/></svg>`;
}

module.exports = {
  createQrMatrix,
  generateQrSvg,
};
