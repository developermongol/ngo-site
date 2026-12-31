import { Router } from 'express';
import { all, get, insert, run, update } from '../db.js';
import { checkPassword, endSession, hashPassword, limiter, requireUser, startSession } from '../auth.js';
import { isEmail, now, safeNext, str } from '../lib.js';

const r = Router();
const MIN = 8;
const attempts = limiter(20, 15);
const pw = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');

r.get('/login', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next));
  res.render('login', { title: 'Нэвтрэх', next: safeNext(req.query.next), error: '', v: {} });
});
r.post('/login', attempts, async (req, res) => {
  const email = str(req.body.email).toLowerCase(), next = safeNext(req.body.next);
  const user = get('SELECT * FROM users WHERE email = ?', email);
  if (!(await checkPassword(pw(req.body.password), user?.password)))
    return res.status(401).render('login', { title: 'Нэвтрэх', next, error: 'Имэйл эсвэл нууц үг буруу байна.', v: { email } });
  startSession(res, user.id);
  res.redirect(next);
});

r.get('/register', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next));
  res.render('register', { title: 'Бүртгүүлэх', next: safeNext(req.query.next), error: '', v: {} });
});
r.post('/register', attempts, async (req, res) => {
  const v = { name: str(req.body.name, 100), email: str(req.body.email).toLowerCase() };
  const password = pw(req.body.password), next = safeNext(req.body.next);
  const fail = (error) => res.status(400).render('register', { title: 'Бүртгүүлэх', next, error, v });
  if (!v.name) return fail('Овог нэрээ оруулна уу.');
  if (!isEmail(v.email)) return fail('Имэйл хаягаа шалгана уу.');
  if (password.length < MIN) return fail(`Нууц үг ${MIN}-аас доошгүй тэмдэгттэй байна.`);
  const hash = await hashPassword(password);
  if (get('SELECT 1 FROM users WHERE email = ?', v.email)) return fail('Энэ имэйл бүртгэлтэй байна. Нэвтэрч орно уу.');
  startSession(res, insert('users', { ...v, password: hash, created_at: now() }));
  res.redirect(next);
});
r.post('/logout', (req, res) => { endSession(req, res); res.redirect('/'); });

r.get('/dashboard', requireUser, (req, res) => {
  const id = req.user.id;
  res.render('dashboard', {
    title: 'Миний сургалт',
    courses: all(`SELECT c.*, e.completed_at, e.cert_code,
      (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) AS lessons,
      (SELECT COUNT(*) FROM lesson_progress p JOIN lessons l ON l.id = p.lesson_id WHERE l.course_id = c.id AND p.user_id = e.user_id) AS done
      FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.user_id = ? ORDER BY e.created_at DESC`, id),
    live: all(`SELECT s.*, c.title AS course FROM live_sessions s JOIN courses c ON c.id = s.course_id
      JOIN enrollments e ON e.course_id = c.id WHERE e.user_id = ?
      AND julianday(s.starts_at) + s.minutes / 1440.0 > julianday('now') ORDER BY s.starts_at`, id),
  });
});

const accountPage = (res, x = {}, status = 200) =>
  res.status(status).render('account', { title: 'Бүртгэлийн тохиргоо', error: '', ok: '', ...x });
r.get('/account', requireUser, (req, res) => accountPage(res, { ok: 'saved' in req.query ? 'Өөрчлөлтийг хадгаллаа.' : '' }));
r.post('/account/name', requireUser, (req, res) => {
  const name = str(req.body.name, 100);
  if (!name) return accountPage(res, { error: 'Овог нэрээ оруулна уу.' }, 400);
  update('users', req.user.id, { name });
  res.redirect('/account?saved');
});
r.post('/account/password', requireUser, attempts, async (req, res) => {
  const { password } = get('SELECT password FROM users WHERE id = ?', req.user.id);
  if (!(await checkPassword(pw(req.body.current), password))) return accountPage(res, { error: 'Одоогийн нууц үг буруу байна.' }, 400);
  if (pw(req.body.password).length < MIN) return accountPage(res, { error: `Шинэ нууц үг ${MIN}-аас доошгүй тэмдэгттэй байна.` }, 400);
  update('users', req.user.id, { password: await hashPassword(pw(req.body.password)) });
  run('DELETE FROM sessions WHERE user_id = ?', req.user.id);
  startSession(res, req.user.id);
  res.redirect('/account?saved');
});

export default r;
