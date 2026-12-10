import { GoogleGenAI, Type } from '@google/genai';
import { and, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  businesses,
  forms,
  gbpProfiles,
  organizations,
  reviews,
  websitePages,
  websites,
} from '../db/schema.ts';
import type {
  DesignConceptId,
  DesignConceptProposal,
  DesignTokens,
  PageSeoConfig,
  StudioSection,
  WebsiteIndustry,
} from '../types/website-studio.ts';
import {
  buildThreeConceptsForRequest,
  DESIGN_CONCEPT_PRESETS,
  generateMultiPageWebsiteBlueprint,
  INDUSTRY_INTELLIGENCE,
  slugifyStudioText,
  SUPPORTED_WEBSITE_INDUSTRIES,
} from './design-engine.ts';
import { parseWebsiteBriefFromPrompt } from './parse-website-brief.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in environment secrets. Please configure it in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withGeminiRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('DEADLINE_EXCEEDED') ||
        msg.toLowerCase().includes('fetch failed');
      if (!isTransient || attempt === retries) {
        break;
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

export function inferIndustryFromPrompt(prompt: string, fallback: WebsiteIndustry = 'Roofing'): WebsiteIndustry {
  const lower = prompt.toLowerCase();
  if (lower.includes('roof') || lower.includes('shingle') || lower.includes('hail') || lower.includes('gutter')) return 'Roofing';
  if (lower.includes('plumb') || lower.includes('drain') || lower.includes('sewer') || lower.includes('water heater')) return 'Plumbing';
  if (lower.includes('hvac') || lower.includes('air condition') || lower.includes('furnace') || lower.includes('heating') || lower.includes('cooling')) return 'HVAC';
  if (lower.includes('electr') || lower.includes('panel') || lower.includes('ev charger') || lower.includes('wiring')) return 'Electrical';
  if (lower.includes('landscap') || lower.includes('hardscap') || lower.includes('patio') || lower.includes('lawn') || lower.includes('irrigation')) return 'Landscaping';
  if (lower.includes('renovat') || lower.includes('remodel') || lower.includes('kitchen') || lower.includes('bath')) return 'Home Renovation';
  if (lower.includes('construct') || lower.includes('contractor') || lower.includes('addition') || lower.includes('commercial build')) return 'Construction';
  if (lower.includes('dent') || lower.includes('orthodont') || lower.includes('implant') || lower.includes('invisalign')) return 'Dental';
  if (lower.includes('medical') || lower.includes('clinic') || lower.includes('physician') || lower.includes('doctor') || lower.includes('urgent care')) return 'Medical Clinic';
  if (lower.includes('law') || lower.includes('attorney') || lower.includes('legal') || lower.includes('litigation')) return 'Law Firm';
  if (lower.includes('real estate') || lower.includes('realtor') || lower.includes('brokerage') || lower.includes('home buyer')) return 'Real Estate';
  if (lower.includes('salon') || lower.includes('spa') || lower.includes('hair') || lower.includes('facial') || lower.includes('esthetic')) return 'Salon & Spa';
  if (lower.includes('cleaning') || lower.includes('cleaners') || lower.includes('maid') || lower.includes('housekeep') || lower.includes('janitor')) return 'Cleaning';
  if (lower.includes('auto') || lower.includes('mechanic') || lower.includes('brake') || lower.includes('car repair')) return 'Auto Repair';
  if (lower.includes('restaurant') || lower.includes('bistro') || lower.includes('dining') || lower.includes('kitchen') || lower.includes('cafe')) return 'Restaurant';
  return fallback;
}

export async function fetchVerifiedBusinessContext(params: {
  orgId: number;
  businessId?: number | null;
}) {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, params.orgId))
    .limit(1);

  let biz: typeof businesses.$inferSelect | null = null;
  if (params.businessId) {
    const [b] = await db
      .select()
      .from(businesses)
      .where(and(eq(businesses.id, params.businessId), eq(businesses.organizationId, params.orgId)))
      .limit(1);
    biz = b ?? null;
  }

  let gbp: typeof gbpProfiles.$inferSelect | null = null;
  if (biz) {
    const [g] = await db
      .select()
      .from(gbpProfiles)
      .where(and(eq(gbpProfiles.organizationId, params.orgId), eq(gbpProfiles.businessId, biz.id)))
      .limit(1);
    gbp = g ?? null;
  }

  const positiveReviews = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.organizationId, params.orgId),
        gte(reviews.rating, 4),
        ...(biz ? [eq(reviews.businessId, biz.id)] : []),
      ),
    )
    .orderBy(desc(reviews.reviewedAt))
    .limit(3);

  const realTestimonials = positiveReviews
    .filter((r) => r.content.trim().length > 10)
    .map((r) => ({
      quote: r.content.trim(),
      authorName: r.reviewerName.trim(),
      authorContext: `${r.rating}.0 ★ · ${r.source}`,
    }));

  return { org, biz, gbp, realTestimonials };
}

