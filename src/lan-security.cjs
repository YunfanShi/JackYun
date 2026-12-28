'use strict';

// This protocol proves a discovered host already holds a paired session secret before
// Android sends the cookie to a different address. On HTTP it does NOT replace TLS.
const crypto = require('node:crypto');
const fs = require('node:fs');

const RESUME_DOMAIN = 'jackyun-lan-resume-v1:';
const SESSION_RE = /^[a-f0-9]{48}$/;
const NONCE_RE = /^[a-f0-9]{64}$/;
const FINGERPRINT_RE = /^[a-f0-9]{64}$/;

function sessionFingerprint(sessionId) {
  return crypto.createHash('sha256').update(sessionId).digest('hex');
}

function createSessionProof(sessionId, nonce) {
  if (!SESSION_RE.test(sessionId) || !NONCE_RE.test(nonce)) return null;
  return crypto.createHmac('sha256', sessionId).update(RESUME_DOMAIN + nonce).digest('hex');
}

function sessionProofFor(sessions, fingerprint, nonce) {
  if (!FINGERPRINT_RE.test(fingerprint) || !NONCE_RE.test(nonce)) return null;
  for (const session of sessions.values()) {
    if (!SESSION_RE.test(session.id)) continue;
    if (crypto.timingSafeEqual(Buffer.from(sessionFingerprint(session.id), 'hex'), Buffer.from(fingerprint, 'hex'))) {
      return createSessionProof(session.id, nonce);
    }
  }
  return null;
}

// Never silently choose cleartext when certificate provisioning is incomplete.
function readLanTlsConfig(env = process.env) {
  const certPath = String(env.JACKYUN_LAN_TLS_CERT || '').trim();
  const keyPath = String(env.JACKYUN_LAN_TLS_KEY || '').trim();
  const host = String(env.JACKYUN_LAN_TLS_HOST || '').trim().toLowerCase();
  if (!certPath && !keyPath && !host) return null;
  if (!certPath || !keyPath || !/^[a-z0-9.-]+$/.test(host)) {
    throw new Error('LAN HTTPS requires JACKYUN_LAN_TLS_CERT, JACKYUN_LAN_TLS_KEY and JACKYUN_LAN_TLS_HOST');
  }
  return { host, options: { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath), minVersion: 'TLSv1.2' } };
}

function isSameOriginMutation(request, secure) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
  if (String(request.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return false;
  const origin = request.headers.origin;
  if (!origin) return true; // native clients do not send Origin
  try {
    return new URL(origin).origin === new URL(`${secure ? 'https' : 'http'}://${request.headers.host}`).origin;
  } catch {
    return false;
  }
}

module.exports = { sessionFingerprint, createSessionProof, sessionProofFor, readLanTlsConfig, isSameOriginMutation };
