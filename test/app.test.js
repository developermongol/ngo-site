import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngo-'));
process.env.DATA_DIR = dir;
process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = 'admin-pass-1';
process.argv.length = 2;
await import('../scripts/setup.js');
const { default: app } = await import('../src/app.js');
const { get, all } = await import('../src/db.js');
const { parseVideo, markdown, safeNext, slugify, fromLocalInput, toLocalInput } = await import('../src/lib.js');

let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); server.closeAllConnections(); });

function client() {
  let cookie = '';
  const go = async (url, opt = {}) => {
    const r = await fetch(base + url, { redirect: 'manual', ...opt, headers: { cookie, origin: base, ...opt.headers } });
    const c = r.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return { status: r.status, to: r.headers.get('location'), text: await r.text() };
  };
  return {
    get: (u) => go(u),
    post: (u, data = {}, headers) => go(u, { method: 'POST', body: data instanceof FormData ? data : new URLSearchParams(data), headers }),
  };
}
const admin = client();
const login = () => admin.post('/login', { email: 'admin@example.org', password: 'admin-pass-1' });

test('туслах функцууд', () => {
  assert.equal(parseVideo('https://www.youtube.com/watch?v=abcdefghijk&t=3').src, 'https://www.youtube-nocookie.com/embed/abcdefghijk');
  assert.equal(parseVideo('https://youtu.be/abcdefghijk').type, 'youtube');
  assert.equal(parseVideo('javascript:alert(1)'), null);
  assert.equal(parseVideo('/uploads/../x.mp4'), null);
  assert.doesNotMatch(markdown('<script>x</script><img src=x onerror=y>'), /script|onerror/);
  assert.doesNotMatch(markdown('[a](javascript:z) <a href="javascript:z" onclick="x">q</a>'), /javascript|onclick/);
  for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', undefined]) assert.equal(safeNext(bad), '/dashboard');
  assert.equal(slugify('Өнөөдөр Ү!'), 'unuudur-u');
  assert.equal(toLocalInput(fromLocalInput('2027-01-05T19:00')), '2027-01-05T19:00');
});

test('нийтийн хуудсууд нээгдэнэ', async () => {
  const c = client();
  const urls = ['/', '/about', '/courses', '/videos', '/blog', '/contact', '/login', '/register'];
  for (const [t, u] of [['posts', 'blog'], ['videos', 'videos'], ['courses', 'courses']]) urls.push(...all(`SELECT slug FROM ${t}`).map((x) => `/${u}/${x.slug}`));
  for (const u of urls) assert.equal((await c.get(u)).status, 200, u);
  assert.equal((await c.get('/blog/baihgui')).status, 404);
  assert.match((await c.get('/blog?q=' + encodeURIComponent('ОНЛАЙН ЗАЛИЛАН'))).text, /Онлайн залиланг таних/);
});

test('элсэхээс гэрчилгээ хүртэл', async () => {
  const c = client();
  const course = get("SELECT * FROM courses WHERE title LIKE 'Цахим%'");
  const lessons = all('SELECT * FROM lessons WHERE course_id = ? ORDER BY position', course.id);
  const qs = all('SELECT * FROM questions WHERE course_id = ?', course.id);
  const L = `/learn/${course.slug}`;
  assert.match((await c.get(`${L}/${lessons[0].id}`)).to, /^\/login/);
  assert.equal((await c.post('/register', { name: 'Тест Хүн', email: 'T@Example.org', password: 'short' })).status, 400);
  assert.equal((await c.post('/register', { name: 'Тест Хүн', email: 'T@Example.org', password: 'long-enough' })).status, 302);
  // Элсээгүй бол хичээл, шууд хичээлийн холбоос харагдахгүй
  assert.equal((await c.get(`${L}/${lessons[0].id}`)).to, `/courses/${course.slug}`);
  assert.doesNotMatch((await c.get(`/courses/${course.slug}`)).text, /meet\.example/);
  assert.equal((await c.post(`/courses/${course.slug}/enroll`)).to, `${L}/${lessons[0].id}`);
  assert.match((await c.get(`/courses/${course.slug}`)).text, /meet\.example/);
  const answers = (ok) => Object.fromEntries(qs.map((q) => [`q${q.id}`, ok ? q.answer : (q.answer + 1) % 3]));
  assert.equal((await c.post(`${L}/quiz`, answers(true))).status, 403);
  for (const l of lessons) { assert.equal((await c.get(`${L}/${l.id}`)).status, 200); await c.post(`${L}/${l.id}/complete`); }
  const enr = () => get("SELECT e.* FROM enrollments e JOIN users u ON u.id = e.user_id WHERE u.email = 't@example.org'");
  assert.match((await c.post(`${L}/quiz`, answers(false))).text, /Буруу хариулсан/);
  assert.equal(enr().cert_code, null);
  assert.match((await c.post(`${L}/quiz`, answers(true))).text, /Та тэнцлээ/);
  assert.match((await client().get(`/certificate/${enr().cert_code}`)).text, /Тест Хүн/);
  await c.post(`${L}/${lessons[0].id}/comments`, { body: '<b>асуулт</b>' });
  assert.match((await c.get(`${L}/${lessons[0].id}`)).text, /&lt;b&gt;асуулт/);
  assert.equal((await c.get('/dashboard')).status, 200);
  assert.equal((await c.get('/admin')).status, 403);
  assert.equal((await c.post('/admin/posts', { title: 'x' })).status, 403);
});

