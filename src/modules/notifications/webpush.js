/**
 * Pengirim Web Push (RFC 8291 "aes128gcm" + RFC 8292 VAPID).
 *
 * Dipakai oleh workers/index.js saat developer mengirim notifikasi platform.
 * Bekerja di Cloudflare Workers (nodejs_compat) maupun di Node 22 lokal.
 *
 * Kunci VAPID:
 *   VAPID_PUBLIC_KEY  -> kunci publik P-256, base64url (65 byte, awalan 0x04)
 *   VAPID_PRIVATE_KEY -> kunci privat P-256, base64url (32 byte, "d")
 *   VAPID_SUBJECT     -> mailto:admin@domain atau https://domain
 *
 * Tanpa kunci, pengiriman dilewati (bukan galat fatal): notifikasi tetap
 * tersimpan di database dan bisa dibaca di panel notifikasi aplikasi.
 */
import { createPrivateKey, sign } from 'node:crypto';

const enc = new TextEncoder();

export class PushConfigError extends Error {}

/* ------------------------------------------------------------------ base64url */

export function toBase64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str) {
  if (!str) return new Uint8Array(0);
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/* -------------------------------------------------------------------- VAPID */

/** Buat JWT ES256 bertanda tangan untuk header Authorization VAPID. */
export async function buildVapidHeaders(endpoint, config, nowSeconds = Math.floor(Date.now() / 1000)) {
  const { publicKey, privateKey, subject } = config;
  if (!publicKey || !privateKey) {
    throw new PushConfigError('Kunci VAPID belum disetel');
  }

  const pub = fromBase64Url(publicKey);
  if (pub.length !== 65) {
    throw new PushConfigError('VAPID_PUBLIC_KEY harus 65 byte (P-256 tanpa kompresi)');
  }
  const x = toBase64Url(pub.slice(1, 33));
  const y = toBase64Url(pub.slice(33, 65));
  const d = toBase64Url(fromBase64Url(privateKey));

  const keyObject = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d, x, y }, format: 'jwk' });

  const audience = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const claims = {
    aud: audience,
    exp: nowSeconds + 12 * 60 * 60,
    sub: subject || 'mailto:admin@amanah.local'
  };
  const unsigned = `${toBase64Url(enc.encode(JSON.stringify(header)))}.${toBase64Url(enc.encode(JSON.stringify(claims)))}`;

  // ES256: tanda tangan JOSE = r || s (ieee-p1363), bukan DER
  const signature = sign('sha256', enc.encode(unsigned), { key: keyObject, dsaEncoding: 'ieee-p1363' });

  return {
    Authorization: `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey}`,
    'Crypto-Key': `p256ecdsa=${publicKey}`
  };
}

/* ------------------------------------------------------- enkripsi payload */

/** Enkripsi payload JSON menjadi badan permintaan aes128gcm (RFC 8291). */
export async function encryptPayload(subscription, payloadText) {
  const uaPublic = fromBase64Url(subscription.keys?.p256dh || subscription.p256dh);
  const authSecret = fromBase64Url(subscription.keys?.auth || subscription.auth);
  if (uaPublic.length !== 65) throw new PushConfigError('Kunci p256dh langganan tidak valid');
  if (authSecret.length !== 16) throw new PushConfigError('Kunci auth langganan tidak valid');

  const salt = crypto.getRandomValues(new Uint8Array(16));

  const asKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits'
  ]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeyPair.privateKey, 256)
  );

  // PRK_key = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua || as, L=32)
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintext = concatBytes(enc.encode(payloadText), new Uint8Array([0x02])); // delimiter padding
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext)
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const idLength = new Uint8Array([asPublic.length]);

  return concatBytes(salt, recordSize, idLength, asPublic, ciphertext);
}

async function hkdf(salt, ikm, info, length) {
  const baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    baseKey,
    length * 8
  );
  return new Uint8Array(bits);
}

/* ---------------------------------------------------------------- pengiriman */

/**
 * Kirim satu push. Mengembalikan { ok, skipped, status, gone, reason }.
 * `gone: true` berarti langganan sudah tidak valid (404/410) dan harus dinonaktifkan.
 */
export async function sendWebPush(subscription, payload, config, fetchImpl = fetch) {
  if (!config || !config.publicKey || !config.privateKey) {
    return { ok: false, skipped: true, reason: 'VAPID belum dikonfigurasi' };
  }

  const endpoint = subscription.endpoint;
  const body = await encryptPayload(subscription, JSON.stringify(payload));
  const vapidHeaders = await buildVapidHeaders(endpoint, config);

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      ...vapidHeaders,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: payload.urgency || 'normal'
    },
    body
  });

  if (res.status === 404 || res.status === 410) {
    return { ok: false, gone: true, status: res.status, reason: 'Langganan kedaluwarsa' };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { ok: false, status: res.status, reason: text.slice(0, 200) || `HTTP ${res.status}` };
  }
  return { ok: true, status: res.status };
}

/** Baca konfigurasi VAPID dari environment Worker. */
export function vapidConfigFromEnv(env = {}) {
  return {
    publicKey: env.VAPID_PUBLIC_KEY || null,
    privateKey: env.VAPID_PRIVATE_KEY || null,
    subject: env.VAPID_SUBJECT || 'mailto:admin@amanah.local'
  };
}

/** Kunci publik untuk didaftarkan ke PushManager di peramban. */
export function vapidPublicKeyFromEnv(env = {}) {
  return env.VAPID_PUBLIC_KEY || null;
}
