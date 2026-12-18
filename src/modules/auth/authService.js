import { generateId, hashPassword, verifyPassword, generateToken, hashToken } from '../../core/crypto.js';

export class AuthService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Registrasi pengguna baru
   */
  async register({ email, phone, password, fullName }) {
    if (!email && !phone) {
      throw new Error('Email atau nomor telepon wajib diisi');
    }
    if (!password || password.length < 8) {
      throw new Error('Password minimal 8 karakter');
    }
    if (!fullName || fullName.trim().length === 0) {
      throw new Error('Nama lengkap wajib diisi');
    }

    const cleanEmail = email ? email.trim().toLowerCase() : null;
    const cleanPhone = phone ? phone.trim() : null;

    // Cek duplikasi
    if (cleanEmail) {
      const existing = this.db.prepare('SELECT id FROM users WHERE email = ?').bind(cleanEmail).first();
      if (existing) throw new Error('Email sudah terdaftar');
    }
    if (cleanPhone) {
      const existing = this.db.prepare('SELECT id FROM users WHERE phone = ?').bind(cleanPhone).first();
      if (existing) throw new Error('Nomor telepon sudah terdaftar');
    }

    const userId = generateId('usr');
    const pwdHash = await hashPassword(password);

    this.db.prepare(`
      INSERT INTO users (id, email, phone, password_hash, full_name, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `).bind(userId, cleanEmail, cleanPhone, pwdHash, fullName.trim()).run();

    return {
      id: userId,
      email: cleanEmail,
      phone: cleanPhone,
      fullName: fullName.trim()
    };
  }

  /**
   * Login pengguna & penerbitan token sesi
   */
  async login({ identifier, password, deviceName, userAgent, ipAddress }) {
    if (!identifier || !password) {
      throw new Error('Identitas login dan password wajib diisi');
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const user = this.db.prepare(`
      SELECT id, email, phone, password_hash, full_name, is_active
      FROM users
      WHERE email = ? OR phone = ?
    `).bind(cleanIdentifier, identifier.trim()).first();

    if (!user) {
      throw new Error('Kredensial tidak valid');
    }

    if (!user.is_active) {
      throw new Error('Akun dinonaktifkan');
    }

    const isValid = await verifyPassword(password, user.password_hash);
    if (!isValid) {
      throw new Error('Kredensial tidak valid');
    }

    const token = generateToken();
    const tokenDigest = await hashToken(token);
    const sessionId = generateId('ses');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    this.db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, device_name, user_agent, ip_address, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(sessionId, user.id, tokenDigest, deviceName || 'Perangkat Web', userAgent || null, ipAddress || null, expiresAt).run();

    return {
      token,
      sessionId,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        fullName: user.full_name
      }
    };
  }

  /**
   * Verifikasi token sesi
   */
  async validateSession(token) {
    if (!token) return null;
    const tokenDigest = await hashToken(token);
    const nowIso = new Date().toISOString();

    const row = this.db.prepare(`
      SELECT s.id AS session_id, s.expires_at, s.revoked_at,
             u.id AS user_id, u.email, u.phone, u.full_name, u.is_active
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active = 1
    `).bind(tokenDigest, nowIso).first();

    if (!row) return null;

    return {
      sessionId: row.session_id,
      user: {
        id: row.user_id,
        email: row.email,
        phone: row.phone,
        fullName: row.full_name
      }
    };
  }

  /**
   * Logout (cabut sesi aktif)
   */
  async logout(token) {
    if (!token) return false;
    const tokenDigest = await hashToken(token);
    const nowIso = new Date().toISOString();
    const res = this.db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE token_hash = ? AND revoked_at IS NULL
    `).bind(nowIso, tokenDigest).run();
    return res.meta.changes > 0;
  }

  /**
   * Cabut seluruh sesi pengguna (misal reset kredensial)
   */
  async revokeAllSessions(userId) {
    const nowIso = new Date().toISOString();
    this.db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE user_id = ? AND revoked_at IS NULL
    `).bind(nowIso, userId).run();
  }
}
