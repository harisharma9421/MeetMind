import test from 'node:test';
import assert from 'node:assert/strict';
import { extractInviteToken } from '../models/workspaceModel.js';
import { extractResetToken } from '../models/userModel.js';
import { getSmtpStatus, sendPasswordResetEmail, sendWorkspaceInviteEmail } from '../services/emailService.js';

test('extractInviteToken handles raw tokens and full email invite links', () => {
  const token = 'a1b2c3d4e5f6070809101112131415161718192021222324';
  assert.equal(extractInviteToken(token), token);
  assert.equal(extractInviteToken(`  ${token}  `), token);
  assert.equal(extractInviteToken(`http://localhost:5173/team?invite=${token}`), token);
  assert.equal(extractInviteToken(`/team?invite=${token}`), token);
});

test('sendWorkspaceInviteEmail reports unconfigured SMTP honestly without throwing', async () => {
  const saved = {
    SMTP_URL: process.env.SMTP_URL,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
  };
  delete process.env.SMTP_URL;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;

  try {
    const status = getSmtpStatus();
    assert.equal(status.configured, false);

    const delivery = await sendWorkspaceInviteEmail({
      toEmail: 'teammate@example.com',
      workspaceName: 'Engineering',
      inviterName: 'Hari',
      role: 'Member',
      inviteToken: 'tok1234567890abcdef',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    assert.equal(delivery.sent, false);
    assert.equal(delivery.configured, false);
    assert.equal(delivery.recipient, 'teammate@example.com');
    assert.match(delivery.acceptUrl, /\/team\?invite=tok1234567890abcdef$/);
    assert.match(delivery.reason, /SMTP is not configured/i);
    const resetDelivery = await sendPasswordResetEmail({
      toEmail: 'teammate@example.com',
      userName: 'Hari',
      resetToken: 'reset1234567890abcdef',
      expiresAt: new Date(Date.now() + 1800000).toISOString(),
    });
    assert.equal(resetDelivery.sent, false);
    assert.equal(resetDelivery.configured, false);
    assert.match(resetDelivery.resetUrl, /\/reset-password\?token=reset1234567890abcdef$/);

    assert.equal(extractResetToken('  reset1234567890abcdef  '), 'reset1234567890abcdef');
    assert.equal(
      extractResetToken('http://localhost:5173/reset-password?token=reset1234567890abcdef'),
      'reset1234567890abcdef',
    );
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
