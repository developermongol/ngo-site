import { Router } from 'express';
import crypto from 'node:crypto';
import { all, get, insert, run } from '../db.js';
import { limiter, requireUser } from '../auth.js';
import { HttpError, notFound, now, str } from '../lib.js';
import { COURSE_LIST } from './public.js';

const r = Router();

function findCourse(req) {
  const c = get('SELECT * FROM courses WHERE slug = ?', req.params.slug);
  if (!c || (!c.published && req.user?.role !== 'admin')) throw notFound();
  return c;
}
/** Хичээлүүдийг тухайн хэрэглэгчийн үзсэн эсэхтэй нь хамт авна. */
const lessonsFor = (courseId, userId = 0) =>
  all(`SELECT l.*, p.completed_at AS done FROM lessons l
       LEFT JOIN lesson_progress p ON p.lesson_id = l.id AND p.user_id = ?
       WHERE l.course_id = ? ORDER BY l.position, l.id`, userId, courseId);
const enrollment = (userId, courseId) => get('SELECT * FROM enrollments WHERE user_id = ? AND course_id = ?', userId, courseId);
const NOT_ENROLLED = { quiz_score: null, cert_code: null };
const questionsFor = (courseId) =>
  all('SELECT * FROM questions WHERE course_id = ? ORDER BY position, id', courseId).map((q) => ({ ...q, options: JSON.parse(q.options) }));

/** Бүх хичээл үзсэн, шалгалт (байвал) тэнцсэн үед гэрчилгээ олгоно. */
function tryComplete(user, course) {
  const e = enrollment(user.id, course.id);
  if (!e) return false;
  if (e.completed_at) return true;
  const lessons = lessonsFor(course.id, user.id);
  if (!lessons.length || lessons.some((l) => !l.done)) return false;
  const quiz = get('SELECT 1 FROM questions WHERE course_id = ?', course.id);
  if (quiz && (e.quiz_score ?? -1) < course.pass_score) return false;
  run('UPDATE enrollments SET completed_at = ?, cert_code = ?, cert_name = ? WHERE user_id = ? AND course_id = ?',
    now(), crypto.randomBytes(6).toString('hex').toUpperCase(), user.name, user.id, course.id);
  return true;
}

r.get('/courses', (req, res) => res.render('courses', { title: 'Зайн сургалт', courses: all(`${COURSE_LIST} ORDER BY c.created_at DESC`) }));

r.get('/courses/:slug', (req, res) => {
  const course = findCourse(req);
  const lessons = lessonsFor(course.id, req.user?.id);
  res.render('course', {
    course, lessons, title: course.title, description: course.summary,
    enrolled: req.user && enrollment(req.user.id, course.id),
    next: lessons.find((l) => !l.done) || lessons[0],
    quizCount: get('SELECT COUNT(*) AS n FROM questions WHERE course_id = ?', course.id).n,
    live: all(`SELECT * FROM live_sessions WHERE course_id = ?
      AND julianday(starts_at) + minutes / 1440.0 > julianday('now') ORDER BY starts_at`, course.id),
  });
});

r.post('/courses/:slug/enroll', (req, res) => {
  const course = findCourse(req);
  if (!req.user) return res.redirect(`/register?next=${encodeURIComponent(`/courses/${course.slug}`)}`);
  run('INSERT OR IGNORE INTO enrollments (user_id, course_id, created_at) VALUES (?, ?, ?)', req.user.id, course.id, now());
  const first = lessonsFor(course.id)[0];
  res.redirect(first ? `/learn/${course.slug}/${first.id}` : `/courses/${course.slug}`);
});

// Үүнээс доош зөвхөн сургалтад элссэн хүн үзнэ.
r.use('/learn/:slug', requireUser, (req, res, next) => {
  const course = findCourse(req);
  // Админ элсэлгүйгээр хичээлийг шалгаж, асуултад хариулж болно.
  if (!enrollment(req.user.id, course.id) && req.user.role !== 'admin') return res.redirect(`/courses/${course.slug}`);
  req.course = course;
  next();
});

