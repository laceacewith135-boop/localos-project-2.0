export type WebsiteIndustry =
  | 'Roofing'
  | 'Plumbing'
  | 'HVAC'
  | 'Electrical'
  | 'Landscaping'
  | 'Construction'
  | 'Home Renovation'
  | 'Dental'
  | 'Medical Clinic'
  | 'Law Firm'
  | 'Real Estate'
  | 'Cleaning'
  | 'Auto Repair'
  | 'Restaurant'
  | 'Salon & Spa';

export type DesignConceptId = 'luxury_editorial' | 'modern_minimal' | 'bold_conversion';

export type PageType =
  | 'HOME'
  | 'ABOUT'
  | 'SERVICES'
  | 'SERVICE_DETAIL'
  | 'PROJECTS'
  | 'TESTIMONIALS'
  | 'CONTACT'
  | 'FAQ'
  | 'BLOG'
  | 'CUSTOM';

export type StudioSectionType =
  | 'hero'
  | 'trust_bar'
  | 'services'
  | 'features'
  | 'gallery'
  | 'steps'
  | 'pricing'
  | 'testimonials'
  | 'service_areas'
  | 'faq'
  | 'appointment'
  | 'lead_form'
  | 'about'
  | 'blog_posts'
  | 'cta';

export type SectionLayoutVariant =
  | 'editorial_split'
  | 'centered_minimal'
  | 'bold_capture'
  | 'bento_asymmetric'
  | 'grid_cards'
  | 'numbered_list'
  | 'magazine_columns'
  | 'compact_band';

export interface StudioMediaAsset {
  url: string;
  alt: string;
  caption?: string;
  aspectRatio?: '16:9' | '4:3' | '1:1' | '3:4';
  isClientOwned?: boolean;
}

export interface StudioServiceItem {
  title: string;
  description: string;
  tag?: string;
  highlight?: boolean;
  ctaLabel?: string;
  ctaHref?: string;
  imageUrl?: string;
  imageAlt?: string;
}

export interface StudioPricingTier {
  name: string;
  audience: string;
  priceLabel: string;
  cadence: string;
  summary: string;
  featured?: boolean;
  limits: string[];
  ctaLabel: string;
}

export interface StudioTestimonialItem {
  quote: string;
  authorName: string;
  authorContext: string;
  outcome?: string;
  isPlaceholder?: boolean;
}

export interface StudioFaqItem {
  question: string;
  answer: string;
}

export interface StudioSection {
  id: string;
  type: StudioSectionType;
  layout: SectionLayoutVariant;
  eyebrow?: string;
  heading: string;
  subheading?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  secondaryCtaLabel?: string;
  secondaryCtaHref?: string;
  media?: StudioMediaAsset;
  gallery?: StudioMediaAsset[];
  items?: StudioServiceItem[];
  pricingTiers?: StudioPricingTier[];
  testimonials?: StudioTestimonialItem[];
  faqs?: StudioFaqItem[];
  areas?: string[];
  stats?: Array<{ value: string; label: string }>;
  spacing?: 'compact' | 'balanced' | 'airy';
  tone?: 'canvas' | 'surface' | 'contrast';
  showBookingWidget?: boolean;
  showFormWidget?: boolean;
}

export interface DesignTokens {
  paletteId: string;
  conceptId: DesignConceptId;
  backgroundColor: string;
  surfaceColor: string;
  contrastBgColor: string;
  contrastTextColor: string;
  primaryColor: string;
  accentColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  displayFont: string;
  bodyFont: string;
  radiusScale: 'sharp' | 'refined' | 'soft';
  spacingScale: 'compact' | 'balanced' | 'airy';
  buttonStyle: 'solid' | 'editorial_underline' | 'pill_clean';
  headerStyle: 'editorial_top' | 'minimal_bar' | 'conversion_sticky';
  footerStyle: 'architectural' | 'minimal_row' | 'conversion_directory';
}

export interface WebsiteNavItem {
  label: string;
  slug: string;
  isCta?: boolean;
}

export interface WebsiteFooterConfig {
  tagline: string;
  address: string;
  phone: string;
  email: string;
  whatsappNumber?: string;
  businessHours?: string;
  copyrightText: string;
  serviceAreas: string[];
  columns: Array<{
    heading: string;
    links: Array<{ label: string; slug: string }>;
  }>;
}

export interface WebsiteSeoDefaults {
  titleSuffix: string;
  defaultDescription: string;
  ogImageUrl: string;
  city: string;
  region: string;
  country: string;
  priceRange: string;
  businessHours: string;
}

export interface PageSeoConfig {
  metaTitle: string;
  metaDescription: string;
  ogTitle: string;
  ogDescription: string;
  canonicalPath: string;
  noIndex?: boolean;
}

export interface DesignConceptProposal {
  conceptId: DesignConceptId;
  label: string;
  tagline: string;
  visualDirection: string;
  typographySummary: string;
  layoutStrategy: string;
  conversionApproach: string;
  designTokens: DesignTokens;
  heroPreview: {
    eyebrow: string;
    headline: string;
    subheadline: string;
    ctaLabel: string;
    imageUrl: string;
    imageAlt: string;
  };
  recommendedPages: Array<{
    pageType: PageType;
    title: string;
    slug: string;
    summary: string;
  }>;
}

export interface WebsiteRecord {
  id: number;
  organizationId: number;
  businessId: number | null;
  name: string;
  slug: string;
  industry: WebsiteIndustry | string;
  designConcept: DesignConceptId;
  status: 'DRAFT' | 'PUBLISHED';
  customDomain: string;
  sslStatus: 'NONE' | 'PENDING_DNS' | 'ACTIVE';
  designTokens: DesignTokens;
  navigation: WebsiteNavItem[];
  footerConfig: WebsiteFooterConfig;
  seoDefaults: WebsiteSeoDefaults;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebsitePageRecord {
  id: number;
  websiteId: number;
  organizationId: number;
  formId: number | null;
  formName?: string | null;
  pageType: PageType;
  title: string;
  slug: string;
  isHomePage: boolean;
  sortOrder: number;
  seo: PageSeoConfig;
  sections: StudioSection[];
  status: 'DRAFT' | 'PUBLISHED';
  viewsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WebsiteMediaRecord {
  id: number;
  organizationId: number;
  websiteId: number | null;
  title: string;
  altText: string;
  category: string;
  mimeType: string;
  width: number;
  height: number;
  aspectRatio: string;
  url: string;
  sourceType: 'CURATED_STUDIO' | 'CLIENT_UPLOAD' | 'EXTERNAL_URL';
  createdAt: string;
}
