const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-please-set-in-env';
const SESSION_TTL = '12h';
const OTP_TTL_MS = 10 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

function maskEmail(email) {
  const [user, domain] = email.split('@');
  if (!user || !domain) return email;
  const visible = user.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(1, user.length - 2))}@${domain}`;
}

function generateOtp() {
  return ('' + crypto.randomInt(100000, 1000000));
}

function generateResetToken() {
  return crypto.randomBytes(24).toString('hex');
}

function signSession(librarianId, email) {
  return jwt.sign({ sub: librarianId, email, role: 'librarian' }, JWT_SECRET, { expiresIn: SESSION_TTL });
}

function requireLibrarian(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.role !== 'librarian') return res.status(403).json({ error: 'Forbidden' });
    req.librarian = { id: payload.sub, email: payload.email };
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired, please log in again' });
  }
}

async function getLibrarianByEmail(email) {
  const { rows } = await pool.query(
    'SELECT id, email, password_hash AS "passwordHash" FROM librarians WHERE email = $1',
    [email.toLowerCase()]
  );
  return rows[0] || null;
}

async function updateLibrarianPassword(email, newPassword) {
  const hash = await bcrypt.hash(newPassword, 10);
  await pool.query(
    'UPDATE librarians SET password_hash = $1, updated_at = NOW() WHERE email = $2',
    [hash, email.toLowerCase()]
  );
}

async function createOtp(email) {
  const otp = generateOtp();
  const otpHash = await bcrypt.hash(otp, 10);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await pool.query(
    `DELETE FROM password_resets WHERE email = $1 AND verified_at IS NULL AND consumed_at IS NULL`,
    [email.toLowerCase()]
  );

  const { rows } = await pool.query(
    `INSERT INTO password_resets (email, otp_hash, expires_at) VALUES ($1, $2, $3) RETURNING id`,
    [email.toLowerCase(), otpHash, expiresAt]
  );
  return { otp, resetId: rows[0].id, expiresAt };
}

async function verifyOtp(email, otp) {
  const { rows } = await pool.query(
    `SELECT id, otp_hash AS "otpHash", expires_at AS "expiresAt", verified_at AS "verifiedAt", consumed_at AS "consumedAt"
     FROM password_resets
     WHERE email = $1 AND verified_at IS NULL AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [email.toLowerCase()]
  );
  if (!rows.length) return { ok: false, reason: 'No active OTP. Request a new one.' };
  const r = rows[0];
  if (new Date(r.expiresAt).getTime() < Date.now()) {
    return { ok: false, reason: 'OTP expired. Request a new one.' };
  }
  const match = await bcrypt.compare(otp, r.otpHash);
  if (!match) return { ok: false, reason: 'Incorrect OTP.' };

  const resetToken = generateResetToken();
  const resetTokenHash = await bcrypt.hash(resetToken, 10);
  const newExpiry = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await pool.query(
    `UPDATE password_resets
     SET verified_at = NOW(), reset_token_hash = $1, expires_at = $2
     WHERE id = $3`,
    [resetTokenHash, newExpiry, r.id]
  );
  return { ok: true, resetToken };
}

async function consumeResetToken(email, resetToken) {
  const { rows } = await pool.query(
    `SELECT id, reset_token_hash AS "resetTokenHash", expires_at AS "expiresAt", consumed_at AS "consumedAt"
     FROM password_resets
     WHERE email = $1 AND verified_at IS NOT NULL AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [email.toLowerCase()]
  );
  if (!rows.length) return { ok: false, reason: 'No verified reset request. Restart the flow.' };
  const r = rows[0];
  if (new Date(r.expiresAt).getTime() < Date.now()) {
    return { ok: false, reason: 'Reset token expired. Restart the flow.' };
  }
  if (!r.resetTokenHash) return { ok: false, reason: 'Invalid reset state.' };
  const match = await bcrypt.compare(resetToken, r.resetTokenHash);
  if (!match) return { ok: false, reason: 'Invalid reset token.' };

  await pool.query('UPDATE password_resets SET consumed_at = NOW() WHERE id = $1', [r.id]);
  return { ok: true };
}

module.exports = {
  signSession,
  requireLibrarian,
  getLibrarianByEmail,
  updateLibrarianPassword,
  createOtp,
  verifyOtp,
  consumeResetToken,
  maskEmail,
  bcrypt
};