const quizPage = (req, res, x = {}) => {
  const lessons = lessonsFor(req.course.id, req.user.id);
  const questions = questionsFor(req.course.id);
  if (!questions.length) throw notFound();
  res.render('quiz', {
    title: `Шалгалт: ${req.course.title}`, course: req.course, lessons, questions, current: 'quiz', hasQuiz: true,
    locked: lessons.some((l) => !l.done), e: enrollment(req.user.id, req.course.id) || NOT_ENROLLED, result: null, ...x,
  });
};
r.get('/learn/:slug/quiz', (req, res) => quizPage(req, res));
r.post('/learn/:slug/quiz', (req, res) => {
  const { course, user } = req;
  if (lessonsFor(course.id, user.id).some((l) => !l.done)) throw new HttpError(403, 'Эхлээд бүх хичээлээ үзэж дуусгана уу.');
  const questions = questionsFor(course.id);
  if (!questions.length) throw notFound();
  const picked = Object.fromEntries(questions.map((q) => [q.id, req.body[`q${q.id}`]]));
  const correct = questions.filter((q) => picked[q.id] === String(q.answer)).length;
  const score = Math.round((correct / questions.length) * 100);
  run('UPDATE enrollments SET quiz_score = MAX(COALESCE(quiz_score, 0), ?) WHERE user_id = ? AND course_id = ?', score, user.id, course.id);
  tryComplete(user, course);
  quizPage(req, res, { result: { score, correct, picked, passed: score >= course.pass_score } });
});

function findLesson(req) {
  const lessons = lessonsFor(req.course.id, req.user.id);
  const i = lessons.findIndex((l) => String(l.id) === req.params.id);
  if (i < 0) throw notFound();
  return { lessons, i, lesson: lessons[i] };
}
const hasQuiz = (id) => !!get('SELECT 1 FROM questions WHERE course_id = ?', id);

r.get('/learn/:slug/:id', (req, res) => {
  const { lessons, i, lesson } = findLesson(req);
  res.render('lesson', {
    title: lesson.title, course: req.course, lessons, lesson, current: lesson.id,
    prev: lessons[i - 1], next: lessons[i + 1], hasQuiz: hasQuiz(req.course.id), e: enrollment(req.user.id, req.course.id) || NOT_ENROLLED,
    comments: all(`SELECT m.*, u.name, u.role FROM comments m JOIN users u ON u.id = m.user_id
      WHERE m.lesson_id = ? ORDER BY m.created_at`, lesson.id),
  });
});
r.post('/learn/:slug/:id/complete', (req, res) => {
  const { lessons, i, lesson } = findLesson(req);
  run('INSERT OR IGNORE INTO lesson_progress VALUES (?, ?, ?)', req.user.id, lesson.id, now());
  const finished = tryComplete(req.user, req.course);
  const base = `/learn/${req.course.slug}`;
  if (lessons[i + 1]) return res.redirect(`${base}/${lessons[i + 1].id}`);
  const missed = lessons.find((l) => !l.done && l.id !== lesson.id);
  if (missed) return res.redirect(`${base}/${missed.id}`);
  res.redirect(!finished && hasQuiz(req.course.id) ? `${base}/quiz` : `/courses/${req.course.slug}`);
});
r.post('/learn/:slug/:id/comments', limiter(20, 10), (req, res) => {
  const { lesson } = findLesson(req);
  const body = str(req.body.body, 2000);
  if (body) insert('comments', { lesson_id: lesson.id, user_id: req.user.id, body, created_at: now() });
  res.redirect(`/learn/${req.course.slug}/${lesson.id}#questions`);
});
r.post('/learn/:slug/:id/comments/:cid/delete', (req, res) => {
  const { lesson } = findLesson(req);
  run('DELETE FROM comments WHERE id = ? AND lesson_id = ? AND (user_id = ? OR ?)',
    req.params.cid, lesson.id, req.user.id, req.user.role === 'admin' ? 1 : 0);
  res.redirect(`/learn/${req.course.slug}/${lesson.id}#questions`);
});

r.get('/certificate/:code', (req, res) => {
  const cert = get(`SELECT e.cert_code, e.cert_name, e.completed_at, c.title, c.instructor,
    (SELECT SUM(minutes) FROM lessons l WHERE l.course_id = c.id) AS minutes
    FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.cert_code = ?`, str(req.params.code).toUpperCase());
  if (!cert) throw new HttpError(404, 'Ийм дугаартай гэрчилгээ олдсонгүй');
  res.render('certificate', { title: 'Гэрчилгээ', cert });
});

export default r;
