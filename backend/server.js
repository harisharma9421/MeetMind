import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { pool } from './config/db.js';
import { ensureUploadDir } from './config/paths.js';
import { recoverInterruptedJobs } from './models/meetingModel.js';
import authRoutes from './routes/auth.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import meetingRoutes from './routes/meeting.routes.js';
import actionItemRoutes from './routes/actionItem.routes.js';
import assistantRoutes from './routes/assistant.routes.js';
import workspaceRoutes from './routes/workspace.routes.js';
import collaborationRoutes from './routes/collaboration.routes.js';
import { errorHandler, notFound } from './middleware/error.js';

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is missing. Copy backend/.env.example to backend/.env and set a secret.');
  process.exit(1);
}

const app = express();
ensureUploadDir();

app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  allowedHeaders: ['Content-Type', 'Authorization', 'x-workspace-id'],
}));
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'ok' });
  } catch (error) {
    res.status(503).json({ status: 'degraded', database: 'unavailable', error: error.message });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api', dashboardRoutes);
app.use('/api', collaborationRoutes);
app.use('/api/meetings', meetingRoutes);
app.use('/api/action-items', actionItemRoutes);
app.use('/api/assistant', assistantRoutes);
app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT) || 5000;

app.listen(port, async () => {
  console.log(`MeetMind API listening on http://localhost:${port}`);
  try {
    await pool.query('SELECT 1');
    await recoverInterruptedJobs();
    console.log('PostgreSQL connected.');
  } catch (error) {
    console.error('PostgreSQL is not reachable. Create the database and check DATABASE_URL.');
    console.error(error.message);
  }
});
