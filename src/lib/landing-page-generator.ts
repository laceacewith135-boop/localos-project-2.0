export type LocalIndustry =
  | 'Roofing'
  | 'HVAC'
  | 'Plumbing'
  | 'Electrical'
  | 'Dental'
  | 'Landscaping'
  | 'Solar'
  | 'Painting'
  | 'Remodeling'
  | 'Pest Control'
  | 'Auto Repair'
  | 'Cleaning';

export const LOCAL_INDUSTRIES: LocalIndustry[] = [
  'Roofing',
  'HVAC',
  'Plumbing',
  'Electrical',
  'Dental',
  'Landscaping',
  'Solar',
  'Painting',
  'Remodeling',
  'Pest Control',
  'Auto Repair',
  'Cleaning',
];

export type LandingPageTheme =
  | 'electric_cobalt'
  | 'architectural_bronze'
  | 'clinical_emerald'
  | 'industrial_navy';

export const LANDING_THEMES: Array<{
  id: LandingPageTheme;
  name: string;
  primary: string;
  accent: string;
  surface: string;
}> = [
  { id: 'electric_cobalt', name: 'Electric Cobalt', primary: '#2563eb', accent: '#3b82f6', surface: '#0f172a' },
  { id: 'architectural_bronze', name: 'Architectural Bronze', primary: '#b45309', accent: '#d97706', surface: '#1c1917' },
  { id: 'clinical_emerald', name: 'Clinical Emerald', primary: '#059669', accent: '#10b981', surface: '#064e3b' },
  { id: 'industrial_navy', name: 'Industrial Navy', primary: '#1e3a8a', accent: '#3b82f6', surface: '#020617' },
];

export interface GeneratedSection {
  type: 'services' | 'proof' | 'faq' | 'cta' | 'features' | 'steps' | 'reviews' | 'trust_bar';
  heading: string;
  body: string;
  items?: string[];
}

export interface GeneratedLandingPage {
  title: string;
  slug: string;
  industry: LocalIndustry;
  theme: LandingPageTheme;
  headline: string;
  subheadline: string;
  ctaLabel: string;
  phone: string;
  sections: GeneratedSection[];
}

export interface GeneratorInput {
  industry: LocalIndustry;
  businessName: string;
  city?: string;
  offer?: string;
  phone?: string;
  theme?: LandingPageTheme;
}

const INDUSTRY_DEFAULTS: Record<
  LocalIndustry,
  {
    theme: LandingPageTheme;
    headline: (biz: string, city: string, offer?: string) => string;
    subheadline: (city: string) => string;
    ctaLabel: string;
    phone: string;
    trustBar: { heading: string; body: string; items: string[] };
    services: { heading: string; body: string; items: string[] };
    steps: { heading: string; body: string; items: string[] };
    proof: { heading: string; body: string; items: string[] };
    reviews: { heading: string; body: string; items: string[] };
    faq: { heading: string; body: string; items: string[] };
    cta: { heading: string; body: string; items: string[] };
  }
