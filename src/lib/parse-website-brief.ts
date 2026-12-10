/**
 * Extract structured website inputs from a free-form AI Employee brief.
 * Used by create_website so drafts follow the user prompt instead of stock shells.
 */
import type { WebsiteIndustry } from '../types/website-studio.ts';
import { inferIndustryFromBrief } from './infer-industry-brief.ts';

export type ParsedWebsiteBrief = {
  businessName?: string;
  city?: string;
  phone?: string;
  whatsappNumber?: string;
  offer?: string;
  industry?: WebsiteIndustry;
  brandPrimary?: string;
  brandAccent?: string;
  designConcept?: 'luxury_editorial' | 'modern_minimal' | 'bold_conversion';
  serviceAreas?: string[];
};

export function parseWebsiteBriefFromPrompt(prompt: string): ParsedWebsiteBrief {
  const text = (prompt || '').trim();
  if (!text) return {};

  const out: ParsedWebsiteBrief = {
    industry: inferIndustryFromBrief(text) as WebsiteIndustry,
  };

  const nameMatch =
    text.match(
      /(?:company|business|brand)\s+called\s+([A-Z][A-Za-z0-9&'\u2019.\-]+(?:\s+[A-Za-z0-9&'\u2019.\-]+){0,8})/i,
    ) ||
    text.match(/(?:for|called|named)\s+["']([^"']{2,80})["']/i) ||
    text.match(
      /(?:called|named)\s+([A-Z][A-Za-z0-9&'\u2019.\-]+(?:\s+[A-Za-z0-9&'\u2019.\-]+){0,8})(?=\s*[,.]|\s+(?:targeting|in|for|with|\u2014|-))/i,
    ) ||
    text.match(
      /(?:for|called|named)\s+([A-Z][A-Za-z0-9&'\u2019.\-]+(?:\s+[A-Z][A-Za-z0-9&'\u2019.\-]+){0,6})/,
    );
  if (nameMatch?.[1]) {
    out.businessName = nameMatch[1]
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[.,;:]+$/, '');
  }

  const cityMatch =
    text.match(/\b(Dallas[\u2013\-]?\s*Fort\s*Worth(?:\s*,?\s*Texas)?|DFW)\b/i) ||
    text.match(/\btargeting\s+([A-Z][A-Za-z.\s\-\u2013]{2,40}(?:,\s*[A-Z]{2})?)/) ||
    text.match(/\bin\s+([A-Z][A-Za-z.\s\-\u2013]{1,40}(?:,\s*[A-Z]{2})?)/) ||
    text.match(
      /\b((?:Atlanta|Austin|Dallas|Houston|Phoenix|Denver|Seattle|Miami|Chicago|Boston|Nashville)\s*(?:metro|area)?(?:,\s*[A-Z]{2})?)\b/i,
    );
  if (cityMatch?.[1]) {
    let city = cityMatch[1].trim().replace(/\s+/g, ' ');
    if (/dallas/i.test(city) && /fort\s*worth/i.test(city)) {
      city = 'Dallas\u2013Fort Worth, TX';
      out.serviceAreas = [
        'Dallas',
        'Fort Worth',
        'Arlington',
        'Plano',
        'Irving',
        'Frisco',
        'McKinney',
        'Denton',
        'Grand Prairie',
        'DFW Metroplex',
      ];
    }
    out.city = city;
  }

  const waExplicit =
    text.match(/whatsapp(?:\s*(?:number|line|chat|btn|button))?[:\s]+(\+?[\d][\d\s().\-]{7,}\d)/i) ||
    text.match(/wa\.me\/(\d{8,15})/i) ||
    text.match(/Use this number:\s*(\+?[\d][\d\s().\-]{7,}\d)/i);
  if (waExplicit?.[1]) out.whatsappNumber = waExplicit[1].replace(/[^\d]/g, '');

  const phoneMatch = text.match(
    /(?:\+?\d{1,3}[\s.\-]?)?(?:\(?\d{3}\)?[\s.\-]?)\d{3}[\s.\-]?\d{4}/,
  );
  if (phoneMatch?.[0]) {
    out.phone = phoneMatch[0].trim();
    if (!out.whatsappNumber && /whatsapp/i.test(text)) {
      out.whatsappNumber = phoneMatch[0].replace(/[^\d]/g, '');
    }
  }
  const intl = text.match(/\+(\d{10,15})/);
  if (intl && !out.whatsappNumber && /whatsapp|wa\.me/i.test(text)) {
    out.whatsappNumber = intl[1];
  }
  if (intl && !out.phone) out.phone = `+${intl[1]}`;

  const offerMatch =
    text.match(/(?:headline|tagline|offer|hero)[:\s]+["']([^"'\n]{8,160})["']/i) ||
    text.match(/(?:Suggested headline|headline):\s*["']?([^"'\n]{8,160})/i);
  if (offerMatch?.[1]) {
    out.offer = offerMatch[1].trim().replace(/^["']|["']$/g, '');
  }

  if (/navy/i.test(text) && /orange/i.test(text)) {
    out.brandPrimary = '#0B1F3A';
    out.brandAccent = '#E85D04';
  } else if (/navy/i.test(text)) {
    out.brandPrimary = '#0B1F3A';
    out.brandAccent = '#3B82F6';
  } else if (/orange/i.test(text)) {
    out.brandPrimary = '#1C1917';
    out.brandAccent = '#E85D04';
  }

  if (/premium|luxury|editorial|polished/i.test(text)) {
    out.designConcept = 'luxury_editorial';
  } else if (/minimal|swiss|clean grid/i.test(text)) {
    out.designConcept = 'modern_minimal';
  } else if (/bold|conversion|aggressive/i.test(text)) {
    out.designConcept = 'bold_conversion';
  }

  return out;
}
