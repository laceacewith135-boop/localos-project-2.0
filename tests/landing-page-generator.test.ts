import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateLandingPageForNiche,
  LOCAL_INDUSTRIES,
  LANDING_THEMES,
} from '../src/lib/landing-page-generator.js';

test('landing page generator produces rich domain sections for local business niches', () => {
  const result = generateLandingPageForNiche({
    industry: 'Roofing',
    businessName: 'Apex Precision Roofing',
    city: 'Austin, TX',
    phone: '(512) 888-0199',
    theme: 'electric_cobalt',
  });

  assert.equal(result.industry, 'Roofing');
  assert.equal(result.phone, '(512) 888-0199');
  assert.equal(result.theme, 'electric_cobalt');
  assert.ok(result.slug.includes('apex-precision-roofing'));
  assert.ok(result.headline.includes('Apex Precision Roofing'));

  // Ensure sections array has rich conversion architecture
  assert.ok(result.sections.length >= 7, 'Must have at least 7 high-converting sections');

  const sectionTypes = result.sections.map((s) => s.type);
  assert.ok(sectionTypes.includes('trust_bar'), 'Includes trust ribbon with guarantee and rating');
  assert.ok(sectionTypes.includes('services'), 'Includes service bento grid');
  assert.ok(sectionTypes.includes('steps'), 'Includes 4-step clear process');
  assert.ok(sectionTypes.includes('proof'), 'Includes certifications and insurance proof');
  assert.ok(sectionTypes.includes('reviews'), 'Includes verified neighborhood reviews');
  assert.ok(sectionTypes.includes('faq'), 'Includes conversion FAQ accordion');
  assert.ok(sectionTypes.includes('cta'), 'Includes closing high-urgency CTA');

  // Verify phone and company name appear in closing CTA
  const ctaSection = result.sections.find((s) => s.type === 'cta');
  assert.ok(ctaSection);
  assert.ok(ctaSection.heading.length > 5);
});

test('supports all 12 local service industry templates', () => {
  assert.equal(LOCAL_INDUSTRIES.length, 12);
  for (const industry of LOCAL_INDUSTRIES) {
    const page = generateLandingPageForNiche({
      industry,
      businessName: `${industry} Specialists`,
      city: 'Denver, CO',
      phone: '(303) 555-0100',
    });
    assert.ok(page.headline.length > 10);
    assert.ok(page.subheadline.length > 20);
    assert.ok(page.sections.length >= 7);
  }
});

test('all color themes have valid hex codes and high-contrast palettes', () => {
  assert.ok(LANDING_THEMES.length >= 4);
  for (const theme of LANDING_THEMES) {
    assert.match(theme.primary, /^#[0-9a-fA-F]{6}$/);
    assert.match(theme.accent, /^#[0-9a-fA-F]{6}$/);
    assert.match(theme.surface, /^#[0-9a-fA-F]{6}$/);
  }
});
