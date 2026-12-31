import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { get, run } from './db.js';
import { now, HttpError } from './lib.js';

const scrypt = promisify(crypto.scrypt);
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const COOKIE = 'sid';
const DAYS = 30;

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 64)).toString('hex')}`;
}
const DUMMY = await hashPassword(crypto.randomUUID());
export async function checkPassword(pw, stored) {
  // Бүртгэлгүй имэйл дээр ч ижил хугацаа зарцуулж, имэйл бүртгэлтэй эсэхийг задруулахгүй.
  const [salt, hash] = (stored || DUMMY).split(':');
  const ok = crypto.timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
  return ok && !!stored;
}

const cookieOpts = () => ({
  httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/',
});
export function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires_at < ?', now());
  run('INSERT INTO sessions VALUES (?, ?, ?)', sha(token), userId, new Date(Date.now() + DAYS * 864e5).toISOString());
  res.cookie(COOKIE, token, { ...cookieOpts(), maxAge: DAYS * 864e5 });
}
const readToken = (req) => (req.headers.cookie || '').match(/(?:^|;\s*)sid=([\w-]+)/)?.[1];
export function endSession(req, res) {
  const t = readToken(req);
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  res.clearCookie(COOKIE, cookieOpts());
}
export function loadUser(req, res, next) {
  const t = readToken(req);
  req.user = t
    ? get(`SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ?`, sha(t), now())
    : undefined;
  res.locals.user = req.user;
  next();
}

export function requireUser(req, res, next) {
  if (req.user) return next();
  const back = req.method === 'GET' ? req.originalUrl : '/dashboard';
  res.redirect(`/login?next=${encodeURIComponent(back)}`);
}
export function requireAdmin(req, res, next) {
  if (!req.user) return requireUser(req, res, next);
  next(req.user.role === 'admin' ? undefined : new HttpError(403, 'Энэ хэсэгт зөвхөн админ нэвтэрнэ'));
}

/** Өөр сайтаас илгээсэн маягтыг хүлээж авахгүй (CSRF). */
export function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const site = req.get('sec-fetch-site');
  let ok = site === 'same-origin';
  if (!site) try { ok = new URL(req.get('origin')).host === req.get('host'); } catch { ok = false; }
  next(ok ? undefined : new HttpError(403, 'Хүсэлтийг баталгаажуулж чадсангүй. Хуудсаа дахин ачаална уу.'));
}

/** Нэг хаягаас ирэх оролдлогыг хязгаарлах энгийн тоолуур (нэг процесст хүчинтэй). */
export function limiter(max, minutes) {
  const hits = new Map();
  setInterval(() => { for (const [k, v] of hits) if (v.until < Date.now()) hits.delete(k); }, 60e3).unref();
  return (req, res, next) => {
    const e = hits.get(req.ip);
    const cur = e && e.until > Date.now() ? e : { n: 0, until: Date.now() + minutes * 60e3 };
    cur.n++;
    hits.set(req.ip, cur);
    next(cur.n > max ? new HttpError(429, `Хэт олон оролдлого хийлээ. ${minutes} минутын дараа дахин оролдоно уу.`) : undefined);
  };
}
