import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { get } from './db.js';

export const now = () => new Date().toISOString();

export const markdown = (src) =>
  sanitizeHtml(marked.parse(src || '', { breaks: true }), {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
    allowedAttributes: { a: ['href', 'title'], img: ['src', 'alt'] },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    // Хуудасны ганц h1 гарчигтай давхцуулахгүй
    transformTags: { h1: 'h2' },
  });

const LATIN = Object.fromEntries(
  'а a,б b,в v,г g,д d,е ye,ё yo,ж j,з z,и i,й i,к k,л l,м m,н n,о o,ө u,п p,р r,с s,т t,у u,ү u,ф f,х kh,ц ts,ч ch,ш sh,щ sh,ъ ,ы y,ь i,э e,ю yu,я ya'
    .split(',').map((p) => p.split(' ')),
);
export function slugify(text) {
  return [...text.toLowerCase()].map((c) => LATIN[c] ?? c).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'item';
}
export function uniqueSlug(table, title, id = 0) {
  const base = slugify(title);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!get(`SELECT 1 FROM ${table} WHERE slug = ? AND id <> ?`, slug, id)) return slug;
  }
}

// Монгол улс зуны цагт шилждэггүй тул UTC+8 тогтмол.
const UB = 8 * 3600e3;
const ub = (iso) => new Date(new Date(iso).getTime() + UB);
const two = (n) => String(n).padStart(2, '0');
export const fmtDate = (iso) => {
  const d = ub(iso);
  return `${d.getUTCFullYear()} оны ${d.getUTCMonth() + 1}-р сарын ${d.getUTCDate()}`;
};
const DAYS = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'];
export const fmtDateTime = (iso) => {
  const d = ub(iso);
  return `${d.getUTCMonth() + 1}-р сарын ${d.getUTCDate()}, ${DAYS[d.getUTCDay()]} гараг ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};
export const toLocalInput = (iso) => (iso ? ub(iso).toISOString().slice(0, 16) : '');
export const fromLocalInput = (v) => {
  const d = new Date(`${v}:00+08:00`);
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v) && !isNaN(d) ? d.toISOString() : null;
};

/** YouTube холбоос, эсвэл видео файлын хаягийг таньж тоглуулагчийн төрөл буцаана. */
export function parseVideo(src) {
  if (!src) return null;
  if (/^\/(uploads|media)\/[\w.-]+$/.test(src)) return { type: 'file', src };
  let url;
  try { url = new URL(src); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com')
    id = url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
  if (id) return /^[\w-]{11}$/.test(id) ? { type: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  return url.protocol === 'https:' && /\.(mp4|webm)$/i.test(url.pathname) ? { type: 'file', src } : null;
}

export const isHttpUrl = (v) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } };
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 200;
export const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Зөвхөн энэ сайт доторх хаяг руу буцаана. */
export const safeNext = (v) => (typeof v === 'string' && /^\/(?![/\\])[^\s\\]*$/.test(v) ? v : '/dashboard');

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const notFound = () => new HttpError(404, 'Хуудас олдсонгүй');
