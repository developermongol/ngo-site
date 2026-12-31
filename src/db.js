import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
if (fs.existsSync(path.join(ROOT, '.env'))) process.loadEnvFile(path.join(ROOT, '.env'));

export const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || './data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'site.db'));
// SQLite-ийн lower() кирилл үсгийг таньдаггүй тул хайлтад өөрийн функц ашиглана.
db.function('mnlower', { deterministic: true }, (s) => String(s ?? '').toLowerCase());
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, excerpt TEXT NOT NULL,
  body TEXT NOT NULL, category TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL,
  category TEXT NOT NULL, video TEXT NOT NULL, cover TEXT NOT NULL DEFAULT '', duration TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, summary TEXT NOT NULL,
  body TEXT NOT NULL, level TEXT NOT NULL, instructor TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '',
  pass_score INTEGER NOT NULL DEFAULT 70, published INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
  position INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  video TEXT NOT NULL DEFAULT '', minutes INTEGER NOT NULL DEFAULT 10
);
CREATE TABLE IF NOT EXISTS live_sessions (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
  title TEXT NOT NULL, starts_at TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 60, url TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
  position INTEGER NOT NULL, text TEXT NOT NULL, options TEXT NOT NULL, answer INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS enrollments (
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
  created_at TEXT NOT NULL, quiz_score INTEGER, completed_at TEXT, cert_code TEXT UNIQUE, cert_name TEXT,
  PRIMARY KEY (user_id, course_id)
);
CREATE TABLE IF NOT EXISTS lesson_progress (
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons ON DELETE CASCADE,
  completed_at TEXT NOT NULL, PRIMARY KEY (user_id, lesson_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY, lesson_id INTEGER NOT NULL REFERENCES lessons ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL,
  handled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lessons_course ON lessons(course_id, position);
CREATE INDEX IF NOT EXISTS comments_lesson ON comments(lesson_id);
`);

export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function insert(table, row) {
  const k = Object.keys(row);
  return Number(run(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => '?')})`, ...Object.values(row)).lastInsertRowid);
}
export function update(table, id, row) {
  run(`UPDATE ${table} SET ${Object.keys(row).map((k) => `${k} = ?`)} WHERE id = ?`, ...Object.values(row), id);
}

export const SETTINGS = {
  org_name: 'Байгууллагын нэр', tagline: '', intro: '', about: '',
  email: '', phone: '', address: '', facebook: '', youtube: '', notice: '',
};
export const settings = () => ({
  ...SETTINGS, ...Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, r.value])),
});
export const saveSetting = (key, value) =>
  run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
