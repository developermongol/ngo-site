import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { all, get, insert, run, saveSetting, SETTINGS, update, UPLOAD_DIR } from '../db.js';
import { hashPassword, requireAdmin } from '../auth.js';
import { fromLocalInput, HttpError, isEmail, isHttpUrl, notFound, now, parseVideo, str, toLocalInput, uniqueSlug } from '../lib.js';

const r = Router();
r.use(requireAdmin);

const EXT = {
  image: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' },
  video: { 'video/mp4': '.mp4', 'video/webm': '.webm' },
};
const MAX_MB = 500;
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, f, cb) => cb(null, crypto.randomUUID() + EXT[f.fieldname === 'cover_file' ? 'image' : 'video'][f.mimetype]),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, f, cb) => {
    const kind = f.fieldname === 'cover_file' ? 'image' : 'video';
    cb(EXT[kind][f.mimetype] ? null : new HttpError(400, kind === 'image' ? 'Зураг JPG, PNG, WebP байна.' : 'Видео MP4, WebM байна.'), true);
  },
}).fields([{ name: 'cover_file', maxCount: 1 }, { name: 'video_file', maxCount: 1 }]);
const receive = (req, res, next) =>
  upload(req, res, (err) => next(err?.code === 'LIMIT_FILE_SIZE' ? new HttpError(413, `Файл ${MAX_MB} MB-аас бага байна.`) : err));

// ---- Агуулгын төрлүүд: жагсаалт ба маягтыг энэ тодорхойлолтоос үүсгэнэ ----
const T = (name, label, x = {}) => ({ name, label, type: 'text', required: true, ...x });
const cover = T('cover', 'Нүүр зураг', { type: 'image', required: false });
const published = T('published', 'Сайтад нийтлэх', { type: 'checkbox', required: false });
const position = T('position', 'Дараалал', { type: 'number', min: 1 });
const video = (required) => T('video', 'Видео', { type: 'video', required, help: 'YouTube холбоос тавих, эсвэл MP4/WebM файл оруулна.' });
const MD = 'Markdown хэрэглэж болно: ## дэд гарчиг, **тод**, - жагсаалт, [холбоос](https://...)';

const R = {
  posts: {
    title: 'Блог', one: 'Нийтлэл', slug: true, view: '/blog/',
    fields: [T('title', 'Гарчиг'), T('category', 'Ангилал', { suggest: true }), T('author', 'Зохиогч', { required: false }),
      T('excerpt', 'Товч агуулга', { type: 'textarea', max: 400 }), T('body', 'Агуулга', { type: 'markdown', help: MD }), cover, published],
  },
  videos: {
    title: 'Видео', one: 'Видео', slug: true, view: '/videos/',
    fields: [T('title', 'Гарчиг'), T('category', 'Ангилал', { suggest: true }), video(true),
      T('duration', 'Үргэлжлэх хугацаа', { required: false, help: 'Жишээ нь 4:35' }),
      T('description', 'Тайлбар', { type: 'textarea', max: 3000 }), cover, published],
  },
  courses: {
    title: 'Сургалт', one: 'Сургалт', slug: true, view: '/courses/',
    fields: [T('title', 'Нэр'), T('summary', 'Товч тайлбар', { type: 'textarea', max: 400 }),
      T('level', 'Түвшин', { type: 'select', options: ['Анхан шат', 'Дунд шат', 'Ахисан шат'] }),
      T('instructor', 'Багш', { required: false }), T('body', 'Дэлгэрэнгүй', { type: 'markdown', help: MD }),
      T('pass_score', 'Шалгалтын тэнцэх оноо, %', { type: 'number', min: 1, max: 100, def: 70 }), cover, published],
  },
  lessons: {
    title: 'Хичээл', one: 'Хичээл', child: true,
    fields: [T('title', 'Гарчиг'), position, T('minutes', 'Хугацаа, минут', { type: 'number', min: 1, def: 10 }),
      video(false), T('body', 'Хичээлийн агуулга', { type: 'markdown', help: MD })],
  },
  live_sessions: {
    title: 'Шууд хичээл', one: 'Шууд хичээл', child: true,
    fields: [T('title', 'Сэдэв'), T('starts_at', 'Эхлэх цаг (Улаанбаатар)', { type: 'datetime' }),
      T('minutes', 'Хугацаа, минут', { type: 'number', min: 1, def: 60 }),
      T('url', 'Холбоос', { type: 'url', help: 'Zoom, Google Meet, Teams зэрэг. Зөвхөн элссэн суралцагчид харагдана.' })],
  },
  questions: {
    title: 'Шалгалтын асуулт', one: 'Асуулт', child: true,
    fields: [T('text', 'Асуулт', { type: 'textarea', max: 1000 }), position,
      T('options', 'Хариултууд', { type: 'options', help: 'Мөр бүрт нэг хариулт бичнэ. Зөв хариултын өмнө * тавина.' })],
  },
};
r.param('res', (req, res, next, name) => {
  if (!Object.hasOwn(R, name)) return next('route');
  req.R = { ...R[name], name };
  next();
});

