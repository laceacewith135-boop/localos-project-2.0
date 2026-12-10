export type WebsiteIndustryName =
  | 'Roofing' | 'Plumbing' | 'HVAC' | 'Electrical' | 'Landscaping'
  | 'Construction' | 'Home Renovation' | 'Dental' | 'Medical Clinic'
  | 'Law Firm' | 'Real Estate' | 'Cleaning' | 'Auto Repair'
  | 'Restaurant' | 'Salon & Spa';

export function inferIndustryFromBrief(prompt: string, fallback: WebsiteIndustryName = 'Roofing'): WebsiteIndustryName {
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
  if (lower.includes('restaurant') || lower.includes('bistro') || lower.includes('dining') || lower.includes('cafe')) return 'Restaurant';
  return fallback;
}