export async function proposeWebsiteConcepts(params: {
  orgId: number;
  businessId?: number | null;
  prompt: string;
  industry?: WebsiteIndustry;
  businessName?: string;
  city?: string;
}): Promise<{
  analysis: {
    businessName: string;
    industry: WebsiteIndustry;
    city: string;
    targetCustomers: string;
    websitePurpose: string;
  };
  concepts: DesignConceptProposal[];
}> {
  const ctx = await fetchVerifiedBusinessContext({
    orgId: params.orgId,
    businessId: params.businessId,
  });

  const inferredIndustry =
    params.industry ||
    inferIndustryFromPrompt(
      params.prompt,
      (SUPPORTED_WEBSITE_INDUSTRIES.find(
        (ind) => ind.toLowerCase() === (ctx.biz?.industry || '').toLowerCase(),
      ) || 'Roofing') as WebsiteIndustry,
    );

  const fallbackBusinessName =
    params.businessName?.trim() ||
    ctx.biz?.name ||
    ctx.org?.name ||
    `${inferredIndustry} Partners`;

  const fallbackCity =
    params.city?.trim() ||
    (ctx.biz?.city ? `${ctx.biz.city}${ctx.biz.state ? `, ${ctx.biz.state}` : ''}` : '') ||
    (ctx.org?.city ? `${ctx.org.city}${ctx.org.state ? `, ${ctx.org.state}` : ''}` : '') ||
    'Austin, TX';

  const baseConcepts = buildThreeConceptsForRequest({
    businessName: fallbackBusinessName,
    city: fallbackCity,
    industry: inferredIndustry,
    customGoal: params.prompt,
  });

  const ai = getGeminiClient();

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this local business website brief and craft 3 genuinely distinct agency design concept proposals (luxury_editorial, modern_minimal, bold_conversion).

Brief: "${params.prompt.trim()}"
Default Business Name: "${fallbackBusinessName}"
Default City/Region: "${fallbackCity}"
Supported Industries: ${SUPPORTED_WEBSITE_INDUSTRIES.join(', ')}
${ctx.gbp ? `Verified Service Areas: ${ctx.gbp.serviceAreas.join(', ')}` : ''}

CRITICAL INTEGRITY RULES:
- Extract the business name, city/state, and closest supported industry from the brief if mentioned; otherwise keep the defaults.
- NEVER invent certifications, license numbers, awards, years in business, review counts, or fake testimonials.
- Make each concept's headline, subheadline, CTA, visualDirection, and layoutStrategy genuinely distinct in editorial tone, audience framing, and conversion approach—not simple synonyms.`,
      config: {
        systemInstruction:
          'You are the Principal Design Director at a top digital agency for local businesses. Produce crisp, authentic, non-hype agency copy and strategic positioning in concise JSON.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            businessName: { type: Type.STRING },
            industry: { type: Type.STRING },
            city: { type: Type.STRING },
            targetCustomers: { type: Type.STRING },
            websitePurpose: { type: Type.STRING },
            concepts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  conceptId: {
                    type: Type.STRING,
                    description: 'Must be one of luxury_editorial, modern_minimal, bold_conversion',
                  },
                  tagline: { type: Type.STRING },
                  visualDirection: { type: Type.STRING },
                  layoutStrategy: { type: Type.STRING },
                  conversionApproach: { type: Type.STRING },
                  heroEyebrow: { type: Type.STRING },
                  heroHeadline: { type: Type.STRING },
                  heroSubheadline: { type: Type.STRING },
                  ctaLabel: { type: Type.STRING },
                },
                required: [
                  'conceptId',
                  'tagline',
                  'visualDirection',
                  'layoutStrategy',
                  'conversionApproach',
                  'heroEyebrow',
                  'heroHeadline',
                  'heroSubheadline',
                  'ctaLabel',
                ],
              },
            },
          },
          required: [
            'businessName',
            'industry',
            'city',
            'targetCustomers',
            'websitePurpose',
            'concepts',
          ],
        },
      },
    }),
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    businessName?: string;
    industry?: string;
    city?: string;
    targetCustomers?: string;
    websitePurpose?: string;
    concepts?: Array<{
      conceptId: string;
      tagline: string;
      visualDirection: string;
      layoutStrategy: string;
      conversionApproach: string;
      heroEyebrow: string;
      heroHeadline: string;
      heroSubheadline: string;
      ctaLabel: string;
    }>;
  };

  const resolvedIndustry =
    SUPPORTED_WEBSITE_INDUSTRIES.find(
      (i) => i.toLowerCase() === String(parsed.industry || '').toLowerCase(),
    ) || inferredIndustry;

  const resolvedBusiness = (parsed.businessName || fallbackBusinessName).trim();
  const resolvedCity = (parsed.city || fallbackCity).trim();

  const updatedBase = buildThreeConceptsForRequest({
    businessName: resolvedBusiness,
    city: resolvedCity,
    industry: resolvedIndustry,
    customGoal: params.prompt,
  });

  const mergedConcepts: DesignConceptProposal[] = updatedBase.map((base) => {
    const aiMatch = parsed.concepts?.find((c) => c.conceptId === base.conceptId);
    if (!aiMatch) return base;
    return {
      ...base,
      tagline: aiMatch.tagline || base.tagline,
      visualDirection: aiMatch.visualDirection || base.visualDirection,
      layoutStrategy: aiMatch.layoutStrategy || base.layoutStrategy,
      conversionApproach: aiMatch.conversionApproach || base.conversionApproach,
      heroPreview: {
        ...base.heroPreview,
        eyebrow: aiMatch.heroEyebrow || base.heroPreview.eyebrow,
        headline: aiMatch.heroHeadline || base.heroPreview.headline,
        subheadline: aiMatch.heroSubheadline || base.heroPreview.subheadline,
        ctaLabel: aiMatch.ctaLabel || base.heroPreview.ctaLabel,
      },
    };
  });

  const strategy = INDUSTRY_INTELLIGENCE[resolvedIndustry];

  return {
    analysis: {
      businessName: resolvedBusiness,
      industry: resolvedIndustry,
      city: resolvedCity,
      targetCustomers: parsed.targetCustomers || strategy.audience,
      websitePurpose: parsed.websitePurpose || strategy.primaryGoal,
    },
    concepts: mergedConcepts,
  };
}

