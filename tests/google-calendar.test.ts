import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOOGLE_CALENDAR_SCOPES,
  disconnectGoogleCalendar,
  getGoogleCalendarAccessToken,
  getGoogleCalendarProfile,
} from '../src/lib/google-calendar.ts';
import {
  GOOGLE_GBP_SCOPES,
  disconnectGoogleGbp,
  getGoogleGbpAccessToken,
  getGoogleGbpProfile,
} from '../src/lib/google-gbp.ts';
import {
  GOOGLE_GMAIL_SCOPES,
  buildGmailRawMessage,
  disconnectGoogleGmail,
  getGoogleGmailAccessToken,
  getGoogleGmailProfile,
} from '../src/lib/google-gmail.ts';

test('GOOGLE_CALENDAR_SCOPES includes required calendar.events scope', () => {
  assert.ok(GOOGLE_CALENDAR_SCOPES.includes('https://www.googleapis.com/auth/calendar.events'));
});

test('getGoogleCalendarAccessToken defaults to null in memory', () => {
  disconnectGoogleCalendar();
  assert.equal(getGoogleCalendarAccessToken(), null);
  assert.equal(getGoogleCalendarProfile(), null);
});

test('disconnectGoogleCalendar clears token and profile cleanly', () => {
  disconnectGoogleCalendar();
  assert.equal(getGoogleCalendarAccessToken(), null);
  assert.equal(getGoogleCalendarProfile(), null);
});

test('GOOGLE_GBP_SCOPES includes required business.manage scope and in-memory token clears cleanly', () => {
  assert.ok(GOOGLE_GBP_SCOPES.includes('https://www.googleapis.com/auth/business.manage'));
  disconnectGoogleGbp();
  assert.equal(getGoogleGbpAccessToken(), null);
  assert.equal(getGoogleGbpProfile(), null);
});

test('GOOGLE_GMAIL_SCOPES includes gmail.send scope and in-memory token clears cleanly', () => {
  assert.ok(GOOGLE_GMAIL_SCOPES.includes('https://www.googleapis.com/auth/gmail.send'));
  disconnectGoogleGmail();
  assert.equal(getGoogleGmailAccessToken(), null);
  assert.equal(getGoogleGmailProfile(), null);
});

test('buildGmailRawMessage encodes UTF-8 RFC 2822 email as base64url and strips CRLF header injection', () => {
  const encoded = buildGmailRawMessage({
    to: 'lead@example.com\r\nBcc: attacker@evil.test',
    from: 'Agency <agency@gmail.com>',
    subject: 'Follow Up\nX-Injected: true',
    body: 'Hello from LocalGrowth OS!',
  });

  assert.ok(!encoded.includes('+'));
  assert.ok(!encoded.includes('/'));
  assert.ok(!encoded.endsWith('='));

  const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
  assert.ok(decoded.includes('To: lead@example.com Bcc: attacker@evil.test\r\n'));
  assert.ok(decoded.includes('Subject: Follow Up X-Injected: true\r\n'));
  assert.ok(decoded.endsWith('\r\n\r\nHello from LocalGrowth OS!'));
});
