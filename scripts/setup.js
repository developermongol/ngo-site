// Админ бүртгэл үүсгэж, сан хоосон бол жишээ агуулга оруулна.
//   npm run setup -- --email admin@example.org [--no-sample]
// Нууц үгийг ADMIN_PASSWORD хувьсагчаар өгч болно. Өгөхгүй бол санамсаргүй үүсгэж нэг удаа хэвлэнэ.
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { get, insert, saveSetting } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { isEmail, uniqueSlug } from '../src/lib.js';
import * as content from './content.js';

const { values: args } = parseArgs({ options: { email: { type: 'string', default: 'admin@example.org' }, 'no-sample': { type: 'boolean' } } });
const DAY = 864e5;
const ago = (d) => new Date(Date.now() - d * DAY).toISOString();

if (get("SELECT 1 FROM users WHERE role = 'admin'")) console.log('Админ бүртгэл аль хэдийн байна.');
else {
  const email = args.email.toLowerCase();
  if (!isEmail(email)) throw new Error('Имэйл хаяг буруу байна.');
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url');
  if (password.length < 8) throw new Error('ADMIN_PASSWORD 8-аас доошгүй тэмдэгттэй байна.');
  insert('users', { name: 'Админ', email, password: await hashPassword(password), role: 'admin', created_at: ago(0) });
  console.log(`Админ үүслээ.\n  Имэйл:    ${email}\n  Нууц үг:  ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD)' : password}`);
}

const empty = !['posts', 'videos', 'courses', 'settings'].some((t) => get(`SELECT 1 FROM ${t}`));
if (args['no-sample'] || !empty) console.log('Жишээ агуулга оруулсангүй.');
else {
  for (const [k, v] of Object.entries(content.settings)) saveSetting(k, v);
  content.videos.forEach((v, i) => insert('videos', { ...v, slug: uniqueSlug('videos', v.title), published: 1, created_at: ago(1 + i * 6) }));
  content.posts.forEach((p, i) => insert('posts', { ...p, slug: uniqueSlug('posts', p.title), author: 'Редакц', published: 1, created_at: ago(2 + i * 7) }));
  content.courses.forEach(({ lessons, questions, live, ...c }, i) => {
    const course_id = insert('courses', { ...c, slug: uniqueSlug('courses', c.title), published: 1, created_at: ago(30 - i * 5) });
    lessons.forEach(([title, minutes, video, body], n) => insert('lessons', { course_id, position: n + 1, title, minutes, video, body }));
    questions.forEach(([text, opts], n) => insert('questions', {
      course_id, position: n + 1, text, answer: opts.findIndex((o) => o.startsWith('*')), options: JSON.stringify(opts.map((o) => o.replace(/^\*/, ''))),
    }));
    if (live) {
      // Долоо хоногийн дараах өдрийн 19:00 (Улаанбаатар) = 11:00 UTC
      const at = new Date(Date.now() + 7 * DAY); at.setUTCHours(11, 0, 0, 0);
      insert('live_sessions', { course_id, title: live[0], minutes: live[1], url: live[2], starts_at: at.toISOString() });
    }
  });
  console.log('Жишээ агуулга орлоо.');
}
