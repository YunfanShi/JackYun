'use strict';

const crypto = require('node:crypto');

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

function manifestPayloadForSigning(manifest) {
  const copy = { ...manifest };
  delete copy.signature;
  return Buffer.from(canonicalize(copy), 'utf8');
}

function generateSigningKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

function signManifest(manifest, privateKeyPem, keyId = 'jackyun-official-1') {
  if (typeof keyId !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId)) {
    throw new Error('Invalid signing keyId');
  }
  const payload = manifestPayloadForSigning(manifest);
  const sig = crypto.sign(null, payload, privateKeyPem).toString('base64');
  return {
    ...manifest,
    signature: {
      algorithm: 'ed25519',
      keyId,
      value: sig,
    },
  };
}

function verifyManifestSignature(manifest, trustedPublicKeys = {}) {
  if (!manifest || !manifest.signature) {
    return { present: false, verified: false, keyId: null, reason: 'unsigned' };
  }
  const { algorithm, keyId, value } = manifest.signature;
  if (algorithm !== 'ed25519' || typeof keyId !== 'string' || typeof value !== 'string') {
    return { present: true, verified: false, keyId: keyId || null, reason: 'malformed_signature' };
  }
  const publicKeyPem = trustedPublicKeys[keyId];
  if (!publicKeyPem) {
    return { present: true, verified: false, keyId, reason: 'untrusted_key' };
  }
  try {
    const payload = manifestPayloadForSigning(manifest);
    const ok = crypto.verify(null, payload, publicKeyPem, Buffer.from(value, 'base64'));
    return {
      present: true,
      verified: ok,
      keyId,
      reason: ok ? 'ok' : 'invalid_signature',
    };
  } catch {
    return { present: true, verified: false, keyId, reason: 'verify_error' };
  }
}

module.exports = {
  canonicalize,
  generateSigningKeyPair,
  signManifest,
  verifyManifestSignature,
};
