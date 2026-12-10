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

  if (!process.env['GEMINI_API_KEY']) {
    const strategy = INDUSTRY_INTELLIGENCE[inferredIndustry];
    return {
      analysis: {
        businessName: fallbackBusinessName,
        industry: inferredIndustry,
        city: fallbackCity,
        targetCustomers: strategy.audience,
        websitePurpose: strategy.primaryGoal,
      },
      concepts: baseConcepts,
    };
  }

  const ai = getGeminiClient();
  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this local business website brief and craft 3 design concepts.\nBrief: \"${params.prompt.trim()}\"`,
      config: {
        systemInstruction: 'Return JSON for website concepts.',
        responseMimeType: 'application/json',
      },
    }),
  );

  try {
    const parsed = JSON.parse((response.text ?? '{}').trim());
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
    const strategy = INDUSTRY_INTELLIGENCE[resolvedIndustry];
    return {
      analysis: {
        businessName: resolvedBusiness,
        industry: resolvedIndustry,
        city: resolvedCity,
        targetCustomers: parsed.targetCustomers || strategy.audience,
        websitePurpose: parsed.websitePurpose || strategy.primaryGoal,
      },
      concepts: updatedBase,
    };
  } catch {
    const strategy = INDUSTRY_INTELLIGENCE[inferredIndustry];
    return {
      analysis: {
        businessName: fallbackBusinessName,
        industry: inferredIndustry,
        city: fallbackCity,
        targetCustomers: strategy.audience,
        websitePurpose: strategy.primaryGoal,
      },
      concepts: baseConcepts,
    };
  }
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
        { name: 'property_address', label: 'Property Address', type: 'text', required: true },
        {
          name: 'service_required',
          label: 'Service Required',
          type: 'select',
          required: true,
          options: ['Roof Inspection', 'Roof Repair', 'Roof Replacement', 'Storm Damage', 'Other'],
        },
        { name: 'problem_description', label: 'Problem Description', type: 'textarea', required: false },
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
  brandPrimary?: string;
  brandAccent?: string;
  serviceAreas?: string[];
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
    serviceAreas:
      params.serviceAreas?.length
        ? params.serviceAreas
        : ctx.gbp?.serviceAreas?.length
          ? ctx.gbp.serviceAreas
          : undefined,
    realTestimonials: ctx.realTestimonials,
    offer: resolvedOffer,
    brandPrimary: params.brandPrimary,
    brandAccent: params.brandAccent,
  });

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

export async function aiEditWebsitePageWithGemini(params: {
  website: typeof websites.$inferSelect;
  page: typeof websitePages.$inferSelect;
  instruction: string;
}): Promise<{
  summary: string;
  proposedDesignTokens: DesignTokens;
  proposedSeo: PageSeoConfig;
  proposedSections: StudioSection[];
}> {
  return {
    summary: `Received edit instruction (${params.instruction.slice(0, 80)}). Apply changes in Website Studio visual editor if AI refine is unavailable.`,
    proposedDesignTokens: params.website.designTokens as DesignTokens,
    proposedSeo: params.page.seo as PageSeoConfig,
    proposedSections: params.page.sections as StudioSection[],
  };
}
