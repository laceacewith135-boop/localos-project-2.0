import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOOGLE_MEET_CALENDAR_SCOPES,
  GOOGLE_MEET_SCOPES,
  buildClientShowcaseInvite,
  disconnectGoogleMeet,
  extractMeetUrlFromText,
  getGoogleMeetAccessToken,
  getGoogleMeetProfile,
  sanitizeMeetingUrl,
} from '../src/lib/google-meet.ts';

test('GOOGLE_MEET_SCOPES includes required meetings.space.created scope', () => {
  assert.ok(GOOGLE_MEET_SCOPES.includes('https://www.googleapis.com/auth/meetings.space.created'));
  assert.ok(
    GOOGLE_MEET_CALENDAR_SCOPES.includes('https://www.googleapis.com/auth/meetings.space.created'),
  );
  assert.ok(GOOGLE_MEET_CALENDAR_SCOPES.includes('https://www.googleapis.com/auth/calendar.events'));
});

test('Google Meet in-memory token cache starts empty and clears cleanly', () => {
  disconnectGoogleMeet();
  assert.equal(getGoogleMeetAccessToken(), null);
  assert.equal(getGoogleMeetProfile(), null);
});

test('sanitizeMeetingUrl allows https URLs and rejects unsafe or non-https links', () => {
  assert.equal(
    sanitizeMeetingUrl('https://meet.google.com/abc-defg-hij'),
    'https://meet.google.com/abc-defg-hij',
  );
  assert.equal(sanitizeMeetingUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMeetingUrl('http://meet.google.com/abc-defg-hij'), '');
  assert.equal(sanitizeMeetingUrl('not a url'), '');
  assert.equal(sanitizeMeetingUrl(''), '');
});

test('extractMeetUrlFromText extracts https Google Meet links from calendar text', () => {
  assert.equal(
    extractMeetUrlFromText('Join video call: https://meet.google.com/xyz-abcd-efg at 2pm'),
    'https://meet.google.com/xyz-abcd-efg',
  );
  assert.equal(extractMeetUrlFromText('No video link here'), '');
});

test('buildClientShowcaseInvite formats customer walkthrough invite with Meet & website links', () => {
  const invite = buildClientShowcaseInvite({
    clientName: 'Sarah',
    agencyName: 'Summit Digital',
    businessName: 'Lone Star Roofing',
    meetUrl: 'https://meet.google.com/aaa-bbbb-ccc',
    websiteUrl: 'https://app.example.com/site/summit/lone-star-roofing',
    scheduledLabel: 'Thursday at 2:00 PM',
    highlights: ['5-page Roofing site ready', 'Quote form connected to CRM'],
  });

  assert.ok(invite.includes('Hi Sarah,'));
  assert.ok(invite.includes('https://meet.google.com/aaa-bbbb-ccc'));
  assert.ok(invite.includes('https://app.example.com/site/summit/lone-star-roofing'));
  assert.ok(invite.includes('Thursday at 2:00 PM'));
  assert.ok(invite.includes('- 5-page Roofing site ready'));
  assert.ok(invite.includes('Summit Digital'));
});
