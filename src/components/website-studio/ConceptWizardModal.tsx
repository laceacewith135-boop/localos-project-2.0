import { ArrowLeft, ArrowRight, Check, Layers, RefreshCw, Sparkles, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { apiRequest } from '../../lib/api';
import type {
  DesignConceptId,
  DesignConceptProposal,
  WebsiteIndustry,
  WebsitePageRecord,
  WebsiteRecord,
} from '../../types/website-studio';

const ALL_INDUSTRIES: WebsiteIndustry[] = [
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

export interface StudioBusinessOption {
  id: number;
  name: string;
  industry: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  address: string;
}

interface ConceptWizardModalProps {
  open: boolean;
  businesses: StudioBusinessOption[];
  defaultOrgName: string;
  defaultCity: string;
  defaultPhone: string;
  onClose: () => void;
  onWebsiteCreated: (website: WebsiteRecord & { pages: WebsitePageRecord[] }) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ConceptWizardModal({
  open,
  businesses,
  defaultOrgName,
  defaultCity,
  defaultPhone,
  onClose,
  onWebsiteCreated,
  onNotify,
}: ConceptWizardModalProps) {
  const [step, setStep] = useState<'brief' | 'concepts'>('brief');
  const [prompt, setPrompt] = useState(
    'Create a premium website for a roofing contractor in Austin, Texas specializing in architectural roof replacement, repairs, and storm damage restoration.',
  );
  const [selectedBusinessId, setSelectedBusinessId] = useState<string>('');
  const [industry, setIndustry] = useState<WebsiteIndustry | ''>('');
  const [businessName, setBusinessName] = useState(defaultOrgName || '');
  const [city, setCity] = useState(defaultCity || 'Austin, TX');
  const [phone, setPhone] = useState(defaultPhone || '');

  const [loadingConcepts, setLoadingConcepts] = useState(false);
  const [buildingWebsite, setBuildingWebsite] = useState(false);

  const [analysis, setAnalysis] = useState<{
    businessName: string;
    industry: WebsiteIndustry;
    city: string;
    targetCustomers: string;
    websitePurpose: string;
  } | null>(null);
  const [concepts, setConcepts] = useState<DesignConceptProposal[]>([]);
  const [selectedConcept, setSelectedConcept] = useState<DesignConceptId>('luxury_editorial');

  if (!open) return null;

  function handleBusinessSelect(val: string) {
    setSelectedBusinessId(val);
    const biz = businesses.find((b) => String(b.id) === val);
    if (!biz) return;
    setBusinessName(biz.name);
    if (biz.city) {
      setCity(`${biz.city}${biz.state ? `, ${biz.state}` : ''}`);
    }
    if (biz.phone) setPhone(biz.phone);
    const matchedInd = ALL_INDUSTRIES.find(
      (i) => i.toLowerCase() === biz.industry.toLowerCase(),
    );
    if (matchedInd) setIndustry(matchedInd);
  }

  async function handleProposeConcepts(e: FormEvent) {
    e.preventDefault();
    setLoadingConcepts(true);
    try {
      const res = await apiRequest<{
        analysis: {
          businessName: string;
          industry: WebsiteIndustry;
          city: string;
          targetCustomers: string;
          websitePurpose: string;
        };
        concepts: DesignConceptProposal[];
      }>('/api/sites/websites/propose-concepts', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          businessId: selectedBusinessId ? Number(selectedBusinessId) : null,
          ...(industry ? { industry } : {}),
          ...(businessName.trim() ? { businessName: businessName.trim() } : {}),
          ...(city.trim() ? { city: city.trim() } : {}),
        }),
      });
      setAnalysis(res.analysis);
      setConcepts(res.concepts);
      setSelectedConcept(res.concepts[0]?.conceptId || 'luxury_editorial');
      setStep('concepts');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate design concepts.', 'error');
    } finally {
      setLoadingConcepts(false);
    }
  }

  async function handleGenerateWebsite() {
    if (!analysis) return;
    setBuildingWebsite(true);
    try {
      const chosen = concepts.find((c) => c.conceptId === selectedConcept);
      const res = await apiRequest<{ website: WebsiteRecord & { pages: WebsitePageRecord[] } }>(
        '/api/sites/websites/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            prompt,
            businessId: selectedBusinessId ? Number(selectedBusinessId) : null,
            businessName: analysis.businessName,
            city: analysis.city,
            industry: analysis.industry,
            designConcept: selectedConcept,
            phone: phone.trim() || undefined,
            offer: chosen?.heroPreview.headline,
            status: 'DRAFT',
            enhanceWithGemini: true,
          }),
        },
      );
      onNotify(`Built multi-page "${res.website.name}" (${res.website.pages.length} pages)!`);
      onWebsiteCreated(res.website);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not build website.', 'error');
    } finally {
      setBuildingWebsite(false);
    }
  }

  const QUICK_PROMPTS = [
    'Create a premium website for a roofing contractor in Austin, Texas specializing in roof replacement, repairs, and storm damage restoration.',
    'Design a calm, trustworthy website for an aesthetic and family dental studio in Scottsdale, AZ with online patient booking.',
    'Build an editorial portfolio website for a design-build kitchen and bath renovation firm in Denver, CO.',
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-widest text-blue-600 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Website Studio · {step === 'brief' ? 'Step 1 of 2: Brief' : 'Step 2 of 2: Choose Design Direction'}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
              {step === 'brief'
                ? 'Describe the Business & Website Goals'
                : 'Select One of Three Architectural Concepts'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {step === 'brief' ? (
            <form onSubmit={handleProposeConcepts} className="space-y-5">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-800">
                  Natural-Language Website Brief
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {QUICK_PROMPTS.map((qp) => (
                    <button
                      key={qp}
                      type="button"
                      onClick={() => setPrompt(qp)}
                      className="text-[11px] px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 text-left line-clamp-1 max-w-xs"
                    >
                      {qp}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  required
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe the business, city, core services, and tone you want..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    CRM Business (Optional)
                  </label>
                  <select
                    value={selectedBusinessId}
                    onChange={(e) => handleBusinessSelect(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">Create independently</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.industry})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry Override
                  </label>
                  <select
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value as WebsiteIndustry | '')}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">Auto-detect from brief</option>
                    {ALL_INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business Name
                  </label>
                  <input
                    type="text"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Auto-detected or custom"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    City & Phone
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Austin, TX"
                      className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(512) 555-0142"
                      className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
                <p className="text-xs text-slate-500">
                  Gemini will analyze the target audience and draft 3 genuinely distinct layout concepts before building pages.
                </p>
                <button
                  type="submit"
                  disabled={loadingConcepts}
                  className="inline-flex items-center gap-2 px-5 h-10 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                >
                  {loadingConcepts ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Designing 3 Concepts...</span>
                    </>
                  ) : (
                    <>
                      <span>Generate 3 Design Concepts</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-6">
              {analysis && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <div className="text-slate-500 font-medium">Business & Market</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {analysis.businessName} · {analysis.industry} ({analysis.city})
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-medium">Target Customers</div>
                    <div className="text-slate-700 mt-0.5 leading-snug">{analysis.targetCustomers}</div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-medium">Primary Website Goal</div>
                    <div className="text-slate-700 mt-0.5 leading-snug">{analysis.websitePurpose}</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {concepts.map((concept) => {
                  const isSelected = selectedConcept === concept.conceptId;
                  const tk = concept.designTokens;
                  return (
                    <div
                      key={concept.conceptId}
                      onClick={() => setSelectedConcept(concept.conceptId)}
                      className={`rounded-xl border-2 overflow-hidden flex flex-col justify-between cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-600 ring-2 ring-blue-600/20 shadow-md'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div>
                        {/* Mini Live Hero Preview */}
                        <div
                          className="p-4 border-b space-y-2.5"
                          style={{
                            backgroundColor:
                              concept.conceptId === 'bold_conversion'
                                ? tk.contrastBgColor
                                : tk.backgroundColor,
                            color:
                              concept.conceptId === 'bold_conversion'
                                ? tk.contrastTextColor
                                : tk.textColor,
                            borderColor: tk.borderColor,
                            fontFamily: tk.bodyFont,
                          }}
                        >
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="font-bold uppercase tracking-widest opacity-80">
                              {concept.label}
                            </span>
                            {isSelected && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 text-white font-semibold">
                                <Check className="w-3 h-3" /> Selected
                              </span>
                            )}
                          </div>
                          <img
                            src={concept.heroPreview.imageUrl}
                            alt={concept.heroPreview.imageAlt}
                            className="w-full h-28 object-cover rounded"
                          />
                          <div
                            className="text-sm font-semibold leading-snug"
                            style={{ fontFamily: tk.displayFont }}
                          >
                            {concept.heroPreview.headline}
                          </div>
                          <p className="text-[11px] opacity-75 line-clamp-2">
                            {concept.heroPreview.subheadline}
                          </p>
                          <div
                            className="inline-block px-3 py-1.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor:
                                concept.conceptId === 'bold_conversion'
                                  ? tk.accentColor
                                  : tk.primaryColor,
                              color: '#FFFFFF',
                              borderRadius: tk.radiusScale === 'sharp' ? '0px' : '6px',
                            }}
                          >
                            {concept.heroPreview.ctaLabel}
                          </div>
                        </div>

                        {/* Architecture Specs */}
                        <div className="p-4 space-y-2.5 text-xs bg-white">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-4 h-4 rounded border border-slate-200"
                              style={{ backgroundColor: tk.backgroundColor }}
                              title="Canvas"
                            />
                            <span
                              className="w-4 h-4 rounded border border-slate-200"
                              style={{ backgroundColor: tk.primaryColor }}
                              title="Primary"
                            />
                            <span
                              className="w-4 h-4 rounded border border-slate-200"
                              style={{ backgroundColor: tk.accentColor }}
                              title="Accent"
                            />
                            <span className="text-[11px] text-slate-500 ml-1 truncate">
                              {concept.typographySummary}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-700 leading-relaxed">
                            <strong className="text-slate-900">Layout:</strong> {concept.layoutStrategy}
                          </div>
                          <div className="text-[11px] text-slate-600 leading-relaxed">
                            <strong className="text-slate-900">Conversion:</strong> {concept.conversionApproach}
                          </div>
                          <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[11px] text-slate-500">
                            <Layers className="w-3.5 h-3.5" />
                            <span>5 Pages: {concept.recommendedPages.map((p) => p.title).join(' · ')}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => setStep('brief')}
                  className="inline-flex items-center gap-1.5 px-4 h-10 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Refine Brief</span>
                </button>
                <button
                  type="button"
                  disabled={buildingWebsite}
                  onClick={handleGenerateWebsite}
                  className="inline-flex items-center gap-2 px-5 h-10 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
                >
                  {buildingWebsite ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Building Multi-Page Website...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Build Full Multi-Page Website</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
