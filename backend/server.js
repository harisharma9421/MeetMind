import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { pool } from './config/db.js';
import { ensureUploadDir } from './config/paths.js';
import { recoverInterruptedJobs } from './models/meetingModel.js';
import { recoverStalledJobs } from './models/jobModel.js';
import { initJobEventBus } from './services/jobEvents.js';
import { startWorkers } from './workers/processingWorker.js';
import authRoutes from './routes/auth.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import meetingRoutes from './routes/meeting.routes.js';
import actionItemRoutes from './routes/actionItem.routes.js';
import assistantRoutes from './routes/assistant.routes.js';
import workspaceRoutes from './routes/workspace.routes.js';
import collaborationRoutes from './routes/collaboration.routes.js';
import jobRoutes from './routes/job.routes.js';
import evaluationRoutes from './routes/evaluation.routes.js';
import datasetRoutes from './routes/dataset.routes.js';
import { errorHandler, notFound } from './middleware/error.js';

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is missing. Copy backend/.env.example to backend/.env and set a secret.');
  process.exit(1);
}

const app = express();
ensureUploadDir();

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  allowedHeaders: ['Content-Type', 'Authorization', 'x-workspace-id'],
}));
app.use(express.json({ limit: '2mb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' },
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'ok' });
  } catch (error) {
    res.status(503).json({ status: 'degraded', database: 'unavailable', error: error.message });
  }
});

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/evaluations', evaluationRoutes);
app.use('/api/datasets', datasetRoutes);
app.use('/api', dashboardRoutes);
app.use('/api', collaborationRoutes);
app.use('/api/meetings', meetingRoutes);
app.use('/api/action-items', actionItemRoutes);
app.use('/api/assistant', assistantRoutes);
app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT) || 5000;

const server = app.listen(port, async () => {
  console.log(`MeetMind API listening on http://localhost:${port}`);
  try {
    await pool.query('SELECT 1');
    await recoverInterruptedJobs();
    await recoverStalledJobs();
    initJobEventBus();
    await startWorkers();
    console.log('PostgreSQL connected.');
  } catch (error) {
    console.error('PostgreSQL is not reachable. Create the database and check DATABASE_URL.');
    console.error(error.message);
  }
});

// Allow long uploads and lossless compression of 1-hour+ recordings without Node dropping the socket.
server.requestTimeout = 30 * 60 * 1000;
server.headersTimeout = 5 * 60 * 1000;
server.keepAliveTimeout = 65 * 1000;
