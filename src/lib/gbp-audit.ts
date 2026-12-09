export interface GbpAuditInput {
  businessName: string;
  primaryCategory: string;
  secondaryCategories: string[];
  serviceAreas: string[];
  phone: string;
  website: string;
  address: string;
  city: string;
  state: string;
  hoursSummary: string;
  gbpListingUrl: string;
  photosCount: number;
  postsLast30Days: number;
}

export interface GbpChecklistItem {
  key: string;
  label: string;
  category: string;
  passed: boolean;
  weight: number;
  recommendation: string;
}

export interface GbpAuditEvaluation {
  score: number;
  passedCount: number;
  totalCount: number;
  checklist: GbpChecklistItem[];
  recommendations: string[];
  summary: string;
}

export function scoreGbpProfile(input: GbpAuditInput): GbpAuditEvaluation {
  const checklist: GbpChecklistItem[] = [
    {
      key: 'primary_category',
      label: 'Primary GBP Category Selected',
      category: 'Relevance',
      passed: input.primaryCategory.trim().length >= 3,
      weight: 12,
      recommendation:
        'Select the most accurate Google Business Profile primary category (e.g. Roofing contractor, Plumber, HVAC contractor).',
    },
    {
      key: 'secondary_categories',
      label: 'Secondary Service Categories Listed',
      category: 'Relevance',
      passed: input.secondaryCategories.filter((c) => c.trim().length > 0).length >= 1,
      weight: 8,
      recommendation:
        'Add 2–4 relevant secondary categories to capture specialty service searches.',
    },
    {
      key: 'local_phone',
      label: 'Local NAP Phone Number Set',
      category: 'Trust & NAP',
      passed: input.phone.trim().length >= 7,
      weight: 10,
      recommendation:
        'Add a local area-code phone number matching website and directory citations.',
    },
    {
      key: 'website_url',
      label: 'Verified Website URL Linked',
      category: 'Conversion',
      passed: input.website.trim().startsWith('http'),
      weight: 10,
      recommendation:
        'Link a fast, mobile-friendly service landing page URL to convert map views into calls.',
    },
    {
      key: 'location_nap',
      label: 'Address / City & State Complete',
      category: 'Trust & NAP',
      passed: Boolean(input.city.trim() && input.state.trim()),
      weight: 10,
      recommendation:
        'Complete street/city/state metadata to reinforce local map-pack eligibility.',
    },
    {
      key: 'service_areas',
      label: 'Target Service Areas Configured',
      category: 'Reach',
      passed: input.serviceAreas.filter((a) => a.trim().length > 0).length >= 2,
      weight: 10,
      recommendation:
        'Specify at least 2–5 priority cities or ZIP codes covered by field crews.',
    },
    {
      key: 'business_hours',
      label: 'Operating Hours Documented',
      category: 'Conversion',
      passed: input.hoursSummary.trim().length >= 5,
      weight: 10,
      recommendation:
        'Document accurate weekly and emergency hours so prospects know when crews answer.',
    },
    {
      key: 'gbp_url',
      label: 'Google Maps Listing URL Linked',
      category: 'Tracking',
      passed: input.gbpListingUrl.trim().startsWith('http'),
      weight: 8,
      recommendation:
        'Save the canonical Google Maps / GBP share URL for quick audit and review tracking.',
    },
    {
      key: 'photos_proof',
      label: 'Visual Proof (10+ Job-Site / Team Photos)',
      category: 'Engagement',
      passed: input.photosCount >= 10,
      weight: 12,
      recommendation:
        'Upload at least 10 authentic job-site, branded truck, and team photos.',
    },
    {
      key: 'recent_posts',
      label: 'Active GBP Updates (2+ Posts / 30 Days)',
      category: 'Engagement',
      passed: input.postsLast30Days >= 2,
      weight: 10,
      recommendation:
        'Publish at least 2 Google Business Profile offer or project updates per month.',
    },
  ];

  const score = checklist.reduce((sum, item) => sum + (item.passed ? item.weight : 0), 0);
  const failed = checklist.filter((item) => !item.passed);
  const passedCount = checklist.length - failed.length;
  const recommendations = failed.map((item) => item.recommendation);

  const summary =
    failed.length === 0
      ? `${input.businessName} passed all ${checklist.length} local GBP audit checkpoints (100/100).`
      : `${input.businessName} scored ${score}/100 (${passedCount}/${checklist.length} checks passed). Top priorities: ${failed
          .slice(0, 3)
          .map((f) => f.label)
          .join(', ')}.`;

  return {
    score,
    passedCount,
    totalCount: checklist.length,
    checklist,
    recommendations,
    summary,
  };
}

export function generateReviewReplyDraft(params: {
  reviewerName: string;
  rating: number;
  content: string;
  businessName: string;
}): string {
  const first = params.reviewerName.trim().split(/\s+/)[0] || 'there';
  const biz = params.businessName.trim() || 'our team';

  if (params.rating >= 5) {
    return `Thank you so much, ${first}! We truly appreciate you trusting ${biz} and taking the time to share your 5-star experience. Our local crew takes pride in delivering reliable work, and we are always here whenever you need us again.`;
  }

  if (params.rating === 4) {
    return `Thank you for the 4-star review, ${first}! We are glad ${biz} could help, and we are always looking for ways to make every project a 5-star experience. Please reach out anytime if there is anything more we can assist with.`;
  }

  return `Thank you for sharing this feedback, ${first}. At ${biz}, we take every customer concern seriously and want to make this right. Please contact our office directly so a manager can review your job details and resolve this promptly.`;
}