export async function createOrFindLeadFormForWebsite(params: {
  orgId: number;
  businessId?: number | null;
  businessName: string;
  ctaLabel: string;
}): Promise<number> {
  const existingForms = await db
    .select()
    .from(forms)
    .where(and(eq(forms.organizationId, params.orgId), eq(forms.isActive, true)));

  const matched =
    (params.businessId
      ? existingForms.find(
          (f) => f.formType === 'LEAD_FORM' && f.businessId === params.businessId,
        )
      : undefined) || existingForms.find((f) => f.formType === 'LEAD_FORM');

  if (matched) return matched.id;

  const [createdForm] = await db
    .insert(forms)
    .values({
      organizationId: params.orgId,
      businessId: params.businessId ?? null,
      name: `${params.businessName} Estimate & Contact Form`,
      formType: 'LEAD_FORM',
      description: `Captures inquiries directly from ${params.businessName}'s website into CRM Leads.`,
      submitLabel: params.ctaLabel || 'Request Estimate',
      thankYouMessage: `Thank you! ${params.businessName} received your inquiry and will follow up promptly.`,
      fields: [
        { name: 'full_name', label: 'Full Name', type: 'text', required: true },
        { name: 'phone', label: 'Phone Number', type: 'phone', required: true },
        { name: 'email', label: 'Email Address', type: 'email', required: true },
        { name: 'project_details', label: 'Project Scope or Notes', type: 'textarea', required: false },
      ],
      isActive: true,
    })
    .returning();

  return createdForm.id;
}

