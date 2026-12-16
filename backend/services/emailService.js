import nodemailer from 'nodemailer';

function cleanEnv(name, fallback = '') {
  return String(process.env[name] ?? fallback).trim();
}

export function isSmtpConfigured() {
  if (cleanEnv('SMTP_URL')) return true;
  return Boolean(cleanEnv('SMTP_HOST') && cleanEnv('SMTP_USER') && cleanEnv('SMTP_PASS'));
}

function maskUser(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 1) return s ? '***' : null;
  return `${s.slice(0, 2)}***${s.slice(at)}`;
}

export function getSmtpStatus() {
  const port = Number(cleanEnv('SMTP_PORT', '587')) || 587;
  const host = cleanEnv('SMTP_HOST');
  const user = cleanEnv('SMTP_USER');
  const from = cleanEnv('SMTP_FROM') || (user ? `MeetMind 2.0 <${user}>` : null);
  return {
    configured: isSmtpConfigured(),
    host: host || null,
    port,
    user: maskUser(user),
    from,
  };
}

function buildTransporter() {
  const smtpUrl = cleanEnv('SMTP_URL');
  if (smtpUrl) {
    return nodemailer.createTransport(smtpUrl);
  }
  const host = cleanEnv('SMTP_HOST');
  const port = Number(cleanEnv('SMTP_PORT', '587')) || 587;
  const secureEnv = cleanEnv('SMTP_SECURE').toLowerCase();
  const secure = secureEnv ? secureEnv === 'true' : port === 465;
  const user = cleanEnv('SMTP_USER');
  const pass = cleanEnv('SMTP_PASS');

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendWorkspaceInviteEmail({
  toEmail,
  workspaceName,
  inviterName,
  role,
  inviteToken,
  expiresAt,
}) {
  const origin = cleanEnv('FRONTEND_ORIGIN', 'http://localhost:5173').replace(/\/$/, '');
  const acceptUrl = `${origin}/team?invite=${encodeURIComponent(inviteToken)}`;

  if (!isSmtpConfigured()) {
    return {
      sent: false,
      configured: false,
      recipient: toEmail,
      acceptUrl,
      reason:
        'SMTP is not configured in backend/.env (set SMTP_HOST, SMTP_USER, and SMTP_PASS) to send automatic emails.',
    };
  }

  const from = cleanEnv('SMTP_FROM') || `MeetMind 2.0 <${cleanEnv('SMTP_USER')}>`;
  const subject = `${inviterName || 'A teammate'} invited you to join "${workspaceName}" on MeetMind`;
  const expiryLabel = expiresAt ? new Date(expiresAt).toUTCString() : 'in 7 days';

  const textBody = [
    `Hello,`,
    ``,
    `${inviterName || 'A teammate'} invited you to collaborate in the "${workspaceName}" workspace on MeetMind 2.0 as ${role}.`,
    ``,
    `Your invite token:`,
    `${inviteToken}`,
    ``,
    `Join directly via this link (valid until ${expiryLabel}):`,
    `${acceptUrl}`,
    ``,
    `Steps to join:`,
    `1. Sign in or register on MeetMind using this exact email address (${toEmail}).`,
    `2. Open the direct link above, or go to Team -> "Join with invite token" and paste the token.`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#4f46e5;text-transform:uppercase;">MeetMind 2.0 Workspace Invitation</p>
        <h2 style="margin:0 0 12px;font-size:20px;color:#0f172a;">You're invited to ${escapeHtml(workspaceName)}</h2>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
          <strong>${escapeHtml(inviterName || 'A collaborator')}</strong> invited you as a <strong>${escapeHtml(role)}</strong>.
        </p>
        <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px;margin:0 0 18px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;margin-bottom:4px;">Invite Token</div>
          <code style="font-family:Consolas,monospace;font-size:13px;word-break:break-all;color:#0f172a;">${escapeHtml(inviteToken)}</code>
        </div>
        <a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:8px;">
          Accept &amp; Join Workspace
        </a>
        <p style="margin:18px 0 0;font-size:12px;line-height:1.5;color:#64748b;">
          Sign in or register with <strong>${escapeHtml(toEmail)}</strong>, then paste the invite token on the Team page or open the link above. Expires ${escapeHtml(expiryLabel)}.
        </p>
      </div>
    </div>
  `;

  try {
    const transporter = buildTransporter();
    const info = await transporter.sendMail({
      from,
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return {
      sent: true,
      configured: true,
      recipient: toEmail,
      acceptUrl,
      messageId: info.messageId || null,
    };
  } catch (error) {
    return {
      sent: false,
      configured: true,
      recipient: toEmail,
      acceptUrl,
      reason: `SMTP email delivery failed: ${error.message}`,
    };
  }
}

export async function sendPasswordResetEmail({
  toEmail,
  userName,
  resetToken,
  expiresAt,
}) {
  const origin = cleanEnv('FRONTEND_ORIGIN', 'http://localhost:5173').replace(/\/$/, '');
  const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(resetToken)}`;

  if (!isSmtpConfigured()) {
    return {
      sent: false,
      configured: false,
      recipient: toEmail,
      resetUrl,
      reason:
        'SMTP is not configured in backend/.env (set SMTP_HOST, SMTP_USER, and SMTP_PASS) to send password reset emails.',
    };
  }

  const from = cleanEnv('SMTP_FROM') || `MeetMind 2.0 <${cleanEnv('SMTP_USER')}>`;
  const subject = 'MeetMind 2.0 — Password reset instructions';
  const expiryLabel = expiresAt ? new Date(expiresAt).toUTCString() : 'in 30 minutes';

  const textBody = [
    `Hello${userName ? ` ${userName}` : ''},`,
    ``,
    `We received a request to reset the password for your MeetMind 2.0 account (${toEmail}).`,
    ``,
    `Your password reset token (valid until ${expiryLabel}):`,
    `${resetToken}`,
    ``,
    `Reset directly using this link:`,
    `${resetUrl}`,
    ``,
    `If you did not request this reset, you can safely ignore this email.`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#2563eb;text-transform:uppercase;">MeetMind 2.0 Security</p>
        <h2 style="margin:0 0 12px;font-size:20px;color:#0f172a;">Reset your password</h2>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
          Hello${userName ? ` <strong>${escapeHtml(userName)}</strong>` : ''}, use the token or button below to choose a new password for <strong>${escapeHtml(toEmail)}</strong>.
        </p>
        <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px;margin:0 0 18px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;margin-bottom:4px;">Reset Token</div>
          <code style="font-family:Consolas,monospace;font-size:13px;word-break:break-all;color:#0f172a;">${escapeHtml(resetToken)}</code>
        </div>
        <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:8px;">
          Reset Password
        </a>
        <p style="margin:18px 0 0;font-size:12px;line-height:1.5;color:#64748b;">
          Expires ${escapeHtml(expiryLabel)}. If you did not request a password reset, ignore this email and your password will remain unchanged.
        </p>
      </div>
    </div>
  `;

  try {
    const transporter = buildTransporter();
    const info = await transporter.sendMail({
      from,
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return {
      sent: true,
      configured: true,
      recipient: toEmail,
      resetUrl,
      messageId: info.messageId || null,
    };
  } catch (error) {
    return {
      sent: false,
      configured: true,
      recipient: toEmail,
      resetUrl,
      reason: `SMTP email delivery failed: ${error.message}`,
    };
  }
}
