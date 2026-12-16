import * as dashboardModel from '../models/dashboardModel.js';
import { getAiHealth } from '../services/aiClient.js';
import { getQueueMetrics } from '../queues/processingQueue.js';
import { getWorkerHealth } from '../workers/processingWorker.js';
import { mapRows } from '../utils/case.js';

function monthRange() {
  const months = [];
  const cursor = new Date();
  cursor.setDate(1);
  for (let index = 5; index >= 0; index -= 1) {
    const date = new Date(cursor.getFullYear(), cursor.getMonth() - index, 1);
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const label = date.toLocaleString('en', { month: 'short' });
    months.push({ month, label, count: 0 });
  }
  return months;
}

export async function dashboard(req, res) {
  const data = await dashboardModel.getStats(req.workspace.id);
  const activity = monthRange();
  for (const row of data.activity) {
    const match = activity.find((item) => item.month === row.month);
    if (match) match.count = row.count;
  }

  res.json({
    totalMeetings: data.counts.total_meetings,
    totalActionItems: data.counts.total_action_items,
    backlogTasks: data.counts.backlog_tasks,
    doingTasks: data.counts.doing_tasks,
    reviewTasks: data.counts.review_tasks,
    doneTasks: data.counts.done_tasks,
    pendingTasks: data.counts.pending_tasks,
    inProgressTasks: data.counts.in_progress_tasks,
    completedTasks: data.counts.completed_tasks,
    recentMeetings: mapRows(data.recent),
    upcomingDeadlines: mapRows(data.deadlines),
    activity,
  });
}

export async function systemStatus(req, res) {
  const [ai, queueMetrics] = await Promise.all([getAiHealth(), getQueueMetrics()]);
  const mediaDecoder = ai.mediaDecoder || {
    ready: false,
    pyav: false,
    numpy: false,
    scipy: false,
    supportedFormats: [],
    systemFfmpegRequired: false,
  };

  res.json({
    backend: 'ok',
    aiService: ai.status === 'ok' ? 'ok' : 'unavailable',
    aiMessage: ai.status === 'ok' ? '' : (ai.message || 'Start the FastAPI service.'),
    groqConfigured: Boolean(ai.groqConfigured),
    groqModel: ai.groqModel || null,
    groqMetrics: ai.groqMetrics || null,
    embeddingModel: ai.embeddingModel || null,
    whisperModel: ai.whisperModel || null,
    whisper: ai.whisper || null,
    mediaDecoder,
    diarization: ai.diarization || null,
    asyncRunner: queueMetrics,
    workers: getWorkerHealth(),
    dependencies: ai.dependencies || null,
  });
}