export async function generateFullWebsiteFromConcept(params: {
  orgId: number;
  businessId?: number | null;
  prompt?: string;
  businessName: string;
  city: string;
  industry: WebsiteIndustry;
  designConcept: DesignConceptId;
  phone?: string;
  email?: string;
  address?: string;
  whatsappNumber?: string;
  offer?: string;
  status?: 'DRAFT' | 'PUBLISHED';
  enhanceWithGemini?: boolean;
}) {
  const brief = parseWebsiteBriefFromPrompt(params.prompt || '');

  const ctx = await fetchVerifiedBusinessContext({
    orgId: params.orgId,
    businessId: params.businessId,
  });

  const resolvedBusinessName =
    params.businessName?.trim() || brief.businessName || 'Local Service Business';
  const resolvedCity = params.city?.trim() || brief.city || 'Austin, TX';
  const resolvedPhone =
    params.phone?.trim() || brief.phone || ctx.biz?.phone || ctx.org?.phone || '';
  const resolvedEmail = params.email?.trim() || ctx.biz?.email || ctx.org?.email || '';
  const resolvedAddress =
    params.address?.trim() ||
    ctx.biz?.address ||
    ctx.org?.address ||
    `${resolvedCity} Service Area`;
  let resolvedWhatsapp = (params.whatsappNumber || brief.whatsappNumber || '').replace(/\D/g, '');
  if (!resolvedWhatsapp && resolvedPhone && /whatsapp/i.test(params.prompt || '')) {
    resolvedWhatsapp = resolvedPhone.replace(/\D/g, '');
  }
  const resolvedOffer = params.offer?.trim() || brief.offer;

  const blueprint = generateMultiPageWebsiteBlueprint({
    businessName: resolvedBusinessName,
    city: resolvedCity,
    industry: params.industry,
    designConcept: params.designConcept,
    phone: resolvedPhone,
    email: resolvedEmail,
    address: resolvedAddress,
    whatsappNumber: resolvedWhatsapp || undefined,
    serviceAreas: ctx.gbp?.serviceAreas?.length ? ctx.gbp.serviceAreas : undefined,
    realTestimonials: ctx.realTestimonials,
    offer: resolvedOffer,
  });

  const promptText = params.prompt?.trim();
  if (params.enhanceWithGemini && promptText && process.env['GEMINI_API_KEY']) {
    const ai = getGeminiClient();
    const conceptPreset = DESIGN_CONCEPT_PRESETS[params.designConcept];
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Tailor the Home hero copy and About narrative for this ${params.industry} website.\n\nBusiness Name: ${params.businessName}\nCity: ${params.city}\nDesign Concept: ${conceptPreset.label} (${conceptPreset.tagline})\nUser Brief: \"${promptText}\"\n\nRULES:\n- Zero fabricated credentials, awards, review stats, or license numbers.\n- Keep headlines crisp (under 14 words) and subheadlines focused on concrete customer value.`,
        config: {
          systemInstruction:
            'You are a senior conversion copywriter at an architectural digital agency. Return clean JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              homeHeroEyebrow: { type: Type.STRING },
              homeHeroHeadline: { type: Type.STRING },
              homeHeroSubheadline: { type: Type.STRING },
              homeCtaLabel: { type: Type.STRING },
              aboutHeadline: { type: Type.STRING },
              aboutBody: { type: Type.STRING },
              homeMetaDescription: { type: Type.STRING },
            },
            required: [
              'homeHeroEyebrow',
              'homeHeroHeadline',
              'homeHeroSubheadline',
              'homeCtaLabel',
              'aboutHeadline',
              'aboutBody',
              'homeMetaDescription',
            ],
          },
        },
      }),
    );

    try {
      const tailored = JSON.parse((response.text ?? '{}').trim()) as {
        homeHeroEyebrow?: string;
        homeHeroHeadline?: string;
        homeHeroSubheadline?: string;
        homeCtaLabel?: string;
        aboutHeadline?: string;
        aboutBody?: string;
        homeMetaDescription?: string;
      };
      const homePage = blueprint.pages.find((p) => p.isHomePage);
      if (homePage && homePage.sections[0]) {
        homePage.sections[0].eyebrow = tailored.homeHeroEyebrow || homePage.sections[0].eyebrow;
        homePage.sections[0].heading = tailored.homeHeroHeadline || homePage.sections[0].heading;
        homePage.sections[0].subheading =
          tailored.homeHeroSubheadline || homePage.sections[0].subheading;
        homePage.sections[0].ctaLabel = tailored.homeCtaLabel || homePage.sections[0].ctaLabel;
        if (tailored.homeMetaDescription) {
          homePage.seo.metaDescription = tailored.homeMetaDescription.slice(0, 158);
          homePage.seo.ogDescription = tailored.homeMetaDescription.slice(0, 158);
        }
      }
      const aboutPage = blueprint.pages.find((p) => p.pageType === 'ABOUT');
      if (aboutPage && aboutPage.sections[0]) {
        aboutPage.sections[0].heading = tailored.aboutHeadline || aboutPage.sections[0].heading;
        aboutPage.sections[0].body = tailored.aboutBody || aboutPage.sections[0].body;
      }
    } catch {
      // Keep deterministic blueprint copy if JSON parse edge case occurs
    }
  }

  let finalSlug = slugifyStudioText(blueprint.slug) || 'website';
  const [dupSite] = await db
    .select({ id: websites.id })
    .from(websites)
    .where(and(eq(websites.organizationId, params.orgId), eq(websites.slug, finalSlug)))
    .limit(1);

  if (dupSite) {
    finalSlug = `${finalSlug.slice(0, 44)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  const formId = await createOrFindLeadFormForWebsite({
    orgId: params.orgId,
    businessId: params.businessId,
    businessName: resolvedBusinessName,
    ctaLabel: blueprint.pages[0]?.sections[0]?.ctaLabel || 'Request Estimate',
  });

  const siteStatus = params.status || 'DRAFT';

  const [website] = await db
    .insert(websites)
    .values({
      organizationId: params.orgId,
      businessId: params.businessId ?? null,
      name: blueprint.name,
      slug: finalSlug,
      industry: params.industry,
      designConcept: params.designConcept,
      status: siteStatus,
      designTokens: blueprint.designTokens,
      navigation: blueprint.navigation,
      footerConfig: blueprint.footerConfig,
      seoDefaults: blueprint.seoDefaults,
      publishedAt: siteStatus === 'PUBLISHED' ? new Date() : null,
    })
    .returning();

  const pages = [];
  for (const page of blueprint.pages) {
    const sections = page.sections.map((s) => {
      if (s.type === 'cta' || s.type === 'hero') {
        return { ...s, formId: formId };
      }
      return s;
    });
    const [created] = await db
      .insert(websitePages)
      .values({
        websiteId: website.id,
        organizationId: params.orgId,
        formId: page.isHomePage ? formId : null,
        pageType: page.pageType,
        title: page.title,
        slug: page.slug,
        isHomePage: page.isHomePage,
        sortOrder: page.sortOrder,
        seo: page.seo,
        sections,
        status: siteStatus === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
      })
      .returning();
    pages.push(created);
  }

  return { website, pages, formId };
}
