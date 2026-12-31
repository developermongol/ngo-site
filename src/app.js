import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { ROOT, UPLOAD_DIR, settings } from './db.js';
import { loadUser, sameOrigin } from './auth.js';
import * as lib from './lib.js';
import publicRoutes from './routes/public.js';
import accountRoutes from './routes/account.js';
import learnRoutes from './routes/learn.js';
import adminRoutes from './routes/admin.js';

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(ROOT, 'views'));
app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));
app.disable('x-powered-by');

const https = process.env.NODE_ENV === 'production';
app.use(helmet({
  // no-referrer үед YouTube тоглуулагч болон маягтын Origin шалгалт ажиллахгүй
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  crossOriginEmbedderPolicy: false,
  strictTransportSecurity: https,
  contentSecurityPolicy: {
    directives: {
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      mediaSrc: ["'self'", 'https:'],
      frameSrc: ['https://www.youtube-nocookie.com'],
      upgradeInsecureRequests: https ? [] : null,
    },
  },
}));

const cache = { maxAge: https ? '7d' : 0 };
const mod = (p) => express.static(path.join(ROOT, 'node_modules', p), cache);
app.use('/vendor/bulma', mod('bulma/css'));
app.use('/vendor/geologica', mod('@fontsource-variable/geologica'));
app.use('/vendor/golos', mod('@fontsource-variable/golos-text'));
app.use('/uploads', express.static(UPLOAD_DIR, { ...cache, index: false }));
app.use(express.static(path.join(ROOT, 'public'), cache));

app.use(loadUser);
app.use((req, res, next) => {
  Object.assign(res.locals, {
    site: settings(), path: req.path, title: '', description: '',
    fmtDate: lib.fmtDate, fmtDateTime: lib.fmtDateTime, markdown: lib.markdown, parseVideo: lib.parseVideo,
  });
  next();
});
app.use(sameOrigin);
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.use((req, res, next) => { req.body ??= {}; next(); });

app.use(publicRoutes);
app.use(accountRoutes);
app.use(learnRoutes);
app.use('/admin', adminRoutes);

app.use((req, res, next) => next(lib.notFound()));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.locals.site ??= settings();
  res.locals.user ??= undefined;
  res.locals.path ??= req.path;
  res.status(status).render('error', {
    title: 'Алдаа', status,
    message: err instanceof lib.HttpError ? err.message
      : status >= 500 ? 'Серверт алдаа гарлаа. Түр хүлээгээд дахин оролдоно уу.' : 'Хүсэлтийг боловсруулж чадсангүй.',
  });
});

export default app;
