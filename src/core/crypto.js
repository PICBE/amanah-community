/**
 * Utilitas kriptografi dan helper ID standar berbasis Web Crypto API
 * Berjalan kompatibel di Node.js 22+ dan Cloudflare Workers environment.
 */

/**
 * Membuat ID unik bertipe string acak berbasis timestamp dan byte acak (format ULID-like)
 */
export function generateId(prefix = '') {
  const time = Date.now().toString(36);
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const randomPart = Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  return prefix ? `${prefix}_${time}${randomPart}` : `${time}${randomPart}`;
}

/**
 * Hash password menggunakan PBKDF2-HMAC-SHA256 (600.000 iterasi)
 */
export async function hashPassword(plainPassword) {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(plainPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey']
  );

  const iterations = 600000;
  const derivedKey = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  const saltHex = Array.from(salt, b => b.toString(16).padStart(2, '0')).join('');
  const hashHex = Array.from(new Uint8Array(derivedKey), b => b.toString(16).padStart(2, '0')).join('');

  return `pbkdf2_sha256$${iterations}$${saltHex}$${hashHex}`;
}

/**
 * Verifikasi password plain terhadap hash berformat pbkdf2_sha256$iterations$salt$hash
 */
export async function verifyPassword(plainPassword, storedHash) {
  if (!storedHash || !storedHash.startsWith('pbkdf2_sha256$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;

  const iterations = parseInt(parts[1], 10);
  const saltHex = parts[2];
  const expectedHashHex = parts[3];

  const salt = new Uint8Array(saltHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(plainPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedKey = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  const derivedHashHex = Array.from(new Uint8Array(derivedKey), b => b.toString(16).padStart(2, '0')).join('');
  return constantTimeCompare(derivedHashHex, expectedHashHex);
}

/**
 * SHA-256 digest untuk token sesi
 */
export async function hashToken(token) {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(token));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Buat bearer token acak 32 bytes (hex 64 chars)
 */
export function generateToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Perbandingan konstan waktu untuk mencegah timing attack
 */
function constantTimeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