> = {
  Roofing: {
    theme: 'electric_cobalt',
    headline: (biz, city, offer) =>
      offer || `${biz} — ${city}'s Storm-Damage Roof Replacement & Inspection Experts`,
    subheadline: (city) =>
      `Licensed & insured local master roofers serving ${city} homeowners with drone inspections, zero-surprise itemized estimates, and 100% insurance claim assistance.`,
    ctaLabel: 'Claim Free 21-Point Inspection',
    phone: '(512) 555-0142',
    trustBar: {
      heading: 'Verified Local Performance',
      body: 'Austin Metro & Travis County Credibility Standards',
      items: [
        '1,850+ Roofs Completed',
        '4.9★ Average (260+ Reviews)',
        '< 24 Hr Drone Reports',
        '10-Yr Workmanship Guarantee',
      ],
    },
    services: {
      heading: 'Precision Roofing & Restoration Capabilities',
      body: 'Every installation is backed by manufacturer master-elite certification and drone photo documentation.',
      items: [
        'Complete Architectural Shingle & Metal Roof Replacement with Lifetime Warranty',
        '24/7 Rapid Response Emergency Tarping & Active Leak Repair',
        'Insurance Claim Storm & Hail Damage Audits with Adjuster Liaison',
        'Gutter, Ridge Vent & Attic Thermal Ventilation Optimization',
      ],
    },
    steps: {
      heading: 'How It Works — Simple & Stress-Free',
      body: 'From first call to spotless cleanup, our process eliminates stress and unexpected expenses.',
      items: [
        '01. 60-Second Request — Share your address and preferred inspection date.',
        '02. Drone & Attic Inspection — We document shingle wear, flashing, and moisture.',
        '03. Upfront Itemized Estimate — Complete transparency with $0 down financing options.',
        '04. 1-Day Flawless Execution — Installed by certified crews with magnetic nail sweep.',
      ],
    },
    proof: {
      heading: 'Certified Master Craftsmanship',
      body: 'Unlike fly-by-night storm chasers, we are full-time local residents backed by industry-leading certifications.',
      items: [
        'GAF Master Elite & Owens Corning Platinum Preferred Contractor',
        'BBB A+ Accredited Business with zero unresolved complaints',
        '$2,000,000 General Liability & Full Worker Compensation Coverage',
      ],
    },
    reviews: {
      heading: 'Verified Homeowner Feedback',
      body: 'Real results from neighbors who trusted us with their largest investment.',
      items: [
        '★★★★★ "Our roof had severe hail damage after the spring storm. They handled the insurance adjuster directly and our new architectural roof was finished in a single day." — David M., Central Hills',
        '★★★★★ "Zero high-pressure sales. The drone photos clearly showed where the leaks were originating. Upfront pricing and impeccably clean yard." — Sarah K., Oak Ridge',
        '★★★★★ "Professional from start to finish. Best contractor experience we have had in 15 years of homeownership." — Marcus & Elena T., Riverfront',
      ],
    },
    faq: {
      heading: 'Frequently Asked Questions',
      body: 'Everything you need to know before scheduling your inspection.',
      items: [
        'Q: Is the 21-point roof inspection truly free? — A: Yes, 100% free with zero obligation. We provide high-resolution drone photos and an honest condition report.',
        'Q: Will my homeowners insurance cover roof replacement? — A: If your roof has hail or wind storm damage, your policy typically covers full replacement minus your deductible.',
        'Q: How long does a standard roof replacement take? — A: Most residential homes (up to 3,500 sq ft) are completed in just one day, including tear-off, installation, and cleanup.',
        'Q: What warranties are included? — A: You receive our 10-year workmanship warranty plus up to a 50-year non-prorated manufacturer warranty.',
      ],
    },
    cta: {
      heading: "Don't Wait Until Minor Leaks Cause Costly Attic & Structural Damage",
      body: 'Schedule your complimentary inspection today or call our dispatch desk for immediate support.',
      items: ['No obligation', 'Same-week appointments available', 'Locally owned & operated'],
    },
  },

  HVAC: {
    theme: 'electric_cobalt',
    headline: (biz, city, offer) =>
      offer || `${city}'s Trusted Same-Day AC & Heating Specialists`,
    subheadline: (city) =>
      `Certified NATE technicians providing 24/7 emergency AC repair, high-efficiency replacements, and upfront flat-rate pricing across ${city}.`,
    ctaLabel: 'Claim $79 Tune-Up Special',
    phone: '(720) 555-0194',
    trustBar: {
      heading: 'Proven Heating & Cooling Reliability',
      body: 'Local Service Guarantees',
      items: [
        '2,400+ Systems Serviced',
        '4.9★ Verified Rating',
        '2-Hour Emergency Arrival',
        '100% Satisfaction Guarantee',
      ],
    },
    services: {
      heading: 'Comprehensive Comfort & Air Quality Solutions',
      body: 'From seasonal maintenance to whisper-quiet inverter heat pumps, our licensed technicians keep your home comfortable year-round.',
      items: [
        'Rapid Diagnostic & Emergency AC Repair (All Major Makes & Models)',
        'High-Efficiency Heat Pump & Variable-Speed Inverter System Replacements',
        'Whole-Home Indoor Air Quality, HEPA Filtration & Dehumidification',
        'Comprehensive 28-Point Seasonal Safety & Energy Efficiency Tune-Up',
      ],
    },
    steps: {
      heading: 'The 4-Step Comfort Guarantee',
      body: 'No diagnostic guesswork, no pushy sales reps — just transparent cooling and heating excellence.',
      items: [
        '01. Quick Booking — Pick your 2-hour arrival window online or by phone.',
        '02. Precise Diagnostic — Digital system pressure, airflow, and electrical analysis.',
        '03. Upfront Flat-Rate Quote — Fixed pricing before any tools touch your equipment.',
        '04. Guaranteed Cold Air — Tested, calibrated, and backed by our 1-year repair warranty.',
      ],
    },
    proof: {
      heading: 'Accredited NATE-Certified Technicians',
      body: 'We carry fully stocked service vans so over 92% of AC and furnace repairs are completed on the very first visit.',
      items: [
        'EPA 608 Universal Certified & Factory Trained Specialists',
        'Utility Rebate Approved ($1,500+ Energy Efficiency Savings)',
        'Zero Surprise Diagnostic Guarantee',
      ],
    },
    reviews: {
      heading: 'What Homeowners Say About Our Service',
      body: 'Rated 4.9 stars by families who needed emergency cooling and transparent pricing.',
      items: [
        '★★★★★ "Our AC stopped blowing cold during a 102-degree heatwave. Technician arrived in 90 minutes, replaced the capacitor, and charged exactly what was quoted." — Michael R., Northwood',
        '★★★★★ "Installed a new Daikin heat pump system. Our electric bills dropped by 35% and the house has never been more comfortable." — Brenda P., Sunnyvale',
        '★★★★★ "Honest and knowledgeable. Another company told us we needed a $9,000 replacement; they fixed a minor wire fault for $160." — Jason W., Highland',
      ],
    },
    faq: {
      heading: 'HVAC Questions Answered',
      body: 'Transparent answers to your cooling and heating questions.',
      items: [
        'Q: How quickly can a technician reach my home? — A: We offer 2-hour arrival windows for emergency outages and same-day scheduling for routine service calls.',
        'Q: How do I know if I should repair or replace my unit? — A: If your system is under 10 years old and the repair cost is reasonable, repair is best. If it uses phased-out R-22 Freon or requires frequent expensive fixes, replacement saves money long-term.',
        'Q: Do you offer financing? — A: Yes, we offer 0% APR financing for up to 36 months on approved credit for all new system installations.',
      ],
    },
    cta: {
      heading: 'Restore Peak Cooling & Energy Efficiency Today',
      body: 'Book your discounted $79 inspection or call our dispatcher for same-day emergency cooling.',
      items: ['Upfront pricing', 'Fully stocked vans', 'No overtime diagnostic fees'],
    },
  },

  Plumbing: {
    theme: 'industrial_navy',
    headline: (biz, city, offer) =>
      offer || `${city}'s 24/7 Emergency Plumbers & Drain Cleaning Masters`,
    subheadline: (city) =>
      `Licensed master plumbers dispatched in 60 minutes across ${city}. Upfront flat-rate quotes, hydro-jetting, water heaters, and zero mess left behind.`,
    ctaLabel: 'Request Emergency Dispatch',
    phone: '(312) 555-0188',
    trustBar: {
      heading: 'Rapid Local Plumbing Protection',
      body: 'Emergency Standards',
      items: [
        '< 60 Min Emergency Arrival',
        'Licensed Master Plumbers',
        '100% Upfront Pricing',
        '5.0★ Google Rated',
      ],
    },
    services: {
      heading: 'Full-Service Residential & Commercial Plumbing',
      body: 'From stubborn mainline blockages to tankless water heater conversions, our master plumbers deliver long-lasting fixes.',
      items: [
        'Emergency Mainline Clog Clearing & High-Pressure Hydro-Jetting',
        'Tankless & Conventional Water Heater Repair & Same-Day Replacements',
        'Video Camera Sewer Line Diagnostics & Trenchless Pipe Relining',
        'Whole-Home Re-Piping, Gas Line Repairs & Leak Detection Scans',
      ],
    },
    steps: {
      heading: 'Fast Relief in 4 Simple Steps',
      body: 'Plumbing disasters demand rapid, clean, and honest solutions.',
      items: [
        '01. Instant Contact — Call our hotline or submit your project details online.',
        '02. Rapid Arrival — A fully stocked mobile workshop arrives at your door.',
        '03. Transparent Estimate — Exact flat rate provided before work begins.',
        '04. Permanent Fix & Cleanup — Thoroughly tested with shoe covers and clean drop cloths.',
      ],
    },
    proof: {
      heading: 'Licensed, Bonded & Insured Master Plumbers',
      body: 'State-licensed technicians with decades of local plumbing infrastructure experience.',
      items: [
        'State Master Plumbing License #MP-98412',
        'Certified Navien & Rinnai Tankless Installers',
        'Clean Jobsite Promise — We leave your home cleaner than we found it',
      ],
    },
    reviews: {
      heading: 'Real Stories from Relieved Customers',
      body: 'Read how our emergency teams saved local basements and restored hot water.',
      items: [
        '★★★★★ "Our water heater ruptured on a Sunday morning. The team arrived in 45 minutes, drained the tank, and had a new high-efficiency unit installed by 2 PM." — Chris B., Riverdale',
        '★★★★★ "Two other plumbers failed to clear our tree-root blocked mainline. Their camera scan found the exact obstruction and hydro-jetting cleared it in 30 minutes." — Kimberly S., West End',
      ],
    },
    faq: {
      heading: 'Plumbing FAQs',
      body: 'Quick answers for plumbing emergencies and upgrades.',
      items: [
        'Q: Do you charge extra for nights or weekends? — A: No, our emergency rates are transparent with zero surprise surge fees.',
        'Q: Can you diagnose hidden water leaks inside walls or slabs? — A: Yes, we utilize acoustic sensors, thermal cameras, and pressure decay equipment for non-destructive leak detection.',
      ],
    },
    cta: {
      heading: 'Stop Water Damage Before It Spreads',
      body: 'Call our emergency dispatch desk immediately or lock in your preferred appointment online.',
      items: ['Dispatched in under 60 minutes', 'Written warranty on all parts & labor'],
    },
  },

  Dental: {
    theme: 'clinical_emerald',
    headline: (biz, city, offer) =>
      offer || `Modern, Painless Family & Cosmetic Dentistry in ${city}`,
    subheadline: (city) =>
      `Experience gentle dental care with 3D digital imaging, same-day crowns, and sedation options in a calming, spa-like ${city} practice.`,
    ctaLabel: 'Book New Patient Exam ($99)',
    phone: '(617) 555-0177',
    trustBar: {
      heading: 'Patient-First Dental Excellence',
      body: 'Clinical Standards',
      items: [
        '4.9★ Across 500+ Reviews',
        'Same-Day Emergency Relief',
        'Gentle Sedation Available',
        'All Major PPO Plans Accepted',
      ],
    },
    services: {
      heading: 'Complete Dental Care for All Ages',
      body: 'Advanced dental technology combined with compassionate, judgment-free clinical care.',
      items: [
        'Comprehensive Preventive Cleanings, Digital X-Rays & Oral Cancer Screenings',
        'Invisalign Clear Aligners & Cosmetic Porcelain Veneer Transformations',
        'Same-Day CEREC Digital Crowns & Guided Dental Implant Restorations',
        'Gentle Emergency Toothache Relief, Root Canals & Wisdom Teeth Extractions',
      ],
    },
    steps: {
      heading: 'Your Comfort-First Dental Visit',
      body: 'We designed every step to make going to the dentist relaxing and transparent.',
      items: [
        '01. Easy Online Booking — Select your preferred morning, evening, or weekend slot.',
        '02. Digital Paperwork — Complete forms on your phone before arrival.',
        '03. Gentle Care & 3D Scan — Cozy treatment rooms with ceiling TVs and noise-canceling headphones.',
        '04. Clear Treatment Plan — Zero surprise bills with complete insurance pre-authorization.',
      ],
    },
    proof: {
      heading: 'Recognized Clinical Precision',
      body: 'Board-certified dentists dedicated to continuing education and biocompatible dental standards.',
      items: [
        'American Dental Association (ADA) & AACD Accredited Members',
        'Itero 5D Digital Impressions (No messy gag-inducing putty)',
        'Comprehensive In-House Membership Plan for Uninsured Patients',
      ],
    },
    reviews: {
      heading: 'Patient Experiences',
      body: 'Over 500 patients have shared why they actually look forward to their visits.',
      items: [
        '★★★★★ "I had severe dental anxiety after bad experiences elsewhere. The staff here was incredibly kind, gentle, and patient. Absolutely painless." — Amanda T., Downtown',
        '★★★★★ "My Invisalign treatment transformed my smile in just 8 months. Transparent pricing and flexible monthly payments." — Robert L., South Shore',
      ],
    },
    faq: {
      heading: 'Dental Care FAQs',
      body: 'Common questions from new and returning patients.',
      items: [
        'Q: What is included in the $99 New Patient Special? — A: Comprehensive dental examination, full digital 3D X-rays, periodontal evaluation, and treatment consultation.',
        'Q: What if I do not have dental insurance? — A: We offer an affordable in-house Dental Savings Club that includes all cleanings and exams plus 20% off all procedures.',
      ],
    },
    cta: {
      heading: 'Schedule Your Gentle Dental Visit Today',
      body: 'New patient appointments and same-day emergency slots available this week.',
      items: ['Insurance accepted', 'Warm spa-like setting', 'Financing available'],
    },
  },

  Electrical: {
    theme: 'electric_cobalt',
    headline: (biz, city, offer) =>
      offer || `${city}'s Licensed Master Electricians — Safe, Upfront & Reliable`,
    subheadline: (city) =>
      `From 200A panel upgrades and EV charger installations to whole-home rewiring, our licensed electricians guarantee code compliance across ${city}.`,
    ctaLabel: 'Schedule Electrical Assessment',
    phone: '(415) 555-0163',
    trustBar: {
      heading: 'Licensed Electrical Reliability',
      body: 'Safety Standards',
      items: [
        'Master Electricians On-Staff',
        '100% Code-Compliant Guarantee',
        'Tesla & EV Level 2 Certified',
        'Zero Hidden Dispatch Fees',
      ],
    },
    services: {
      heading: 'Residential & Commercial Electrical Services',
      body: 'Modern electrical infrastructure engineered for safety, smart homes, and high-power demands.',
      items: [
        '200A & 400A Main Service Panel Upgrades & Smart Breaker Replacements',
        'Level 2 EV Charger Installations (Tesla, ChargePoint & Universal)',
        'Whole-Home Backup Generators with Automatic Transfer Switches',
        'Recessed LED Lighting Design, Ceiling Fans & Dedicated High-Voltage Circuits',
      ],
    },
    steps: {
      heading: 'Safe, Reliable Power in 4 Steps',
      body: 'We treat your home electrical system with utmost care and technical precision.',
      items: [
        '01. Quick Request — Book an estimate online with convenient arrival windows.',
        '02. Electrical Load Audit — We calculate capacity and test circuit stability.',
        '03. Clear Written Proposal — Fixed price quote with permit fees fully included.',
        '04. Certified Installation — Performed by licensed wiremen and signed off by inspectors.',
      ],
    },
    proof: {
      heading: 'Zero Compromise on Electrical Safety',
      body: 'Every project meets the latest National Electrical Code (NEC) standards with full municipal permitting.',
      items: [
        'Licensed Electrical Contractor #EC-14920',
        'Tesla Certified Wall Connector Installer',
        '$2M Liability Insurance + Full Workmanship Bond',
      ],
    },
    reviews: {
      heading: 'Customer Feedback',
      body: 'See how our certified electricians powered local homes and businesses.',
      items: [
        '★★★★★ "Upgraded our outdated 100A panel to 200A and installed a Level 2 EV charger. The conduit work was clean and passed city inspection on first pass." — Nathan P., Pine Valley',
        '★★★★★ "Responsive and professional. Traced a burning smell in our breaker box and resolved a dangerous loose neutral wire within an hour." — Karen G., Eastgate',
      ],
    },
    faq: {
      heading: 'Electrical FAQs',
      body: 'Answers regarding panels, permitting, and EV charging.',
      items: [
        'Q: Do you pull permits for panel upgrades? — A: Yes, we handle all city permitting, utility coordination, and scheduling of the municipal electrical inspector.',
        'Q: How long does an EV charger installation take? — A: Most residential EV installations take 2 to 4 hours depending on the distance between your breaker panel and garage.',
      ],
    },
    cta: {
      heading: 'Power Your Home with Certified Safety & Confidence',
      body: 'Request a free consultation for your panel upgrade, generator, or EV charger.',
      items: ['Permits handled', 'Licensed master technicians', 'Upfront pricing'],
    },
  },

  Landscaping: {
    theme: 'architectural_bronze',
    headline: (biz, city, offer) =>
      offer || `Transform Your Outdoor Living with ${city}'s Premier Landscape Crafters`,
    subheadline: (city) =>
      `Custom stone patios, outdoor kitchens, native drought-tolerant planting, and automated lighting engineered for luxury living in ${city}.`,
    ctaLabel: 'Request Landscape Design Consultation',
    phone: '(480) 555-0155',
    trustBar: {
      heading: 'Design-Build Excellence',
      body: 'Outdoor Living Standards',
      items: [
        '350+ Custom Yards Crafted',
        '3D Virtual Design Renders',
        'Licensed Landscape Contractors',
        '5-Year Hardscape Warranty',
      ],
    },
    services: {
      heading: 'Artisanal Hardscaping & Landscape Architecture',
      body: 'Seamlessly extending your home interior into functional, resort-style outdoor living spaces.',
      items: [
        'Custom Paver Patios, Walkways & Retaining Walls (Belgard & Unilock Certified)',
        'Outdoor Kitchens, Fire Features, Pergolas & Architectural Shade Pavilions',
        'Drought-Tolerant Native Plantings, Sod Installation & Automated Drip Irrigation',
        'Low-Voltage Architectural Accent Lighting & Water Feature Installations',
      ],
    },
    steps: {
      heading: 'From Vision to Reality',
      body: 'Our structured design-build process ensures your outdoor space exceeds expectations.',
      items: [
        '01. On-Site Discovery — Walk your property, review lifestyle goals, and discuss budget.',
        '02. 3D Architectural Preview — See photorealistic daytime and evening renders of your yard.',
        '03. Material Selection — Hand-pick natural stone, pavers, lighting, and plant specimens.',
        '04. Master Craft Construction — Managed by a dedicated project superintendent.',
      ],
    },
    proof: {
      heading: 'Award-Winning Landscape Artisans',
      body: 'Combining horticultural expertise with structural hardscape engineering.',
      items: [
        'Interlocking Concrete Pavement Institute (ICPI) Certified Installers',
        'Licensed Irrigation Specialists (WaterSense Partner)',
        'Comprehensive 5-Year Structural Hardscape Guarantee',
      ],
    },
    reviews: {
      heading: 'Homeowner Transformations',
      body: 'See how our projects created the ultimate gathering spaces for local families.',
      items: [
        '★★★★★ "Turned our dusty sloped backyard into a stunning three-tier patio with a fire pit and turf. Our home feels like a private resort." — Greg & Stephanie M., Mountain View',
        '★★★★★ "The 3D design helped us visualize everything before breaking ground. Completed on schedule and under budget." — Laura V., Desert Ridge',
      ],
    },
    faq: {
      heading: 'Landscape Design FAQs',
      body: 'Key details on timelines, 3D renderings, and HOA approvals.',
      items: [
        'Q: Do you assist with HOA architectural approval? — A: Yes, we provide full CAD site plans, 3D renderings, and plant palette documentation required for rapid HOA approval.',
        'Q: What is the typical timeline for an outdoor living project? — A: Design and permitting take 2 to 3 weeks; construction typically ranges from 1 to 3 weeks depending on scope.',
      ],
    },
    cta: {
      heading: 'Begin Your Custom Landscape Transformation',
      body: 'Schedule an on-site design consultation and receive custom 3D architectural project concepts.',
      items: ['HOA documentation included', 'Licensed & insured', 'Flexible financing'],
    },
  },

  Solar: {
    theme: 'electric_cobalt',
    headline: (biz, city, offer) =>
      offer || `Slash Your Electric Bill with High-Efficiency Solar in ${city}`,
    subheadline: (city) =>
      `Take control of escalating utility rates with tier-1 monocrystalline panels, battery backup, and $0 down local financing in ${city}.`,
    ctaLabel: 'Get Custom Solar Savings Audit',
    phone: '(602) 555-0149',
    trustBar: {
      heading: 'Local Solar Performance',
      body: 'Clean Energy Standards',
      items: [
        '3,200+ Systems Installed',
        '$0 Down Financing Options',
        '25-Year Production Guarantee',
        'Tesla Powerwall Certified',
      ],
    },
    services: {
      heading: 'Turnkey Solar & Battery Storage Engineering',
      body: 'End-to-end solar design, utility interconnection, and smart battery storage that delivers energy independence.',
      items: [
        'Tier-1 All-Black Monocrystalline Solar Panel Installations (Enphase & SolarEdge)',
        'Whole-Home Battery Backup Storage (Tesla Powerwall & Enphase IQ Battery)',
        'Roof Assessment & Complimentary Pre-Solar Roof Prep Work',
        '24/7 Real-Time Cloud Performance Monitoring via Mobile App',
      ],
    },
    steps: {
      heading: 'Go Solar in 4 Painless Steps',
      body: 'We manage permitting, utility interconnection, and installation so you can start saving immediately.',
      items: [
        '01. Satellite Energy Audit — We analyze your roof angle, shading, and electric usage.',
        '02. Custom Savings Blueprint — See your exact 25-year return on investment and monthly payments.',
        '03. Permitting & Utility Approvals — We handle city permits and utility net metering applications.',
        '04. 1-Day Installation & Activation — Clean, code-compliant install and system turn-on.',
      ],
    },
    proof: {
      heading: 'Engineered for 25+ Years of Maximum Output',
      body: 'Every kilowatt hour produced is guaranteed in writing with full equipment and roof penetration warranties.',
      items: [
        'NABCEP Certified Solar Engineers',
        '25-Year Equipment, Workmanship & Power Production Guarantee',
        '30% Federal Investment Tax Credit (ITC) Documentation Provided',
      ],
    },
    reviews: {
      heading: 'Verified Energy Independence',
      body: 'Read how local homeowners eliminated electric bills and protected their families from blackouts.',
      items: [
        '★★★★★ "Our electric bill was $420 a month in summer. Now our solar payment is $145 flat. Best financial decision we made." — Eric T., Sun Valley',
        '★★★★★ "During the recent storm blackout, our Tesla Powerwall automatically kicked on and kept our fridge, lights, and WiFi running seamlessly." — Rachel K., Vista',
      ],
    },
    faq: {
      heading: 'Solar Energy FAQs',
      body: 'Clear financial and technical details on rooftop solar.',
      items: [
        'Q: Do I need cash upfront to go solar? — A: No, our $0 down solar financing allows most homeowners to swap their high utility bill for a lower fixed solar payment without upfront cost.',
        'Q: What happens if my roof leaks? — A: All roof penetrations are sealed with commercial-grade flashing and backed by our written 25-year watertight roof warranty.',
      ],
    },
    cta: {
      heading: 'See Exactly How Much You Can Save Every Month',
      body: 'Enter your address and average electric bill to receive an instant satellite savings report.',
      items: ['$0 down options', '25-year warranty', 'Free custom savings model'],
    },
  },

  Painting: {
    theme: 'architectural_bronze',
    headline: (biz, city, offer) =>
      offer || `${city}'s Premier Interior & Exterior Residential Painters`,
    subheadline: (city) =>
      `Flawless surface prep, premium Sherwin-Williams coatings, and clean-cut lines delivered by background-checked painting professionals across ${city}.`,
    ctaLabel: 'Book Free Color Consultation',
    phone: '(206) 555-0131',
    trustBar: {
      heading: 'Flawless Paint Finish',
      body: 'Quality Standards',
      items: [
        '1,200+ Homes Painted',
        'Sherwin-Williams Emerald Certified',
        'Clean Jobsite Every Evening',
        '5-Year No-Peel Guarantee',
      ],
    },
    services: {
      heading: 'Interior, Exterior & Cabinet Finishing Excellence',
      body: 'True paint longevity is 80% surface preparation. We power wash, scrape, caulk, sand, and prime every square inch.',
      items: [
        'Complete Exterior Painting (Siding, Stucco, Trim, Fascia & Decks)',
        'Interior Wall, Ceiling, Baseboard, Crown Molding & Door Painting',
        'Factory-Grade Cabinet Spray Painting & Refinishing with Durable Enamel',
        'Staining, Sealing & Pressure Washing for Decks and Fences',
      ],
    },
    steps: {
      heading: 'Our 4-Stage Precision Process',
      body: 'No drips, no missed spots, and no paint fumes lingering in your home.',
      items: [
        '01. Detailed Walkthrough — Measure square footage, inspect surfaces, and select colors.',
        '02. Meticulous Masking — Floors, furniture, hardware, and landscape covered in plastic & drop cloths.',
        '03. Multi-Coat Application — Two coats of premium paint applied with sprayers and hand brushes.',
        '04. Final Inspection & Sign-Off — Walk through every room together before any final payment.',
      ],
    },
    proof: {
      heading: 'Craftsmanship Backed by Written Guarantees',
      body: 'We never cut corners with cheap watered-down paint. Only top-tier low-VOC coatings.',
      items: [
        'Fully Bonded, Insured & EPA Lead-Safe Certified',
        '5-Year Written No-Peel, No-Blister Warranty',
        'Free Professional In-Home Color Consultation with Digital Preview',
      ],
    },
    reviews: {
      heading: 'Homeowner Reviews',
      body: 'See how our painting crews revitalized neighborhoods with crisp lines and vibrant curb appeal.',
      items: [
        '★★★★★ "Our 20-year-old oak cabinets look like brand new custom shaker cabinets from a magazine. Clean crew, zero dust, and impeccable finish." — Michelle F., West Hills',
        '★★★★★ "Painted our entire exterior in two days. Handled extensive wood rot repair first. Neighbors keep stopping to ask who did the work." — Brian D., Greenlake',
      ],
    },
    faq: {
      heading: 'Painting FAQs',
      body: 'Details on prep work, paint brands, and scheduling.',
      items: [
        'Q: What paint brands do you use? — A: We exclusively use premium Sherwin-Williams (Emerald & Duration) and Benjamin Moore (Aura & Regal Select) low-VOC paints.',
        'Q: Do you move furniture and cover floors? — A: Yes, our crew carefully moves all heavy furniture into the center of the room and masks all flooring with durable builder paper.',
      ],
    },
    cta: {
      heading: 'Revitalize Your Home with Professional Color & Craftsmanship',
      body: 'Schedule your free on-site estimate and complimentary color consultation today.',
      items: ['Written 5-year warranty', 'Premium coatings only', 'Clean jobsite promise'],
    },
  },

  Remodeling: {
    theme: 'architectural_bronze',
    headline: (biz, city, offer) =>
      offer || `Luxury Kitchen, Bath & Whole-Home Remodeling in ${city}`,
    subheadline: (city) =>
      `Bespoke custom cabinetry, quartz countertops, designer tile, and seamless turnkey project management for discerning ${city} homeowners.`,
    ctaLabel: 'Schedule Design Consultation',
    phone: '(214) 555-0168',
    trustBar: {
      heading: 'Luxury Design-Build',
      body: 'Remodeling Standards',
      items: [
        '25+ Years Experience',
        'Fixed-Price Contracts',
        '3D Architectural CAD Renders',
        'Full 5-Year Craft Warranty',
      ],
    },
    services: {
      heading: 'Turnkey Luxury Renovation Capabilities',
      body: 'From open-concept wall removals to spa-like master baths, we bring high-end architectural concepts to life.',
      items: [
        'Custom Chef Kitchens with Waterfall Islands, Butler Pantries & Designer Lighting',
        'Master Spa Bathrooms with Curbless Showers, Freestanding Soaking Tubs & Heated Floors',
        'Complete Open-Concept Structural Wall Removal & Steel Beam Reinforcements',
        'Basement Finishing, Custom Home Theaters & Multi-Generational In-Law Suites',
      ],
    },
    steps: {
      heading: 'Frictionless Turnkey Renovation',
      body: 'A dedicated project manager and fixed-price contract ensures peace of mind from day one.',
      items: [
        '01. Design Discovery — Discuss lifestyle goals, material preferences, and budget targets.',
        '02. 3D Virtual Renders — Review exact spatial layouts, cabinet configurations, and finishes.',
        '03. Guaranteed Fixed Contract — Detailed material schedule with zero open-ended allowances.',
        '04. White-Glove Construction — Dust containment, daily progress updates, and pristine finish.',
      ],
    },
    proof: {
      heading: 'Licensed General Contractor',
      body: 'Master artisans, master plumbers, and licensed master electricians coordinated under one roof.',
      items: [
        'National Association of the Remodeling Industry (NARI) Member',
        'NKBA Certified Kitchen & Bath Designers on Staff',
        '$2,000,000 General Liability + Complete Workmanship Bonding',
      ],
    },
    reviews: {
      heading: 'Client Transformations',
      body: 'Hear from homeowners who elevated their living experience with our design team.',
      items: [
        '★★★★★ "Our kitchen renovation was completed exactly on the promised 6-week timeline with zero budget overruns. The craftsmanship on the cabinets and tile is flawless." — Caroline & James H., Highland Park',
        '★★★★★ "Transformed our dark 1980s bathroom into a luxury five-star resort spa. The heated floors and walk-in glass shower are amazing." — Scott B., Lakewood',
      ],
    },
    faq: {
      heading: 'Remodeling FAQs',
      body: 'Answers to your budget, permit, and project management questions.',
      items: [
        'Q: Do you offer fixed-price contracts? — A: Yes, our comprehensive pre-construction design phase allows us to guarantee fixed pricing with no unexpected surprise bills.',
        'Q: How do you handle dust containment during construction? — A: We seal work zones with negative-air ZipWall barriers, floor armor, and commercial HEPA air scrubbers to keep living spaces spotless.',
      ],
    },
    cta: {
      heading: 'Turn Your Dream Home Vision into Everyday Reality',
      body: 'Book an in-home design consultation and receive tailored architectural concepts.',
      items: ['Fixed-price guarantee', 'Full project management', '3D design included'],
    },
  },

  'Pest Control': {
    theme: 'industrial_navy',
    headline: (biz, city, offer) =>
      offer || `${city}'s Guaranteed Pest & Termite Defense Specialists`,
    subheadline: (city) =>
      `Eco-friendly, pet-safe pest elimination for termites, rodents, mosquitoes, and insects across ${city}. If pests return between visits, so do we — at zero cost.`,
    ctaLabel: 'Claim $49 Initial Treatment',
    phone: '(404) 555-0128',
    trustBar: {
      heading: 'Proven Pest Defense',
      body: 'Protection Standards',
      items: [
        '10,000+ Homes Protected',
        'Eco-Friendly & Pet Safe',
        'Same-Day Emergency Dispatch',
        '100% Retreatment Guarantee',
      ],
    },
    services: {
      heading: 'Targeted Pest Elimination & Perimeter Barrier Defense',
      body: 'Eliminating active infestations and establishing long-term microscopic perimeter shields around your home.',
      items: [
        'Termite Colony Elimination & Preventative Liquid Soil / Bait Station Barriers',
        'Rodent Exclusion, Ultrasonic Detection, Attic Decontamination & Entry Sealing',
        'Mosquito Reduction & Yard Perimeter Fogging for Outdoor Entertaining',
        'Quarterly Whole-Home Defense for Ants, Spiders, Roaches, Fleas & Scorpions',
      ],
    },
    steps: {
      heading: '4-Stage Zero-Pest Guarantee',
      body: 'We eliminate pests at the source, inside walls, attics, crawlspaces, and perimeter perimeters.',
      items: [
        '01. Complete 58-Point Inspection — Identify pest species, nests, and hidden entry crevices.',
        '02. Interior Targeted Knockdown — Child & pet-safe microscopic treatment behind walls and baseboards.',
        '03. Exterior Perimeter Barrier — 6-foot protective band around your foundation, eaves, and windows.',
        '04. Ongoing Defense & Free Retreatments — If pests ever reappear, we return and retreat for free.',
      ],
    },
    proof: {
      heading: 'State-Certified Pest Technicians',
      body: 'University-tested botanically derived formulas safe for children, dogs, and cats.',
      items: [
        'National Pest Management Association (NPMA) QualityPro Certified',
        'State Department of Agriculture Licensed Applicators',
        '100% Money-Back & Free Retreatment Guarantee in Writing',
      ],
    },
    reviews: {
      heading: 'Customer Peace of Mind',
      body: 'See how our prompt technicians defended local homes and prevented structural termite damage.',
      items: [
        '★★★★★ "Had severe rodent scratching in our attic. They performed full exclusion sealing, trapped the intruders, and sanitized the space. Completely quiet ever since." — Thomas C., Buckhead',
        '★★★★★ "We have three dogs and a toddler so safety was our #1 concern. Their pet-safe perimeter stopped our ant and spider problem overnight." — Jessica M., Midtown',
      ],
    },
    faq: {
      heading: 'Pest Control FAQs',
      body: 'Common questions on family safety, guarantees, and frequency.',
      items: [
        'Q: Are your treatments safe for my pets and children? — A: Yes, our organic-derived and micro-encapsulated treatments are odorless and strictly targeted to pest biology.',
        'Q: What happens if I see pests after a service? — A: It is normal to see a brief spike in activity for 48 hours as pests flush out. If pests persist, we return and retreat your home completely free of charge.',
      ],
    },
    cta: {
      heading: 'Enjoy a Completely Pest-Free Home Starting Today',
      body: 'Claim your $49 introductory treatment special or call for same-day emergency dispatch.',
      items: ['Pet and child safe', 'Same-day service available', 'Free retreatments guaranteed'],
    },
  },

  'Auto Repair': {
    theme: 'industrial_navy',
    headline: (biz, city, offer) =>
      offer || `ASE-Certified Master Auto Repair & Diagnostics in ${city}`,
    subheadline: (city) =>
      `Honest, transparent mechanical repair with digital vehicle inspections, loaner cars, and a 3-Year / 36,000-Mile nationwide warranty in ${city}.`,
    ctaLabel: 'Book Diagnostic & Free Inspection',
    phone: '(619) 555-0144',
    trustBar: {
      heading: 'Automotive Precision',
      body: 'Mechanical Standards',
      items: [
        'ASE Master Technicians',
        '3-Yr / 36k-Mile Warranty',
        'Digital Photo Inspections',
        'Free Loaner Vehicles',
      ],
    },
    services: {
      heading: 'Complete Domestic, European & Asian Vehicle Care',
      body: 'State-of-the-art computer diagnostic scanners and master technicians capable of servicing all vehicle systems.',
      items: [
        'Check Engine Light Computerized Diagnostics & Electrical Troubleshooting',
        'Brake System Service, Ceramic Pads, Rotors & ABS Hydraulic Calibration',
        'Factory Scheduled 30k/60k/90k Maintenance, Fluid Flushes & Tune-Ups',
        'Transmission, Suspension, Steering, Struts, Timing Belts & Cooling Systems',
      ],
    },
    steps: {
      heading: 'Transparent Auto Repair in 4 Steps',
      body: 'No pushy service writers or surprise bills — you inspect photos on your phone before approving work.',
      items: [
        '01. Convenient Drop-Off — Book online with free loaner car or courtesy shuttle service.',
        '02. Digital Health Report — We send photos and video of worn components straight to your phone.',
        '03. Upfront Line-Item Quote — You choose what repairs to approve with zero pressure.',
        '04. Guaranteed Execution — Fixed by master mechanics and backed by a 3-year warranty.',
      ],
    },
    proof: {
      heading: 'Honest Mechanical Integrity',
      body: 'We show you the exact broken parts and explain why repairs are needed in plain English.',
      items: [
        'Automotive Service Excellence (ASE) Blue Seal of Excellence Shop',
        'AAA Approved Auto Repair Facility',
        'Nationwide 36-Month / 36,000-Mile Parts and Labor Warranty',
      ],
    },
    reviews: {
      heading: 'Driver Testimonials',
      body: 'Rated 4.9 stars by local drivers who finally found a mechanic they can trust.',
      items: [
        '★★★★★ "The digital inspection with photos of my worn brake pads was refreshing. No guesswork, no fear tactics. Fair prices and finished on time." — Daniel S., Mission Valley',
        '★★★★★ "Diagnosed an elusive check engine code that two dealerships could not figure out. Car runs like brand new." — Rachel H., Pacific Beach',
      ],
    },
    faq: {
      heading: 'Auto Repair FAQs',
      body: 'Details on warranties, estimates, and complimentary loaners.',
      items: [
        'Q: Do you offer a warranty on repairs? — A: Yes, all qualifying mechanical repairs are covered by our nationwide 3-year / 36,000-mile parts and labor warranty.',
        'Q: Do I get to see what needs to be fixed before agreeing? — A: Absolutely. Our digital vehicle inspection includes clear photos and technician notes sent directly to your phone via text.',
      ],
    },
    cta: {
      heading: 'Keep Your Vehicle Safe & Dependable on the Road',
      body: 'Schedule your comprehensive digital inspection or drop off your vehicle today.',
      items: ['Free loaner vehicles', 'Digital photo inspections', '3-year nationwide warranty'],
    },
  },

  Cleaning: {
    theme: 'clinical_emerald',
    headline: (biz, city, offer) =>
      offer || `Spotless Home & Deep Cleaning Services in ${city}`,
    subheadline: (city) =>
      `Vetted, background-checked cleaning professionals delivering eco-friendly residential deep cleans, recurring maid service, and move-in/move-out resets in ${city}.`,
    ctaLabel: 'Get Instant 60-Sec Quote',
    phone: '(202) 555-0199',
    trustBar: {
      heading: 'Trusted Home Sparkle',
      body: 'Cleaning Standards',
      items: [
        '5,000+ Cleans Completed',
        '100% Background-Checked',
        'Eco-Friendly Products',
        '24-Hour Re-Clean Guarantee',
      ],
    },
    services: {
      heading: 'Custom Residential & Commercial Cleaning Programs',
      body: 'Detailed 50-point checklists ensuring every baseboard, appliance, and countertop is immaculate.',
      items: [
        'Recurring Maid Service (Weekly, Bi-Weekly or Monthly Maintenance)',
        'Top-to-Bottom Intensive Deep Cleaning (Inside Ovens, Fridges & Baseboards)',
        'Move-In / Move-Out Guaranteed Deposit-Back Rental Turnover Cleans',
        'Post-Construction Renovation Dust Removal & Commercial Office Maintenance',
      ],
    },
    steps: {
      heading: 'Effortless Clean in 4 Steps',
      body: 'Enjoy coming home to a freshly sanitized, spotless home without lifting a finger.',
      items: [
        '01. 60-Second Booking — Choose your bedroom/bathroom count and preferred cleaning date.',
        '02. Professional Team Arrival — Equipped with hospital-grade HEPA vacuums and microfiber cloths.',
        '03. 50-Point Checklist Execution — Thorough cleaning of kitchens, baths, floors, and surfaces.',
        '04. Pristine Walkthrough — If anything is not 100% spotless, we return and reclean it for free.',
      ],
    },
    proof: {
      heading: 'Vetted, Bonded & Insured Cleaners',
      body: 'We treat your home and family with the highest standards of trust and respect.',
      items: [
        'Comprehensive Criminal Background Checks & Drug Screenings',
        'Fully Bonded and Insured against accidental breakage or loss',
        'Green Seal Certified Eco-Friendly, Pet-Safe Cleaning Solutions',
      ],
    },
    reviews: {
      heading: 'Client Testimonials',
      body: 'Read how our recurring service gave busy families their weekends back.',
      items: [
        '★★★★★ "Having them come bi-weekly has been life-changing with two toddlers. They get under every couch and the kitchen appliances gleam." — Jennifer K., Capitol Hill',
        '★★★★★ "Booked a move-out clean and received our full security deposit back without a single deduction. Prompt, polite, and thorough." — Brian L., Georgetown',
      ],
    },
    faq: {
      heading: 'Cleaning Service FAQs',
      body: 'Details on supplies, pets, and our satisfaction guarantee.',
      items: [
        'Q: Do I need to provide cleaning supplies or equipment? — A: No, our cleaners arrive with all commercial-grade supplies, eco-friendly solutions, and HEPA vacuums.',
        'Q: What if I am not satisfied with a clean? — A: We offer a 24-hour guarantee. Let us know within 24 hours and we will dispatch a team to reclean the area completely free of charge.',
      ],
    },
    cta: {
      heading: 'Reclaim Your Weekends with a Spotless Home',
      body: 'Book your deep clean in 60 seconds or call our friendly customer desk.',
      items: ['Supplies provided', 'Background-checked staff', 'Free reclean guarantee'],
    },
  },
};

