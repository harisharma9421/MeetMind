import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import * as evaluationModel from '../models/evaluationModel.js';
import * as aiClient from '../services/aiClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function csvEscape(value) {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function csvCell(value) {
  return `"${csvEscape(value).replace(/"/g, '""')}"`;
}

export async function listRuns(req, res) {
  const runs = await evaluationModel.listEvaluationRuns(req.workspaceId, req.query.limit);
  res.json({ runs });
}

export async function getRun(req, res) {
  const run = await evaluationModel.getEvaluationRun(req.params.id, req.workspaceId);
  if (!run) {
    return res.status(404).json({ error: 'Evaluation run not found.' });
  }
  res.json({ run });
}

export async function startRun(req, res) {
  const {
    suite = 'summarization',
    datasetKey = 'dialogsum',
    maxSamples = 10,
    useGroq = false,
    modelName = null,
    language = null,
  } = req.body || {};

  const allowedSuites = ['transcription', 'diarization', 'summarization', 'action_extraction', 'rag'];
  if (!allowedSuites.includes(suite)) {
    return res.status(400).json({ error: `Invalid suite. Choose one of: ${allowedSuites.join(', ')}` });
  }

  const safeSamples = Math.max(1, Math.min(Number(maxSamples) || 10, 50));
  const result = await aiClient.runEvaluation({
    suite,
    datasetKey: String(datasetKey).trim(),
    maxSamples: safeSamples,
    useGroq: Boolean(useGroq),
    modelName: modelName || undefined,
    language: language || undefined,
    workspaceId: req.workspaceId,
    userId: req.user.id,
    saveDb: true,
  });

  const run = result.runId
    ? await evaluationModel.getEvaluationRun(result.runId, req.workspaceId)
    : null;

  res.status(201).json({ result, run });
}

export async function exportRun(req, res) {
  const run = await evaluationModel.getEvaluationRun(req.params.id, req.workspaceId);
  if (!run) {
    return res.status(404).json({ error: 'Evaluation run not found.' });
  }

  const format = String(req.query.format || 'json').toLowerCase();
  if (format === 'csv') {
    const header = ['run_id', 'suite', 'evaluation_type', 'dataset', 'model', 'metric', 'value', 'unit', 'samples', 'recorded_at'];
    const lines = [header.join(',')];
    const model = run.model_config?.model || '';
    for (const m of run.metrics || []) {
      lines.push([
        csvCell(run.id),
        csvCell(run.suite_name),
        csvCell(run.evaluation_type),
        csvCell(run.dataset_name),
        csvCell(model),
        csvCell(m.name),
        csvCell(m.value),
        csvCell(m.unit),
        csvCell(m.sampleCount ?? run.sample_count),
        csvCell(run.completed_at || run.created_at),
      ].join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="evaluation-${run.id}.csv"`);
    return res.send(lines.join('\n'));
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="evaluation-${run.id}.json"`);
  return res.send(JSON.stringify(run, null, 2));
}

export async function listDatasets(_req, res) {
  const configPath = path.join(REPO_ROOT, 'datasets', 'configs', 'datasets.json');
  const manifestsDir = path.join(REPO_ROOT, 'datasets', 'manifests');
  const metadataDir = path.join(REPO_ROOT, 'datasets', 'metadata');
  const processedDir = path.join(REPO_ROOT, 'datasets', 'processed');

  let catalog = {};
  try {
    const raw = await fs.readFile(configPath, 'utf-8');
    catalog = JSON.parse(raw).datasets || {};
  } catch {
    catalog = {};
  }

  const manifestFiles = await fs.readdir(manifestsDir).catch(() => []);
  const manifests = {};
  for (const file of manifestFiles) {
    if (!file.endsWith('.json')) continue;
    try {
      const m = JSON.parse(await fs.readFile(path.join(manifestsDir, file), 'utf-8'));
      if (m.datasetKey) manifests[m.datasetKey] = m;
    } catch {
      // Ignore malformed file
    }
  }

  const statsFiles = await fs.readdir(metadataDir).catch(() => []);
  const statsMap = {};
  for (const file of statsFiles) {
    if (!file.endsWith('_stats.json')) continue;
    const key = file.replace(/_stats\.json$/, '');
    try {
      statsMap[key] = JSON.parse(await fs.readFile(path.join(metadataDir, file), 'utf-8'));
    } catch {
      // Ignore malformed stats
    }
  }

  const items = await Promise.all(
    Object.entries(catalog).map(async ([key, cfg]) => {
      const manifest = manifests[key] || null;
      const normPath = path.join(processedDir, `${key}_norm.jsonl`);
      let normalizedAvailable = false;
      try {
        await fs.access(normPath);
        normalizedAvailable = true;
      } catch {
        normalizedAvailable = false;
      }
      return {
        key,
        repoId: cfg.repoId,
        config: cfg.config,
        split: cfg.split,
        task: cfg.task,
        language: cfg.language,
        license: cfg.license,
        sourceUrl: cfg.sourceUrl,
        defaultMaxSamples: cfg.maxSamples,
        downloaded: Boolean(manifest),
        sampleCount: manifest?.sampleCount || 0,
        downloadedAt: manifest?.downloadedAt || null,
        sha256: manifest?.sha256 || null,
        normalizedAvailable,
        stats: statsMap[key] || null,
      };
    }),
  );

  // Also include action_items_gold local verified benchmark set
  const goldPath = path.join(REPO_ROOT, 'evaluation', 'configs', 'action_items_gold.jsonl');
  try {
    const goldText = await fs.readFile(goldPath, 'utf-8');
    const count = goldText.split(/\r?\n/).filter((l) => l.trim()).length;
    items.push({
      key: 'action_items_gold',
      repoId: 'local/evaluation-gold',
      config: 'default',
      split: 'eval',
      task: 'action_extraction',
      language: 'en',
      license: 'Repository Internal Gold Set',
      sourceUrl: 'evaluation/configs/action_items_gold.jsonl',
      defaultMaxSamples: count,
      downloaded: true,
      sampleCount: count,
      downloadedAt: null,
      sha256: null,
      normalizedAvailable: true,
      stats: null,
    });
  } catch {
    // Optional
  }

  res.json({ datasets: items });
}

export async function listExperiments(_req, res) {
  const expDir = path.join(REPO_ROOT, 'training', 'experiments');
  const files = await fs.readdir(expDir).catch(() => []);
  const experiments = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(expDir, file), 'utf-8'));
      const ckptRel = parsed.checkpointPath ? String(parsed.checkpointPath) : null;
      let checkpointExists = false;
      if (ckptRel) {
        try {
          await fs.access(path.join(REPO_ROOT, ckptRel));
          checkpointExists = true;
        } catch {
          checkpointExists = false;
        }
      }
      experiments.push({ ...parsed, checkpointExists });
    } catch {
      // Ignore malformed experiment files
    }
  }
  experiments.sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')));
  res.json({ experiments });
}

