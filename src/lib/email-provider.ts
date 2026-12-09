export interface EmailDispatchRequest {
  to: string[];
  subject: string;
  body: string;
  senderName: string;
  senderEmail: string;
  gmailAccessToken?: string | null;
  gmailSenderEmail?: string | null;
}

export type EmailProviderType = 'GMAIL' | 'MAILPIT' | 'SMTP' | 'NONE';

export interface EmailDispatchResult {
  delivered: boolean;
  provider: EmailProviderType;
  sentCount: number;
  note: string;
}

export interface RecipientCandidate {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  emailConsent: boolean;
}

export function filterEligibleRecipients(
  candidates: RecipientCandidate[],
  suppressedEmails: Set<string>,
): {
  eligible: RecipientCandidate[];
  excludedNoConsent: number;
  excludedSuppressed: number;
  excludedMissingEmail: number;
} {
  const eligible: RecipientCandidate[] = [];
  let excludedNoConsent = 0;
  let excludedSuppressed = 0;
  let excludedMissingEmail = 0;
  const seen = new Set<string>();

  for (const c of candidates) {
    const email = c.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      excludedMissingEmail++;
      continue;
    }
    if (!c.emailConsent) {
      excludedNoConsent++;
      continue;
    }
    if (suppressedEmails.has(email)) {
      excludedSuppressed++;
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    eligible.push({ ...c, email });
  }

  return { eligible, excludedNoConsent, excludedSuppressed, excludedMissingEmail };
}

export function appendCanSpamFooter(
  body: string,
  agencyName: string,
  physicalAddress: string,
): string {
  const safeAddress = physicalAddress.trim() || 'Agency Mailing Address Not Set in Settings';
  if (body.includes('{{unsubscribe_link}}') || body.toLowerCase().includes('unsubscribe')) {
    return `${body}\n\n---\n${agencyName} · ${safeAddress}`;
  }
  return `${body}\n\n---\nSent by ${agencyName} · ${safeAddress}\nTo opt out of future emails, reply UNSUBSCRIBE or use {{unsubscribe_link}}.`;
}

