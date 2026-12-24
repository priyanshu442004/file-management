import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import apiRoutes from './routes/api.routes';
import { errorHandler } from './middleware/errorHandler';
import { ensureSchema } from './lib/schema-guard';
import { UPLOAD_DIR, IS_SERVERLESS, readUploadedFile } from './middleware/upload';
import { SPACES_ENABLED } from './lib/storage';
import { prisma } from './lib/prisma';
import { requestContext } from './lib/request-context';

const app = express();
const PORT = process.env.PORT || 5000;

app.set('trust proxy', 1);

// Security and middleware
app.use(
  helmet({
    contentSecurityPolicy: false, // Allow local dev scripts/assets
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  cors({
    origin: '*',
    credentials: true,
  })
);

// Rate limits apply to the API only: the app's JS/CSS files are many small cached chunks, and the
// whole office usually shares one public IP, so counting them could lock everyone out.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 6000,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', limiter);
// Password guessing: 30 failed login attempts per 15 minutes per IP (successful sign-ins are not counted)
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false }));

// Who is asking and from where (audit trail)
app.use(requestContext);

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Static / Blob files for uploaded evidence & staff documents
app.get('/uploads/:filename', async (req, res, next) => {
  if (!IS_SERVERLESS && !SPACES_ENABLED) return next();
  try {
    const fileData = await readUploadedFile(req.params.filename);
    if (!fileData) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    if (fileData.mimeType) {
      res.setHeader('Content-Type', fileData.mimeType);
    }
    res.send(fileData.buffer);
  } catch (err) {
    next(err);
  }
});
app.use('/uploads', express.static(UPLOAD_DIR));

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'UP',
    system: 'Agarwal & Saxena - Chartered Accountants Audit System',
    timestamp: new Date().toISOString(),
    standards: ['SEBI LODR Regulation 33', 'SRE 2410'],
  });
});

// Main API routes
// API data is live; never let the browser or CDN serve a stale copy after a change
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
// Make sure additive schema changes exist before any query touches them
app.use('/api', (_req, res, next) => {
  ensureSchema()
    .then(() => next())
    .catch((err) => res.status(503).json({ error: `Database is not ready: ${err.message}` }));
});
app.use('/api', apiRoutes);

// Serve frontend static build in production
const clientDistCandidates = [
  path.resolve(process.cwd(), 'client/dist'),
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(__dirname, '../../../../client/dist'),
];
const clientDistPath = clientDistCandidates.find((p) => fs.existsSync(p)) || clientDistCandidates[0];
// Hashed build assets never change: let the browser keep them for a year.
//
// index.html is always sent in full. It used to carry an ETag made of its size and modification
// time, and the hosting platform gives every file of every build the same 1980 timestamp: a new
// index.html (same size, new file names inside) looked unchanged, browsers kept the old one, its
// scripts no longer existed, and the screen stayed white until a hard reload.
const indexPath = path.join(clientDistPath, 'index.html');
let indexHtml: string | null = null;
const sendIndex = (_req: express.Request, res: express.Response) => {
  if (indexHtml === null || process.env.NODE_ENV !== 'production') indexHtml = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : null;
  if (indexHtml === null) {
    res.status(200).send('AuditFlow Server is running. Client build in progress.');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(indexHtml),
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  res.end(indexHtml);
};
app.get(['/', '/index.html'], sendIndex);
app.use(
  '/assets',
  express.static(path.join(clientDistPath, 'assets'), { immutable: true, maxAge: '365d' }),
  // A file of an earlier version: say so plainly, and never let the answer be cached
  (_req, res) => {
    res.set('Cache-Control', 'no-store').status(404).type('text/plain').send('This file belongs to an earlier version of the app.');
  }
);
app.use(
  express.static(clientDistPath, {
    index: false,
    setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=86400'),
  })
);

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
    return next();
  }
  sendIndex(req, res);
});

// Central error handler
app.use(errorHandler);

if (process.env.NODE_ENV !== 'test' && !IS_SERVERLESS) {
  app.listen(PORT, () => {
    console.log(`[AuditFlow Server] Running on http://localhost:${PORT}`);
  });
  // Open the database connection and apply schema changes now, not on the first user's request
  prisma
    .$connect()
    .then(() => ensureSchema())
    .then(() => console.log('[AuditFlow Server] Database ready'))
    .catch((err) => console.error('[AuditFlow Server] Database warm-up failed:', err.message));
}

export default app;