function parseForm(def, req, old) {
  const row = {}, errors = [];
  for (const f of def.fields) {
    const raw = req.body?.[f.name];
    let v;
    if (f.type === 'checkbox') v = raw ? 1 : 0;
    else if (f.type === 'number') {
      v = Number(raw);
      if (!Number.isInteger(v) || v < (f.min ?? 0) || v > (f.max ?? 100000)) errors.push(`«${f.label}» талбарт зөв тоо оруулна уу.`);
    } else if (f.type === 'datetime') {
      v = fromLocalInput(str(raw));
      if (!v) errors.push(`«${f.label}» талбарт огноо, цаг сонгоно уу.`);
    } else if (f.type === 'options') {
      const lines = str(raw, 5000).split('\n').map((s) => s.trim()).filter(Boolean);
      const right = lines.flatMap((s, i) => (s.startsWith('*') ? [i] : []));
      const opts = lines.map((s) => s.replace(/^\*\s*/, ''));
      if (opts.length < 2 || right.length !== 1 || opts.some((o) => !o))
        errors.push('Хоёроос доошгүй хариулт бичиж, яг нэгийг нь * тэмдгээр зөв гэж тэмдэглэнэ үү.');
      v = JSON.stringify(opts);
      row.answer = right[0] ?? 0;
    } else if (f.type === 'image') {
      const file = req.files?.cover_file?.[0];
      v = file ? `/uploads/${file.filename}` : req.body?.cover_remove ? '' : old?.[f.name] ?? '';
    } else if (f.type === 'video') {
      const file = req.files?.video_file?.[0];
      v = file ? `/uploads/${file.filename}` : str(raw, 500);
      if (v && !parseVideo(v)) errors.push('Видеоны холбоос танигдсангүй. YouTube холбоос эсвэл .mp4/.webm файлын https хаяг оруулна уу.');
    } else {
      v = str(raw, f.max ?? (f.type === 'markdown' ? 200000 : 200));
      if (f.type === 'url' && v && !isHttpUrl(v)) errors.push(`«${f.label}» http эсвэл https хаяг байна.`);
      if (f.type === 'select' && !f.options.includes(v)) errors.push(`«${f.label}» сонгоно уу.`);
    }
    if (f.required && v === '') errors.push(`«${f.label}» талбарыг бөглөнө үү.`);
    row[f.name] = v;
  }
  return { row, errors };
}
/** Өгөгдлийн сангийн утгыг маягтад харуулах хэлбэрт оруулна. */
function toForm(def, row) {
  const v = { ...row };
  if (row.starts_at) v.starts_at = toLocalInput(row.starts_at);
  if (row.options) v.options = JSON.parse(row.options).map((o, i) => (i === row.answer ? `* ${o}` : o)).join('\n');
  return v;
}
function renderForm(req, res, { v, id = null, courseId, errors = [] }, status = 200) {
  const def = req.R, extra = {};
  if (def.name === 'courses' && id) {
    extra.lessons = all('SELECT id, position, title, minutes FROM lessons WHERE course_id = ? ORDER BY position, id', id);
    extra.live = all('SELECT * FROM live_sessions WHERE course_id = ? ORDER BY starts_at', id);
    extra.questions = all('SELECT id, position, text FROM questions WHERE course_id = ? ORDER BY position, id', id);
  }
  const suggest = def.fields.some((f) => f.suggest) ? all(`SELECT DISTINCT category AS c FROM ${def.name} ORDER BY c`).map((x) => x.c) : [];
  const course = def.child ? get('SELECT id, title FROM courses WHERE id = ?', courseId) : null;
  if (def.child && !course) throw notFound();
  res.status(status).render('admin/form', {
    title: id ? `${def.one} засах` : `${def.one} нэмэх`, def, v, id, course, errors, suggest, ...extra, saved: 'saved' in req.query,
  });
}
const findRow = (req) => {
  const row = get(`SELECT * FROM ${req.R.name} WHERE id = ?`, req.params.id);
  if (!row) throw notFound();
  return row;
};
const dropUploads = (req) => {
  for (const f of Object.values(req.files || {}).flat()) fs.rm(f.path, { force: true }, () => {});
};
/** Солигдсон буюу устгасан агуулгын файлыг өөр газар ашиглаагүй бол дискнээс арилгана. */
function cleanFiles(...urls) {
  for (const u of urls) {
    if (!u?.startsWith('/uploads/')) continue;
    const used = ['posts.cover', 'videos.cover', 'videos.video', 'courses.cover', 'lessons.video']
      .some((x) => { const [t, c] = x.split('.'); return get(`SELECT 1 FROM ${t} WHERE ${c} = ?`, u); });
    if (!used) fs.rm(path.join(UPLOAD_DIR, path.basename(u)), { force: true }, () => {});
  }
}

