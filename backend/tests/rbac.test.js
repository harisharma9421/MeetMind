import test from 'node:test';
import assert from 'node:assert/strict';
import { hasMinRole, isUuid, requireRole, ROLE_RANK, validateUuidParams } from '../middleware/rbac.js';

test('ROLE_RANK enforces Owner > Admin > Member > Viewer ordering', () => {
  assert.ok(ROLE_RANK.Owner > ROLE_RANK.Admin);
  assert.ok(ROLE_RANK.Admin > ROLE_RANK.Member);
  assert.ok(ROLE_RANK.Member > ROLE_RANK.Viewer);
  assert.equal(hasMinRole('Admin', 'Member'), true);
  assert.equal(hasMinRole('Viewer', 'Member'), false);
  assert.equal(hasMinRole('Member', 'Admin'), false);
});

test('isUuid validates canonical UUID strings', () => {
  assert.equal(isUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(''), false);
});

test('validateUuidParams rejects invalid route IDs with 400', () => {
  const middleware = validateUuidParams('id');
  let passedError = null;
  middleware({ params: { id: 'bad-id' } }, {}, (err) => {
    passedError = err;
  });
  assert.equal(passedError?.status, 400);

  let okError = 'unset';
  middleware({ params: { id: '550e8400-e29b-41d4-a716-446655440000' } }, {}, (err) => {
    okError = err;
  });
  assert.equal(okError, undefined);
});

test('requireRole blocks Viewer from Member-level mutations with 403', () => {
  const guard = requireRole('Member');
  let err = null;
  guard({ workspace: { role: 'Viewer' } }, {}, (e) => {
    err = e;
  });
  assert.equal(err?.status, 403);

  let ok = 'unset';
  guard({ workspace: { role: 'Member' } }, {}, (e) => {
    ok = e;
  });
  assert.equal(ok, undefined);
});
