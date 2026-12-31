import { Router } from 'express';
import { all, get, insert } from '../db.js';
import { limiter } from '../auth.js';
import { now, notFound, str, isEmail } from '../lib.js';

const r = Router();
export const COURSE_LIST = `SELECT c.*, (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) AS lessons,
  (SELECT COALESCE(SUM(minutes), 0) FROM lessons l WHERE l.course_id = c.id) AS minutes FROM courses c WHERE c.published = 1`;

r.get('/', (req, res) => {
  res.render('home', {
    courses: all(`${COURSE_LIST} ORDER BY c.created_at DESC LIMIT 3`),
    videos: all('SELECT * FROM videos WHERE published = 1 ORDER BY created_at DESC LIMIT 4'),
    posts: all('SELECT * FROM posts WHERE published = 1 ORDER BY created_at DESC LIMIT 3'),
    live: get(`SELECT s.title, s.starts_at, s.minutes, c.title AS course, c.slug FROM live_sessions s
      JOIN courses c ON c.id = s.course_id WHERE c.published = 1 AND s.starts_at > ? ORDER BY s.starts_at LIMIT 1`, now()),
  });
});

r.get('/about', (req, res) => res.render('about', { title: 'Бидний тухай' }));

/** Блог, видео хоёрын жагсаалт: ангилал, хайлт, хуудаслалт ижил. */
function list(table, textCol, view, title, perPage) {
  return (req, res) => {
    const cat = str(req.query.cat), q = str(req.query.q);
    const where = ['published = 1'], p = [];
    if (cat) { where.push('category = ?'); p.push(cat); }
    if (q) { where.push(`instr(mnlower(title || ' ' || ${textCol}), ?) > 0`); p.push(q.toLowerCase()); }
    const cond = where.join(' AND ');
    const pages = Math.max(1, Math.ceil(get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${cond}`, ...p).n / perPage));
    const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    res.render(view, {
      title, cat, q, page, pages,
      items: all(`SELECT * FROM ${table} WHERE ${cond} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...p, perPage, (page - 1) * perPage),
      cats: all(`SELECT DISTINCT category FROM ${table} WHERE published = 1 ORDER BY category`).map((x) => x.category),
    });
  };
}
function detail(table, view) {
  return (req, res) => {
    const item = get(`SELECT * FROM ${table} WHERE slug = ?`, req.params.slug);
    if (!item || (!item.published && req.user?.role !== 'admin')) throw notFound();
    res.render(view, {
      item, title: item.title, description: item.excerpt || item.description,
      more: all(`SELECT * FROM ${table} WHERE published = 1 AND id <> ? ORDER BY category = ? DESC, created_at DESC LIMIT 3`, item.id, item.category),
    });
  };
}
r.get('/blog', list('posts', "excerpt || ' ' || body", 'blog', 'Блог', 9));
r.get('/blog/:slug', detail('posts', 'post'));
r.get('/videos', list('videos', 'description', 'videos', 'Видео', 12));
r.get('/videos/:slug', detail('videos', 'video'));

r.get('/contact', (req, res) =>
  res.render('contact', { title: 'Холбоо барих', sent: 'sent' in req.query, error: '', v: { name: req.user?.name, email: req.user?.email } }));
r.post('/contact', limiter(8, 15), (req, res) => {
  const v = { name: str(req.body.name), email: str(req.body.email), body: str(req.body.body, 5000) };
  if (!v.name || !isEmail(v.email) || !v.body)
    return res.status(400).render('contact', { title: 'Холбоо барих', sent: false, v, error: 'Нэр, зөв имэйл хаяг, зурвасаа бүрэн бөглөнө үү.' });
  insert('messages', { ...v, created_at: now() });
  res.redirect('/contact?sent');
});

export default r;
