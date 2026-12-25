import { env } from 'cloudflare:workers';

/**
 * Transactional e-mail sender.
 * Primary provider: SendGrid (SENDGRID_API_KEY + SENDGRID_FROM_EMAIL / MAIL_FROM).
 * Fallback provider: Resend (RESEND_API_KEY + MAIL_FROM) when no SendGrid key
 * is configured, so password reset keeps working out of the box.
 */

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  ok: boolean;
  provider?: 'sendgrid' | 'resend';
  error?: string;
}

function readEnv(name: string): string {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : '';
}

function parseFrom(value: string, fallbackName: string): { email: string; name: string } {
  const match = value.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) {
    return { name: match[1].replace(/^"|"$/g, '') || fallbackName, email: match[2].trim() };
  }
  if (value.includes('@')) return { name: fallbackName, email: value.trim() };
  return { email: 'no-reply@miantsena.nrbtech.site', name: fallbackName };
}

function usableKey(value: string): boolean {
  return value.length > 8 && !/^votre/i.test(value) && !/placeholder/i.test(value);
}

export function emailProviderConfigured(): 'sendgrid' | 'resend' | null {
  if (usableKey(readEnv('SENDGRID_API_KEY'))) return 'sendgrid';
  if (usableKey(readEnv('RESEND_API_KEY'))) return 'resend';
  return null;
}

export async function sendEmail(message: OutgoingEmail): Promise<EmailSendResult> {
  const fromRaw =
    readEnv('SENDGRID_FROM_EMAIL') ||
    readEnv('MAIL_FROM') ||
    'NRBTrade <no-reply@miantsena.nrbtech.site>';
  const from = parseFrom(fromRaw, 'NRBTrade');

  const sendgridKey = readEnv('SENDGRID_API_KEY');
  if (usableKey(sendgridKey)) {
    try {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: message.to }] }],
          from: { email: from.email, name: from.name },
          subject: message.subject,
          content: [
            { type: 'text/plain', value: message.text },
            { type: 'text/html', value: message.html },
          ],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return { ok: true, provider: 'sendgrid' };
      const detail = await res.text().catch(() => '');
      console.error('[mail] SendGrid refusé', res.status, detail.slice(0, 300));
    } catch (error) {
      console.error('[mail] SendGrid injoignable', error);
    }
  }

  const resendKey = readEnv('RESEND_API_KEY');
  if (usableKey(resendKey)) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${from.name} <${from.email}>`,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return { ok: true, provider: 'resend' };
      const detail = await res.text().catch(() => '');
      console.error('[mail] Resend refusé', res.status, detail.slice(0, 300));
    } catch (error) {
      console.error('[mail] Resend injoignable', error);
    }
  }

  return { ok: false, error: 'Service e-mail momentanément indisponible.' };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPasswordResetEmail(options: {
  name: string;
  link: string;
  expiresMinutes: number;
}): { subject: string; html: string; text: string } {
  const name = escapeHtml(options.name || '');
  const link = escapeHtml(options.link);
  const subject = 'NRBTrade — Réinitialisation de votre mot de passe';
  const text = [
    `Bonjour ${options.name || ''},`,
    '',
    `Vous avez demandé à réinitialiser votre mot de passe NRBTrade.`,
    `Ouvrez ce lien dans l'heure (${options.expiresMinutes} minutes) pour définir un nouveau mot de passe :`,
    options.link,
    '',
    "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet e-mail : votre mot de passe reste inchangé.",
    '',
    'NRBTrade — Terminal de trading · Madagascar',
  ].join('\n');

  const html = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#0b0d10;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0d10;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#14171c;border:1px solid #242a33;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:26px 28px 8px 28px;">
                <p style="margin:0;font-size:13px;letter-spacing:0.14em;font-weight:700;color:#e8edf4;">
                  NRB<span style="color:#22c55e;">Trade</span>
                </p>
                <p style="margin:4px 0 0 0;font-size:12px;color:#8b95a5;">Terminal de trading · Madagascar</p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 8px 28px;">
                <h1 style="margin:0;font-size:20px;line-height:1.3;color:#f4f7fb;">Réinitialiser votre mot de passe</h1>
                <p style="margin:14px 0 0 0;font-size:14px;line-height:1.65;color:#b7c0cd;">
                  Bonjour ${name},<br />
                  Vous avez demandé un nouveau mot de passe pour votre compte NRBTrade.
                  Cliquez sur le bouton ci-dessous pour en définir un. Le lien expire dans
                  <strong style="color:#f4f7fb;">${options.expiresMinutes} minutes</strong> et ne peut être utilisé qu’une seule fois.
                </p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:22px 28px 6px 28px;">
                <a href="${link}" style="display:inline-block;padding:13px 24px;background:#22c55e;color:#06140a;text-decoration:none;font-weight:700;font-size:14px;border-radius:10px;">
                  Choisir un nouveau mot de passe
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 6px 28px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#8b95a5;">
                  Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :
                </p>
                <p style="margin:6px 0 0 0;font-size:12px;line-height:1.5;word-break:break-all;color:#93c5fd;">
                  <a href="${link}" style="color:#93c5fd;">${link}</a>
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 26px 28px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#8b95a5;border-top:1px solid #242a33;padding-top:16px;">
                  Vous n’êtes pas à l’origine de cette demande ? Ignorez simplement cet e-mail :
                  votre mot de passe reste inchangé et votre compte est protégé.
                </p>
              </td>
            </tr>
          </table>
          <p style="margin:16px 0 0 0;font-size:11px;color:#5f6b7a;">
            E-mail automatique — merci de ne pas y répondre.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}
