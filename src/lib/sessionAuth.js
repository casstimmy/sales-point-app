/**
 * Session Authentication
 * 
 * HMAC-SHA256 signed session tokens for in-house POS.
 * Tokens are set as HttpOnly cookies on staff PIN login.
 */

import crypto from 'crypto';

const SESSION_COOKIE = 'pos-session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

function getSecret() {
  const secret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET or NEXTAUTH_SECRET must be configured in production.');
  }

  return 'development-pos-session-secret';
}

/**
 * Create a signed session token for a staff member
 * Format: staffId.timestamp.hmacHex
 */
export function createSessionToken(staffId) {
  const timestamp = Date.now().toString();
  const data = `${staffId}.${timestamp}`;
  const signature = crypto.createHmac('sha256', getSecret()).update(data).digest('hex');
  return `${staffId}.${timestamp}.${signature}`;
}

/**
 * Verify a session token and return the staff ID, or null if invalid
 */
export function verifySessionToken(token) {
  try {
    if (!token || typeof token !== 'string') return null;

    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [staffId, timestamp, signature] = parts;
    const loginTime = parseInt(timestamp, 10);

    if (isNaN(loginTime)) return null;

    // Check expiry
    if (Date.now() - loginTime > SESSION_MAX_AGE_SECONDS * 1000) return null;

    // Verify HMAC
    const data = `${staffId}.${timestamp}`;
    const expected = crypto.createHmac('sha256', getSecret()).update(data).digest('hex');

    if (!crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) {
      return null;
    }

    return { staffId, loginTime };
  } catch {
    return null;
  }
}

/**
 * Set session cookie on the response after successful login
 */
export function setSessionCookie(res, staffId) {
  const token = createSessionToken(staffId);
  const isProduction = process.env.NODE_ENV === 'production';

  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SECONDS}${isProduction ? '; Secure' : ''}`
  );

  return token;
}

/**
 * Clear session cookie (logout)
 */
export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`
  );
}

/* ------------------------------------------------------------------------- */
/* Trusted till (device) cookie                                              */
/* ------------------------------------------------------------------------- */
// Set on a till the first time anyone signs in online there. It lets the till
// download staff passcode hashes for offline sign-in while nobody is signed in.
// It can't be used as a session: it's only sent to the credentials endpoint and
// has a different format and signature from a session token.

export const DEVICE_COOKIE = 'pos-device';
export const DEVICE_COOKIE_PATH = '/api/staff/offline-credentials';
const DEVICE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 year, renewed on every download

const signDevice = (timestamp) =>
  crypto.createHmac('sha256', getSecret()).update(`pos-device.${timestamp}`).digest('hex');

export function createDeviceToken() {
  const timestamp = Date.now().toString();
  return `${timestamp}.${signDevice(timestamp)}`;
}

export function verifyDeviceToken(token) {
  try {
    if (!token || typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [timestamp, signature] = parts;
    const issuedAt = parseInt(timestamp, 10);
    if (isNaN(issuedAt) || Date.now() - issuedAt > DEVICE_MAX_AGE_SECONDS * 1000) return false;
    const expected = signDevice(timestamp);
    if (signature.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

/** Adds a Set-Cookie header without dropping ones already set on this response. */
export function appendSetCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  const list = Array.isArray(existing) ? existing : existing ? [String(existing)] : [];
  res.setHeader('Set-Cookie', [...list, cookie]);
}

export function setDeviceCookie(res) {
  const isProduction = process.env.NODE_ENV === 'production';
  appendSetCookie(
    res,
    `${DEVICE_COOKIE}=${createDeviceToken()}; Path=${DEVICE_COOKIE_PATH}; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_MAX_AGE_SECONDS}${isProduction ? '; Secure' : ''}`
  );
}

export function readCookie(req, name) {
  const header = String(req.headers?.cookie || '');
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return '';
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;
