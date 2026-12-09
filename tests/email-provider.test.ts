import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendCanSpamFooter,
  dispatchEmailViaProvider,
  encodeGmailRfc2822Base64Url,
  filterEligibleRecipients,
  getConfiguredEmailProviderStatus,
} from '../src/lib/email-provider.ts';

test('filterEligibleRecipients enforces consent, suppression list, email validity, and deduplication', () => {
  const candidates = [
    { id: 1, email: 'Alice@Roofing.com', firstName: 'Alice', lastName: 'A', emailConsent: true },
    { id: 2, email: 'alice@roofing.com', firstName: 'Alice Dup', lastName: 'A', emailConsent: true },
    { id: 3, email: 'optedout@hvac.com', firstName: 'Bob', lastName: 'B', emailConsent: false },
    { id: 4, email: 'blocked@plumbing.com', firstName: 'Carl', lastName: 'C', emailConsent: true },
    { id: 5, email: 'not-an-email', firstName: 'Dan', lastName: 'D', emailConsent: true },
  ];
  const suppressed = new Set(['blocked@plumbing.com']);

  const result = filterEligibleRecipients(candidates, suppressed);
  assert.equal(result.eligible.length, 1);
  assert.equal(result.eligible[0].email, 'alice@roofing.com');
  assert.equal(result.excludedNoConsent, 1);
  assert.equal(result.excludedSuppressed, 1);
  assert.equal(result.excludedMissingEmail, 1);
});

test('appendCanSpamFooter appends physical address and unsubscribe guidance', () => {
  const body = appendCanSpamFooter('Hello local business owner', 'Apex Local Agency', '100 Main St, Austin, TX');
  assert.ok(body.includes('Apex Local Agency'));
  assert.ok(body.includes('100 Main St, Austin, TX'));
  assert.ok(body.includes('UNSUBSCRIBE'));

  const customUnsub = appendCanSpamFooter('Click {{unsubscribe_link}} anytime.', 'Apex Local Agency', '');
  assert.ok(customUnsub.includes('Agency Mailing Address Not Set in Settings'));
  assert.equal(customUnsub.match(/unsubscribe_link/g)?.length, 1);
});

test('dispatchEmailViaProvider stays honest when no SMTP or Mailpit host is configured', async () => {
  const prevSmtp = process.env['SMTP_HOST'];
  const prevUser = process.env['SMTP_USER'];
  const prevMailpit = process.env['MAILPIT_HOST'];
  delete process.env['SMTP_HOST'];
  delete process.env['SMTP_USER'];
  delete process.env['MAILPIT_HOST'];

  try {
    const res = await dispatchEmailViaProvider({
      to: ['owner@summitroofing.com'],
      subject: 'Audit check',
      body: 'Hello',
      senderName: 'Agency',
      senderEmail: 'hello@agency.com',
    });
    assert.equal(res.delivered, false);
    assert.equal(res.provider, 'NONE');
    assert.equal(res.sentCount, 0);
    assert.ok(res.note.includes('Dry-run'));
  } finally {
    if (prevSmtp !== undefined) process.env['SMTP_HOST'] = prevSmtp;
    if (prevUser !== undefined) process.env['SMTP_USER'] = prevUser;
    if (prevMailpit !== undefined) process.env['MAILPIT_HOST'] = prevMailpit;
  }
});

test('getConfiguredEmailProviderStatus reports connected Gmail account cleanly', () => {
  const status = getConfiguredEmailProviderStatus({
    gmailEmail: 'owner@gmail.com',
    hasGmailToken: true,
  });
  assert.equal(status.provider, 'GMAIL');
  assert.equal(status.ready, true);
  assert.ok(status.label.includes('owner@gmail.com'));
});

test('encodeGmailRfc2822Base64Url prevents CRLF header injection', () => {
  const raw = encodeGmailRfc2822Base64Url({
    to: 'client@roofing.com',
    from: 'Agency <agency@gmail.com\r\nReply-To: evil@bad.test>',
    subject: 'Check-in\r\nCc: leak@bad.test',
    body: 'Body text',
  });
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  assert.ok(!decoded.includes('\r\nReply-To:'));
  assert.ok(!decoded.includes('\r\nCc:'));
});
