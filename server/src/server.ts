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

// Rate limiter for general endpoints
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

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
app.use(express.static(clientDistPath));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
    return next();
  }
  const indexPath = path.join(clientDistPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(200).send('AuditFlow Server is running. Client build in progress.');
  }
});

// Central error handler
app.use(errorHandler);

if (process.env.NODE_ENV !== 'test' && !IS_SERVERLESS) {
  app.listen(PORT, () => {
    console.log(`[AuditFlow Server] Running on http://localhost:${PORT}`);
  });
}

export default app;
