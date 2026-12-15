import test from 'node:test';
import assert from 'node:assert/strict';
import { listDatasets, listExperiments, startRun } from '../controllers/evaluationController.js';

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('listDatasets returns real catalog metadata and local gold set without fabricating downloads', async () => {
  const res = mockRes();
  await listDatasets({}, res);
  assert.equal(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.datasets));
  const keys = res.body.datasets.map((d) => d.key);
  assert.ok(keys.includes('dialogsum'));
  assert.ok(keys.includes('fleurs_en'));
  assert.ok(keys.includes('fleurs_hi'));
  assert.ok(keys.includes('fleurs_mr'));
  assert.ok(keys.includes('action_items_gold'));
  const gold = res.body.datasets.find((d) => d.key === 'action_items_gold');
  assert.equal(gold.downloaded, true);
  assert.equal(gold.sampleCount, 5);
});

test('listExperiments returns array of recorded training experiments without throwing', async () => {
  const res = mockRes();
  await listExperiments({}, res);
  assert.equal(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.experiments));
});

test('startRun rejects unsupported evaluation suites with 400', async () => {
  const res = mockRes();
  await startRun(
    {
      workspaceId: '00000000-0000-0000-0000-000000000001',
      user: { id: '00000000-0000-0000-0000-000000000002' },
      body: { suite: 'nonexistent_suite', datasetKey: 'dialogsum' },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Invalid suite/);
});
