import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanApprovalStatus, cleanStatus } from '../utils/validators.js';
import { buildActionItemCsv } from '../services/reportService.js';

test('cleanStatus normalizes 4 Kanban workflow states and legacy aliases', () => {
  assert.equal(cleanStatus('backlog'), 'backlog');
  assert.equal(cleanStatus('Pending'), 'backlog');
  assert.equal(cleanStatus('doing'), 'doing');
  assert.equal(cleanStatus('In Progress'), 'doing');
  assert.equal(cleanStatus('review'), 'review');
  assert.equal(cleanStatus('done'), 'done');
  assert.equal(cleanStatus('Completed'), 'done');
  assert.throws(() => cleanStatus('archived'), { status: 400 });
});

test('cleanApprovalStatus enforces suggested, draft, approved, rejected', () => {
  for (const s of ['suggested', 'draft', 'approved', 'rejected']) {
    assert.equal(cleanApprovalStatus(s), s);
  }
  assert.throws(() => cleanApprovalStatus('pending_review'), { status: 400 });
});

test('buildActionItemCsv formats Kanban status labels cleanly', () => {
  const csv = buildActionItemCsv([
    {
      taskDescription: 'Verify diarization merge',
      assignedTo: 'Priya',
      deadline: '2026-12-20',
      deadlineDate: '2026-12-20',
      priority: 'High',
      status: 'review',
      meetingTitle: 'Weekly Sync',
      meetingDate: '2026-12-16',
      aiGenerated: true,
    },
  ]);
  assert.ok(csv.includes(',Review,Weekly Sync,'));
});