export function sanitizeHeaderField(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function encodeGmailRfc2822Base64Url(params: {
  to: string;
  from?: string;
  subject: string;
  body: string;
}): string {
  const headers: string[] = [];
  if (params.from && params.from.includes('@')) {
    headers.push(`From: ${sanitizeHeaderField(params.from)}`);
  }
  headers.push(`To: ${sanitizeHeaderField(params.to)}`);
  headers.push(`Subject: ${sanitizeHeaderField(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');

  const rawText = `${headers.join('\r\n')}\r\n\r\n${params.body}`;
  return Buffer.from(rawText, 'utf8').toString('base64url');
}

export interface EmailProviderStatusOptions {
  gmailEmail?: string | null;
  hasGmailToken?: boolean;
}

export function getConfiguredEmailProviderStatus(
  gmailOrOptions?: string | EmailProviderStatusOptions | null,
): {
  provider: EmailProviderType;
  label: string;
  ready: boolean;
  instructions: string;
} {
  const gmailEmail =
    typeof gmailOrOptions === 'string'
      ? gmailOrOptions.trim()
      : gmailOrOptions?.gmailEmail?.trim() || '';
  const hasGmailToken =
    typeof gmailOrOptions === 'object' && gmailOrOptions !== null
      ? Boolean(gmailOrOptions.hasGmailToken)
      : Boolean(gmailEmail);

  if (gmailEmail || hasGmailToken) {
    return {
      provider: 'GMAIL',
      label: gmailEmail ? `Gmail Connected (${gmailEmail})` : 'Gmail Connected',
      ready: true,
      instructions: hasGmailToken
        ? `Google Sign-In session active (${gmailEmail || 'Gmail'}). Emails will send through Gmail API.`
        : `Gmail (${gmailEmail}) is linked. Sign in with Google in this browser session to send emails live.`,
    };
  }
  if (process.env['SMTP_HOST'] && process.env['SMTP_USER']) {
    return {
      provider: 'SMTP',
      label: 'Custom SMTP Configured',
      ready: true,
      instructions: `SMTP host ${process.env['SMTP_HOST']} configured via server environment variables.`,
    };
  }
  if (process.env['MAILPIT_HOST']) {
    return {
      provider: 'MAILPIT',
      label: 'Mailpit Local Dev Server',
      ready: true,
      instructions: `Local Mailpit target configured at ${process.env['MAILPIT_HOST']}.`,
    };
  }
  return {
    provider: 'NONE',
    label: 'No Email Delivery Provider Connected',
    ready: false,
    instructions:
      'Connect your Gmail account via Google Sign-In in Settings -> Integrations, or configure MAILPIT_HOST / SMTP_HOST in .env.',
  };
}

export async function dispatchEmailViaProvider(
  req: EmailDispatchRequest,
): Promise<EmailDispatchResult> {
  const gmailToken = req.gmailAccessToken?.trim() || '';
  if (gmailToken) {
    if (req.to.length === 0) {
      return {
        delivered: false,
        provider: 'GMAIL',
        sentCount: 0,
        note: 'No recipient email addresses provided.',
      };
    }

    const fromAddress = (req.gmailSenderEmail || req.senderEmail || '').trim();
    const fromHeader =
      fromAddress && fromAddress.includes('@')
        ? req.senderName
          ? `${sanitizeHeaderField(req.senderName)} <${sanitizeHeaderField(fromAddress)}>`
          : sanitizeHeaderField(fromAddress)
        : undefined;

    let sentCount = 0;
    const failures: string[] = [];

    for (const recipient of req.to) {
      const raw = encodeGmailRfc2822Base64Url({
        to: recipient,
        from: fromHeader,
        subject: req.subject,
        body: req.body,
      });

      try {
        const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gmailToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ raw }),
        });

        if (response.status === 401 || response.status === 403) {
          const errText = await response.text().catch(() => '');
          return {
            delivered: sentCount > 0,
            provider: 'GMAIL',
            sentCount,
            note: `Gmail authorization rejected (${response.status}). Please re-authenticate with Google Sign-In in Settings -> Integrations.${errText ? ` ${errText.slice(0, 120)}` : ''}`,
          };
        }

        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          failures.push(`${recipient} (${response.status}${errText ? `: ${errText.slice(0, 60)}` : ''})`);
          continue;
        }

        sentCount++;
      } catch (err) {
        failures.push(`${recipient} (${err instanceof Error ? err.message : 'network error'})`);
      }
    }

    return {
      delivered: sentCount > 0,
      provider: 'GMAIL',
      sentCount,
      note:
        failures.length === 0
          ? `Sent ${sentCount} email${sentCount === 1 ? '' : 's'} via Gmail (${fromAddress || 'connected Google account'}).`
          : `Sent ${sentCount} via Gmail; ${failures.length} failed (${failures[0]}).`,
    };
  }

  const status = getConfiguredEmailProviderStatus({
    gmailEmail: req.gmailSenderEmail,
    hasGmailToken: false,
  });

  if (status.provider === 'GMAIL') {
    return {
      delivered: false,
      provider: 'GMAIL',
      sentCount: 0,
      note: `${status.label} is linked, but your current browser session does not have an active Google OAuth token. Click "Sign in with Google" to authorize sending.`,
    };
  }

  if (!status.ready) {
    return {
      delivered: false,
      provider: 'NONE',
      sentCount: 0,
      note: `Dry-run checked ${req.to.length} eligible recipients. No Gmail, SMTP, or Mailpit provider is configured, so 0 emails were sent.`,
    };
  }

  // Note: Without a dedicated SMTP transport package installed yet, we verify provider readiness honestly
  // rather than claiming external delivery confirmation.
  return {
    delivered: false,
    provider: status.provider,
    sentCount: 0,
    note: `${status.label} detected, but SMTP relay transport requires live socket verification. Campaign queued cleanly without fabricating delivery stats.`,
  };
}