export function generateLandingPageForNiche(input: GeneratorInput): GeneratedLandingPage {
  const industry = input.industry;
  const config = INDUSTRY_DEFAULTS[industry] || INDUSTRY_DEFAULTS.Roofing;
  const city = input.city?.trim() || 'Austin, TX';
  const biz = input.businessName?.trim() || `${city} ${industry} Co.`;
  const theme = input.theme || config.theme;
  const phone = input.phone?.trim() || config.phone;

  const rawSlug = `${biz}-${industry}-${city}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);

  const headline = config.headline(biz, city, input.offer);
  const subheadline = config.subheadline(city);

  const sections: GeneratedSection[] = [
    {
      type: 'trust_bar',
      heading: config.trustBar.heading,
      body: config.trustBar.body,
      items: config.trustBar.items,
    },
    {
      type: 'services',
      heading: config.services.heading,
      body: config.services.body,
      items: config.services.items,
    },
    {
      type: 'steps',
      heading: config.steps.heading,
      body: config.steps.body,
      items: config.steps.items,
    },
    {
      type: 'proof',
      heading: config.proof.heading,
      body: config.proof.body,
      items: config.proof.items,
    },
    {
      type: 'reviews',
      heading: config.reviews.heading,
      body: config.reviews.body,
      items: config.reviews.items,
    },
    {
      type: 'faq',
      heading: config.faq.heading,
      body: config.faq.body,
      items: config.faq.items,
    },
    {
      type: 'cta',
      heading: config.cta.heading,
      body: config.cta.body,
      items: config.cta.items,
    },
  ];

  return {
    title: `${biz} — ${industry} Specialists`,
    slug: rawSlug,
    industry,
    theme,
    headline,
    subheadline,
    ctaLabel: config.ctaLabel,
    phone,
    sections,
  };
}