test('өөр сайтаас ирсэн POST-ыг хаана', async () => {
  const c = client();
  assert.equal((await c.post('/contact', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await c.post('/contact', { name: 'А', email: 'a@b.mn', body: 'Сайн уу' })).to, '/contact?sent');
});

test('админ агуулга удирдана', async () => {
  assert.equal((await login()).to, '/dashboard');
  for (const u of ['', '/posts', '/videos', '/courses', '/users', '/messages', '/settings', '/posts/new', '/videos/new', '/courses/new', '/posts/1', '/courses/1', '/lessons/1', '/questions/1', '/live_sessions/1', '/lessons/new?course=1', '/live_sessions/new?course=1', '/questions/new?course=1'])
    assert.equal((await admin.get('/admin' + u)).status, 200, u);
  const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) v instanceof Blob ? f.set(k, v, 'a.bin') : f.set(k, v); return f; };

  // Ноорог нийтэд харагдахгүй
  await admin.post('/admin/posts', form({ title: 'Ноорог бичлэг', category: 'Мэдээ', excerpt: 'э', body: 'б' }));
  assert.equal((await client().get('/blog/noorog-bichleg')).status, 404);
  assert.equal((await admin.get('/blog/noorog-bichleg')).status, 200);

  // Видео файл оруулж, устгахад файл мөн арилна
  const vid = { title: 'Файл', category: 'Мэдээ', description: 'т', published: '1' };
  assert.equal((await admin.post('/admin/videos', form({ ...vid, video: 'https://example.org/page' }))).status, 400);
  assert.equal((await admin.post('/admin/videos', form({ ...vid, video_file: new Blob(['x'], { type: 'text/html' }) }))).status, 400);
  assert.equal((await admin.post('/admin/videos', form({ ...vid, video_file: new Blob(['x'], { type: 'video/mp4' }) }))).status, 302);
  const v = get("SELECT * FROM videos WHERE slug = 'fail'");
  assert.equal((await client().get(v.video)).status, 200);
  await admin.post(`/admin/videos/${v.id}/delete`);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'uploads')), []);

  // Асуулт яг нэг зөв хариулттай
  assert.equal((await admin.post('/admin/questions', form({ course_id: 1, text: 'а', position: 9, options: 'а\nб' }))).status, 400);
  assert.equal((await admin.post('/admin/questions', form({ course_id: 1, text: 'а', position: 9, options: 'а\n* б' }))).status, 302);
  assert.equal(get('SELECT answer FROM questions WHERE position = 9').answer, 1);

  const id = get("SELECT id FROM users WHERE email = 't@example.org'").id;
  const temp = (await admin.post(`/admin/users/${id}/reset`)).text.match(/<code>(.+?)<\/code>/)[1];
  assert.equal((await client().post('/login', { email: 't@example.org', password: temp })).status, 302);
  assert.equal((await client().post('/login', { email: 't@example.org', password: 'long-enough' })).status, 401);
});