// ---- Тусгай хуудсууд ----
r.get('/', (req, res) => {
  const n = (sql) => get(`SELECT COUNT(*) AS n FROM ${sql}`).n;
  res.render('admin/index', {
    title: 'Админ',
    stats: [
      ['Суралцагч', n("users WHERE role = 'student'"), '/admin/users'],
      ['Элсэлт', n('enrollments'), '/admin/courses'],
      ['Олгосон гэрчилгээ', n('enrollments WHERE cert_code IS NOT NULL'), '/admin/courses'],
      ['Хариулаагүй зурвас', n('messages WHERE handled = 0'), '/admin/messages'],
    ],
    courses: all(`SELECT c.id, c.title, COUNT(e.user_id) AS enrolled, COUNT(e.completed_at) AS completed
      FROM courses c LEFT JOIN enrollments e ON e.course_id = c.id GROUP BY c.id ORDER BY enrolled DESC, c.id`),
    comments: all(`SELECT m.body, m.created_at, u.name, l.title AS lesson, l.id AS lesson_id, c.slug, c.id AS course_id FROM comments m
      JOIN users u ON u.id = m.user_id JOIN lessons l ON l.id = m.lesson_id JOIN courses c ON c.id = l.course_id
      WHERE u.role <> 'admin' ORDER BY m.created_at DESC LIMIT 6`),
  });
});

const usersPage = (res, x = {}) =>
  res.render('admin/users', {
    title: 'Хэрэглэгч', reset: null, ...x,
    users: all('SELECT u.id, u.name, u.email, u.role, u.created_at, (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id) AS n FROM users u ORDER BY u.id DESC'),
  });
r.get('/users', (req, res) => usersPage(res));
r.post('/users/:id/:action', async (req, res) => {
  const u = get('SELECT id, name, role FROM users WHERE id = ?', req.params.id);
  if (!u) throw notFound();
  if (u.id === req.user.id) throw new HttpError(400, 'Өөрийн бүртгэлийг эндээс өөрчлөх боломжгүй.');
  if (req.params.action === 'role') update('users', u.id, { role: u.role === 'admin' ? 'student' : 'admin' });
  else if (req.params.action === 'delete') run('DELETE FROM users WHERE id = ?', u.id);
  else if (req.params.action === 'reset') {
    const password = crypto.randomBytes(9).toString('base64url');
    update('users', u.id, { password: await hashPassword(password) });
    run('DELETE FROM sessions WHERE user_id = ?', u.id);
    return usersPage(res, { reset: { name: u.name, password } });
  } else throw notFound();
  res.redirect('/admin/users');
});

