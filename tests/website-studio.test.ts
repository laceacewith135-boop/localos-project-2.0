import assert from 'node:assert/strict';
import test from 'node:test';
import { planFallbackEmployeeSteps } from '../src/lib/ai-agent.ts';
import { AI_TOOLS_MAP } from '../src/lib/ai-tools.ts';
import { inferIndustryFromPrompt } from '../src/lib/ai-website-studio.ts';
import {
  buildThreeConceptsForRequest,
  DESIGN_CONCEPT_PRESETS,
  generateMultiPageWebsiteBlueprint,
  INDUSTRY_INTELLIGENCE,
  SUPPORTED_WEBSITE_INDUSTRIES,
} from '../src/lib/design-engine.ts';

test('supports all 15 requested local business industries with unique strategies', () => {
  const expected = [
    'Roofing',
    'Plumbing',
    'HVAC',
    'Electrical',
    'Landscaping',
    'Construction',
    'Home Renovation',
    'Dental',
    'Medical Clinic',
    'Law Firm',
    'Real Estate',
    'Cleaning',
    'Auto Repair',
    'Restaurant',
    'Salon & Spa',
  ];

  assert.equal(SUPPORTED_WEBSITE_INDUSTRIES.length, 15);
  for (const ind of expected) {
    assert.ok(
      SUPPORTED_WEBSITE_INDUSTRIES.includes(ind as (typeof SUPPORTED_WEBSITE_INDUSTRIES)[number]),
      `Missing industry: ${ind}`,
    );
    const strategy = INDUSTRY_INTELLIGENCE[ind as keyof typeof INDUSTRY_INTELLIGENCE];
    assert.ok(strategy.coreServices.length >= 3);
    assert.ok(strategy.faqs.length >= 2);
  }
});

test('three design concepts differ in typography, geometry, header/footer style, and hero layouts', () => {
  const concepts = buildThreeConceptsForRequest({
    businessName: 'Lone Star Architectural Roofing',
    city: 'Austin, TX',
    industry: 'Roofing',
  });

  assert.equal(concepts.length, 3);

  const ids = concepts.map((c) => c.conceptId);
  assert.deepEqual(ids, ['luxury_editorial', 'modern_minimal', 'bold_conversion']);

  const displayFonts = new Set(concepts.map((c) => c.designTokens.displayFont));
  const headerStyles = new Set(concepts.map((c) => c.designTokens.headerStyle));
  const footerStyles = new Set(concepts.map((c) => c.designTokens.footerStyle));
  const headlines = new Set(concepts.map((c) => c.heroPreview.headline));

  assert.equal(displayFonts.size, 3, 'Each concept should use a distinct display font');
  assert.equal(headerStyles.size, 3, 'Each concept should use a distinct header style');
  assert.equal(footerStyles.size, 3, 'Each concept should use a distinct footer style');
  assert.equal(headlines.size, 3, 'Each concept should frame a distinct hero headline');

  assert.equal(DESIGN_CONCEPT_PRESETS.luxury_editorial.tokens.radiusScale, 'sharp');
  assert.equal(DESIGN_CONCEPT_PRESETS.modern_minimal.tokens.radiusScale, 'refined');
  assert.equal(DESIGN_CONCEPT_PRESETS.bold_conversion.tokens.headerStyle, 'conversion_sticky');
});

test('generates 5-page agency websites without fabricating credentials or fake 5-star counts', () => {
  const blueprints = [
    generateMultiPageWebsiteBlueprint({
      businessName: 'Lone Star Architectural Roofing',
      city: 'Austin, TX',
      industry: 'Roofing',
      designConcept: 'bold_conversion',
      phone: '(512) 555-0148',
    }),
    generateMultiPageWebsiteBlueprint({
      businessName: 'Alderwood Aesthetic & Family Dental',
      city: 'Scottsdale, AZ',
      industry: 'Dental',
      designConcept: 'modern_minimal',
      phone: '(480) 555-0183',
    }),
    generateMultiPageWebsiteBlueprint({
      businessName: 'Harbor & Oak Design-Build Renovations',
      city: 'Denver, CO',
      industry: 'Home Renovation',
      designConcept: 'luxury_editorial',
      phone: '(303) 555-0192',
    }),
  ];

  for (const bp of blueprints) {
    assert.equal(bp.pages.length, 5);
    assert.deepEqual(
      bp.pages.map((p) => p.pageType),
      ['HOME', 'SERVICES', 'PROJECTS', 'ABOUT', 'CONTACT'],
    );
    assert.equal(bp.pages[0].isHomePage, true);
    assert.ok(bp.seoDefaults.city.length > 0);
    assert.ok(bp.navigation.length >= 4);

    // Ensure no fabricated fake star counts or license numbers leak into generated sections
    const serialized = JSON.stringify(bp);
    assert.equal(serialized.includes('4.9★'), false);
    assert.equal(serialized.includes('180+ verified'), false);

    // Testimonials without real CRM reviews must be clearly marked as editable placeholders
    const homeTestimonials = bp.pages[0].sections.find((s) => s.type === 'testimonials');
    assert.ok(homeTestimonials);
    assert.equal(
      homeTestimonials.testimonials?.every((t) => t.isPlaceholder === true),
      true,
    );
  }
});

test('inferIndustryFromPrompt resolves natural language across trades, clinics, and services', () => {
  assert.equal(
    inferIndustryFromPrompt(
      'Create a premium website for a roofing contractor in Texas specializing in roof replacement and storm damage restoration.',
    ),
    'Roofing',
  );
  assert.equal(
    inferIndustryFromPrompt('Build a website for an aesthetic dental clinic in Scottsdale'),
    'Dental',
  );
  assert.equal(
    inferIndustryFromPrompt('Modern website for a kitchen and bath home renovation contractor'),
    'Home Renovation',
  );
  assert.equal(
    inferIndustryFromPrompt('Editorial website for a personal injury law firm in Chicago'),
    'Law Firm',
  );
  assert.equal(
    inferIndustryFromPrompt('Clean website for an organic facial salon & spa'),
    'Salon & Spa',
  );
});

test('AI Employee registry and planner support multi-page Studio creation, edits, and approval-gated publish', () => {
  assert.equal(AI_TOOLS_MAP.get('create_website')?.requiresApproval, false);
  assert.equal(AI_TOOLS_MAP.get('edit_website_page')?.requiresApproval, false);
  assert.equal(AI_TOOLS_MAP.get('publish_website')?.requiresApproval, true);

  const createPlan = planFallbackEmployeeSteps(
    'Create a premium website for Lone Star Roofing in Austin, TX',
  );
  assert.equal(createPlan.calls[0]?.toolName, 'create_website');

  const createAndPublish = planFallbackEmployeeSteps(
    'Create and publish a modern website for a dental clinic in Scottsdale, AZ',
  );
  assert.deepEqual(
    createAndPublish.calls.map((c) => c.toolName),
    ['create_website', 'publish_website'],
  );

  const editPlan = planFallbackEmployeeSteps('Edit my website homepage to look more luxurious');
  assert.equal(editPlan.calls[0]?.toolName, 'edit_website_page');
});
