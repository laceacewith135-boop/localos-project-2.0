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
};

export function parseWebsiteBriefFromPrompt(prompt: string): ParsedWebsiteBrief {
  const text = (prompt || '').trim();
  if (!text) return {};

  const out: ParsedWebsiteBrief = {
    industry: inferIndustryFromBrief(text) as WebsiteIndustry,
  };

  const nameMatch =
    text.match(/(?:for|called|named|business(?:\s+name)?)\s+["']([^"']{2,80})["']/i) ||
    text.match(
      /(?:for|called|named)\s+([A-Z][A-Za-z0-9&'’.\-]+(?:\s+[A-Z][A-Za-z0-9&'’.\-]+){0,5})(?:\s+(?:website|site|landing|page|in|with|that|,|\.|$))/i,
    );
  if (nameMatch?.[1]) out.businessName = nameMatch[1].trim().replace(/\s+/g, ' ');

  const cityMatch =
    text.match(/\bin\s+([A-Z][A-Za-z.\s\-]{1,40}(?:,\s*[A-Z]{2})?)/) ||
    text.match(
      /\b((?:Atlanta|Austin|Dallas|Houston|Phoenix|Denver|Seattle|Miami|Chicago|Boston|Nashville)\s*(?:metro|area)?(?:,\s*[A-Z]{2})?)\b/i,
    );
  if (cityMatch?.[1]) out.city = cityMatch[1].trim().replace(/\s+/g, ' ');

  const waExplicit =
    text.match(/whatsapp(?:\s*(?:number|line|chat|btn|button))?[:\s]+(\+?[\d][\d\s().\-]{7,}\d)/i) ||
    text.match(/wa\.me\/(\d{8,15})/i);
  if (waExplicit?.[1]) out.whatsappNumber = waExplicit[1].replace(/[^\d]/g, '');

  const phoneMatch = text.match(/(?:\+?\d{1,3}[\s.\-]?)?(?:\(?\d{3}\)?[\s.\-]?)\d{3}[\s.\-]?\d{4}/);
  if (phoneMatch?.[0]) {
    out.phone = phoneMatch[0].trim();
    if (!out.whatsappNumber && /whatsapp/i.test(text)) {
      out.whatsappNumber = phoneMatch[0].replace(/[^\d]/g, '');
    }
  }

  const offerMatch = text.match(/(?:headline|tagline|offer|hero)[:\s]+["']?([^"'\n]{8,140})/i);
  if (offerMatch?.[1]) {
    out.offer = offerMatch[1].trim();
  } else {
    const first = text.split(/[\n.!?]/)[0]?.trim() || '';
    if (first.length >= 20 && first.length <= 140 && !/^create\b/i.test(first)) {
      out.offer = first;
    }
  }
  return out;
}
