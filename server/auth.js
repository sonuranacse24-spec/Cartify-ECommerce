const crypto = require('crypto');

const SESSION_SECRET = process.env.SESSION_SECRET || 'sorashilp-dev-secret-change-in-prod-2026';
const SESSION_COOKIE_NAME = 'sorashilp_session';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

/**
 * SHA-1 password hashing as specified in project requirements.
 * Note: For real-world production deployments, migrate to bcrypt or Argon2 with per-user salts.
 */
function hashPasswordSha1(password) {
  return crypto.createHash('sha1').update(String(password)).digest('hex');
}

function timingSafeHexEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPasswordSha1(plainPassword, storedHash) {
  return timingSafeHexEqual(hashPasswordSha1(plainPassword), storedHash);
}

function base64UrlEncode(str) {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let padded = str.replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4) padded += '=';
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signToken(payload) {
  const body = {
    ...payload,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = base64UrlEncode(JSON.stringify(body));
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  if (!timingSafeHexEqual(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies[SESSION_COOKIE_NAME]) {
    return req.cookies[SESSION_COOKIE_NAME];
  }
  return null;
}

function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: TOKEN_TTL_MS,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

/**
 * Contact number validation: numeric only, max 10 digits (requires 10 digits for Indian mobile standard).
 */
function normalizeContactNo(contact) {
  return String(contact || '').replace(/\D/g, '').slice(0, 10);
}

function isValidContactNo(contact) {
  const cleaned = String(contact || '').trim();
  return /^\d{10}$/.test(cleaned);
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function generateOrderNumber() {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomInt(1000, 9999);
  return `SRS-${datePart}-${rand}`;
}

module.exports = {
  SESSION_COOKIE_NAME,
  hashPasswordSha1,
  verifyPasswordSha1,
  signToken,
  verifyToken,
  extractToken,
  setSessionCookie,
  clearSessionCookie,
  generateOtp,
  isValidEmail,
  normalizeContactNo,
  isValidContactNo,
  slugify,
  generateOrderNumber,
};