r.get('/messages', (req, res) => res.render('admin/messages', { title: 'Зурвас', items: all('SELECT * FROM messages ORDER BY handled, created_at DESC') }));
r.post('/messages/:id/toggle', (req, res) => { run('UPDATE messages SET handled = 1 - handled WHERE id = ?', req.params.id); res.redirect('/admin/messages'); });
r.post('/messages/:id/delete', (req, res) => { run('DELETE FROM messages WHERE id = ?', req.params.id); res.redirect('/admin/messages'); });

r.get('/settings', (req, res) => res.render('admin/settings', { title: 'Тохиргоо', v: res.locals.site, errors: [], saved: 'saved' in req.query }));
r.post('/settings', (req, res) => {
  const v = Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, str(req.body[k], k === 'about' ? 50000 : 500)]));
  const errors = [];
  if (!v.org_name) errors.push('Байгууллагын нэрийг оруулна уу.');
  if (v.email && !isEmail(v.email)) errors.push('Имэйл хаягаа шалгана уу.');
  for (const k of ['facebook', 'youtube']) if (v[k] && !isHttpUrl(v[k])) errors.push('Сошиал хаяг https:// гэж эхэлнэ.');
  if (errors.length) return res.status(400).render('admin/settings', { title: 'Тохиргоо', v, errors, saved: false });
  for (const [k, val] of Object.entries(v)) saveSetting(k, val);
  res.redirect('/admin/settings?saved');
});

// ---- Нийтлэг жагсаалт, нэмэх, засах, устгах ----
r.get('/:res', (req, res) => {
  if (req.R.child) return res.redirect('/admin/courses');
  res.render('admin/list', { title: req.R.title, def: req.R, items: all(`SELECT * FROM ${req.R.name} ORDER BY created_at DESC`) });
});
r.get('/:res/new', (req, res) => {
  const courseId = Number(req.query.course) || 0;
  const v = Object.fromEntries(req.R.fields.map((f) => [f.name, f.def ?? '']));
  if ('position' in v) v.position = get(`SELECT COALESCE(MAX(position), 0) + 1 AS n FROM ${req.R.name} WHERE course_id = ?`, courseId).n;
  if ('author' in v) v.author = req.user.name;
  renderForm(req, res, { v, courseId });
});
r.post('/:res', receive, (req, res) => {
  const def = req.R, courseId = Number(req.body?.course_id) || 0;
  const { row, errors } = parseForm(def, req);
  if (def.child && !get('SELECT 1 FROM courses WHERE id = ?', courseId)) { dropUploads(req); throw notFound(); }
  if (errors.length) { dropUploads(req); return renderForm(req, res, { v: { ...req.body, cover: '' }, courseId, errors }, 400); }
  if (def.slug) { row.slug = uniqueSlug(def.name, row.title); row.created_at = now(); }
  if (def.child) row.course_id = courseId;
  const id = insert(def.name, row);
  res.redirect(def.child ? `/admin/courses/${courseId}?saved` : `/admin/${def.name}/${id}?saved`);
});
r.get('/:res/:id', (req, res) => {
  const row = findRow(req);
  renderForm(req, res, { v: toForm(req.R, row), id: row.id, courseId: row.course_id });
});
r.post('/:res/:id', receive, (req, res) => {
  const def = req.R, old = findRow(req);
  const { row, errors } = parseForm(def, req, old);
  if (errors.length) {
    dropUploads(req);
    return renderForm(req, res, { v: { ...req.body, slug: old.slug, cover: old.cover }, id: old.id, courseId: old.course_id, errors }, 400);
  }
  // Нийтэлсэн холбоос эвдрэхээс сэргийлж хаягийг (slug) өөрчлөхгүй.
  update(def.name, old.id, row);
  cleanFiles(old.cover, old.video);
  res.redirect(def.child ? `/admin/courses/${old.course_id}?saved` : `/admin/${def.name}/${old.id}?saved`);
});
r.post('/:res/:id/delete', (req, res) => {
  const old = findRow(req);
  const files = [old.cover, old.video];
  if (req.R.name === 'courses') files.push(...all('SELECT video FROM lessons WHERE course_id = ?', old.id).map((l) => l.video));
  run(`DELETE FROM ${req.R.name} WHERE id = ?`, old.id);
  cleanFiles(...files);
  res.redirect(req.R.child ? `/admin/courses/${old.course_id}` : `/admin/${req.R.name}`);
});

export default r;
