import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FilePlus2,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Monitor,
  Palette,
  Phone,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Undo2,
  Upload,
  Video,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../lib/api';
import { DESIGN_CONCEPT_PRESETS } from '../lib/design-engine';
import type { OrganizationSummary } from '../types/os';
import type {
  DesignConceptId,
  DesignTokens,
  PageSeoConfig,
  PageType,
  SectionLayoutVariant,
  StudioMediaAsset,
  StudioSection,
  StudioSectionType,
  WebsiteFooterConfig,
  WebsiteNavItem,
  WebsiteMediaRecord,
  WebsitePageRecord,
  WebsiteRecord,
} from '../types/website-studio';
import { EmptyState, PageHeader, SkeletonCards } from './ui/Primitives';
import { ConceptWizardModal, type StudioBusinessOption } from './website-studio/ConceptWizardModal';
import { type CuratedPhotoOption, ImageStudioModal } from './website-studio/ImageStudioModal';
import { MeetShowcaseModal } from './website-studio/MeetShowcaseModal';
import { SiteRenderer } from './website-studio/SiteRenderer';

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

export type LandingPageTheme =
  | 'electric_cobalt'
  | 'architectural_bronze'
  | 'clinical_emerald'
  | 'industrial_navy';

interface PageSection {
  type: 'services' | 'proof' | 'faq' | 'cta' | 'features' | 'steps' | 'reviews' | 'trust_bar';
  heading: string;
  body: string;
  items?: string[];
}

interface LandingPageRow {
  id: number;
  businessId: number | null;
  formId: number | null;
  formName: string | null;
  title: string;
  slug: string;
  industry: string;
  headline: string;
  subheadline: string;
  ctaLabel: string;
  phone: string;
  sections: PageSection[];
  status: 'DRAFT' | 'PUBLISHED';
  viewsCount: number;
  updatedAt: string;
}

interface FormOption {
  id: number;
  name: string;
  formType: string;
  submitLabel: string;
  thankYouMessage: string;
  fields: Array<{
    name: string;
    label: string;
    type: 'text' | 'email' | 'phone' | 'textarea' | 'select';
    required: boolean;
    options?: string[];
  }>;
  isActive: boolean;
}

interface StudioWebsiteWithPages extends WebsiteRecord {
  pages: WebsitePageRecord[];
}

interface EditorSnapshot {
  designTokens: DesignTokens;
  navigation: WebsiteNavItem[];
  footerConfig: WebsiteFooterConfig;
  pages: WebsitePageRecord[];
}

interface AiEditProposal {
  summary: string;
  proposedDesignTokens: DesignTokens;
  proposedSeo: PageSeoConfig;
  proposedSections: StudioSection[];
}

interface WebsitesViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const DISPLAY_FONT_OPTIONS = [
  { label: 'Playfair Display (Editorial Serif)', value: '"Playfair Display", Georgia, serif' },
  { label: 'Plus Jakarta Sans (Modern Swiss)', value: '"Plus Jakarta Sans", system-ui, sans-serif' },
  { label: 'Outfit (Bold Architectural)', value: '"Outfit", system-ui, sans-serif' },
  { label: 'DM Sans (Clean Geometric)', value: '"DM Sans", system-ui, sans-serif' },
];

const BODY_FONT_OPTIONS = [
  { label: 'Plus Jakarta Sans', value: '"Plus Jakarta Sans", system-ui, sans-serif' },
  { label: 'DM Sans', value: '"DM Sans", system-ui, sans-serif' },
  { label: 'Inter / System Sans', value: 'system-ui, -apple-system, sans-serif' },
];

const LAYOUT_OPTIONS: Array<{ value: SectionLayoutVariant; label: string }> = [
  { value: 'editorial_split', label: 'Editorial Split (50/50)' },
  { value: 'centered_minimal', label: 'Centered Minimal' },
  { value: 'bold_capture', label: 'Bold Conversion Split (Hero Form)' },
  { value: 'bento_asymmetric', label: 'Asymmetric Bento Grid' },
  { value: 'grid_cards', label: 'Structured Cards Grid' },
  { value: 'numbered_list', label: 'Numbered Architectural Rows' },
  { value: 'magazine_columns', label: 'Magazine Columns' },
  { value: 'compact_band', label: 'Compact Band' },
];

const PAGE_TYPE_OPTIONS: Array<{ value: PageType; label: string }> = [
  { value: 'CUSTOM', label: 'Custom Page' },
  { value: 'SERVICE_DETAIL', label: 'Service Detail' },
  { value: 'PROJECTS', label: 'Projects / Portfolio' },
  { value: 'TESTIMONIALS', label: 'Testimonials' },
  { value: 'FAQ', label: 'FAQ' },
  { value: 'BLOG', label: 'Articles / Guides' },
];

const ADD_SECTION_TEMPLATES: Array<{
  type: StudioSectionType;
  label: string;
  defaultHeading: string;
}> = [
  { type: 'hero', label: 'Hero Banner', defaultHeading: 'Precision Local Craftsmanship' },
  { type: 'trust_bar', label: 'Standards Ribbon', defaultHeading: 'Service Standards' },
  { type: 'services', label: 'Services Grid', defaultHeading: 'Core Capabilities' },
  { type: 'gallery', label: 'Project Gallery', defaultHeading: 'Selected Architectural Work' },
  { type: 'pricing', label: 'Pricing Tiers', defaultHeading: 'Transparent Service Options' },
  { type: 'steps', label: 'Process Steps', defaultHeading: 'How Our Process Works' },
  { type: 'testimonials', label: 'Client Reviews', defaultHeading: 'Verified Client Feedback' },
  { type: 'service_areas', label: 'Service Areas', defaultHeading: 'Communities We Serve' },
  { type: 'faq', label: 'FAQ Accordion', defaultHeading: 'Frequently Asked Questions' },
  { type: 'lead_form', label: 'Quote & Booking Hub', defaultHeading: 'Request Your Written Estimate' },
  { type: 'about', label: 'About Split', defaultHeading: 'Built Around Clear Scopes & Accountability' },
  { type: 'cta', label: 'Closing CTA Band', defaultHeading: 'Ready to Schedule an On-Site Assessment?' },
];

function cloneSnapshot(site: StudioWebsiteWithPages): EditorSnapshot {
  return {
    designTokens: JSON.parse(JSON.stringify(site.designTokens)),
    navigation: JSON.parse(JSON.stringify(site.navigation)),
    footerConfig: JSON.parse(JSON.stringify(site.footerConfig)),
    pages: JSON.parse(JSON.stringify(site.pages)),
  };
}

export function WebsitesView({ activeOrg, onNotify }: WebsitesViewProps) {
  const [studioMode, setStudioMode] = useState<'studio' | 'funnels' | 'media'>('studio');

  // -------------------------------------------------------------------------
  // MULTI-PAGE AI WEBSITE STUDIO STATE
  // -------------------------------------------------------------------------
  const [studioLoading, setStudioLoading] = useState(true);
  const [websites, setWebsites] = useState<StudioWebsiteWithPages[]>([]);
  const [clientMedia, setClientMedia] = useState<WebsiteMediaRecord[]>([]);
  const [curatedPhotos, setCuratedPhotos] = useState<CuratedPhotoOption[]>([]);
  const [studioBusinesses, setStudioBusinesses] = useState<StudioBusinessOption[]>([]);

  const [wizardOpen, setWizardOpen] = useState(false);
  const [seedingBenchmarks, setSeedingBenchmarks] = useState(false);

  // Active Website Visual Editor State
  const [activeWebsite, setActiveWebsite] = useState<StudioWebsiteWithPages | null>(null);
  const [activePageId, setActivePageId] = useState<number | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [editorDevice, setEditorDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [inspectorTab, setInspectorTab] = useState<'section' | 'theme' | 'seo' | 'domain'>('section');

  // Undo / Redo History & Dirty Flag
  const [historyPast, setHistoryPast] = useState<EditorSnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<EditorSnapshot[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingStudio, setSavingStudio] = useState(false);

  // Add Page Modal / Popover
  const [addPageOpen, setAddPageOpen] = useState(false);
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newPageSlug, setNewPageSlug] = useState('');
  const [newPageType, setNewPageType] = useState<PageType>('CUSTOM');
  const [creatingPage, setCreatingPage] = useState(false);

  // AI Page Editor State
  const [aiEditInstruction, setAiEditInstruction] = useState('');
  const [aiEditing, setAiEditing] = useState(false);
  const [aiProposal, setAiProposal] = useState<AiEditProposal | null>(null);

  // Image Studio Modal Picker Target
  const [imageModalOpen, setImageModalOpen] = useState(false);
  const [mediaTarget, setMediaTarget] = useState<{
    sectionId: string | null;
    galleryIndex?: number;
  } | null>(null);

  // Google Meet Client Showcase Modal
  const [meetModalOpen, setMeetModalOpen] = useState(false);
  const [meetWebsiteId, setMeetWebsiteId] = useState<number | null>(null);

  // -------------------------------------------------------------------------
  // EXISTING SINGLE LANDING PAGES STATE (Preserved)
  // -------------------------------------------------------------------------
  const [loading, setLoading] = useState(true);
  const [pages, setPages] = useState<LandingPageRow[]>([]);
  const [forms, setForms] = useState<FormOption[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [form, setForm] = useState({
    title: '',
    slug: '',
    industry: 'Roofing',
    headline: '',
    subheadline: '',
    ctaLabel: 'Get Your Free Estimate',
    phone: '',
    formId: '',
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED',
    servicesHeading: 'Included Services & Inspection',
    servicesBody: 'Licensed, insured local technicians with upfront written estimates.',
    servicesItemsText:
      'Same-day local dispatch, Photo inspection report, 5-year workmanship warranty',
  });

  const [aiForm, setAiForm] = useState({
    industry: 'Roofing' as LocalIndustry,
    businessName: activeOrg.name || 'Apex Precision Roofing',
    city: activeOrg.city || 'Austin, TX',
    offer: 'Free 21-Point Drone Storm Damage Inspection & Photo Report',
    phone: activeOrg.phone || '(512) 555-0142',
    theme: 'electric_cobalt' as LandingPageTheme,
    formId: '',
  });

  const [previewPage, setPreviewPage] = useState<LandingPageRow | null>(null);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, string>>({});
  const [previewSubmittedMsg, setPreviewSubmittedMsg] = useState('');
  const [submittingPreview, setSubmittingPreview] = useState(false);
  const [expandedFaqIndex, setExpandedFaqIndex] = useState<number | null>(0);

  // -------------------------------------------------------------------------
  // DATA LOADING
  // -------------------------------------------------------------------------
  const loadStudio = useCallback(async () => {
    setStudioLoading(true);
    try {
      const res = await apiRequest<{
        websites: StudioWebsiteWithPages[];
        media: WebsiteMediaRecord[];
        curatedPhotos: CuratedPhotoOption[];
        forms: FormOption[];
        businesses: StudioBusinessOption[];
      }>('/api/sites/websites');
      setWebsites(res.websites);
      setClientMedia(res.media);
      setCuratedPhotos(res.curatedPhotos);
      setStudioBusinesses(res.businesses);
      if (res.forms?.length) setForms(res.forms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Website Studio.', 'error');
    } finally {
      setStudioLoading(false);
    }
  }, [onNotify]);

  const loadSites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ pages: LandingPageRow[]; forms: FormOption[] }>('/api/sites');
      setPages(res.pages);
      setForms(res.forms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load landing pages.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadStudio();
    loadSites();
  }, [loadStudio, loadSites]);

  // Derived active page & selected section inside Visual Editor
  const activeWebsitePage = useMemo(() => {
    if (!activeWebsite || activeWebsite.pages.length === 0) return null;
    return (
      activeWebsite.pages.find((p) => p.id === activePageId) ||
      activeWebsite.pages.find((p) => p.isHomePage) ||
      activeWebsite.pages[0]
    );
  }, [activeWebsite, activePageId]);

  const selectedSection = useMemo(() => {
    if (!activeWebsitePage || !selectedSectionId) return null;
    return activeWebsitePage.sections.find((s) => s.id === selectedSectionId) || null;
  }, [activeWebsitePage, selectedSectionId]);

  const activeStudioForm = useMemo(() => {
    if (!activeWebsitePage?.formId) return forms.find((f) => f.formType === 'LEAD_FORM') || null;
    return forms.find((f) => f.id === activeWebsitePage.formId) || null;
  }, [activeWebsitePage, forms]);

  // -------------------------------------------------------------------------
  // STUDIO EDITOR HELPERS & MUTATORS (WITH UNDO / REDO)
  // -------------------------------------------------------------------------
  function openWebsiteEditor(site: StudioWebsiteWithPages) {
    const home = site.pages.find((p) => p.isHomePage) || site.pages[0] || null;
    setActiveWebsite(JSON.parse(JSON.stringify(site)));
    setActivePageId(home?.id ?? null);
    setSelectedSectionId(home?.sections?.[0]?.id ?? null);
    setHistoryPast([]);
    setHistoryFuture([]);
    setHasUnsavedChanges(false);
    setAiProposal(null);
    setInspectorTab('section');
  }

  function commitEditorMutation(
    updater: (prev: StudioWebsiteWithPages) => StudioWebsiteWithPages,
  ) {
    setActiveWebsite((prev) => {
      if (!prev) return prev;
      const snap = cloneSnapshot(prev);
      setHistoryPast((past) => [...past.slice(-24), snap]);
      setHistoryFuture([]);
      setHasUnsavedChanges(true);
      return updater(prev);
    });
  }

  function handleUndo() {
    if (!activeWebsite || historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    const currentSnap = cloneSnapshot(activeWebsite);
    setHistoryPast((past) => past.slice(0, -1));
    setHistoryFuture((fut) => [currentSnap, ...fut]);
    setActiveWebsite((prev) => (prev ? { ...prev, ...previous } : prev));
    setHasUnsavedChanges(true);
  }

  function handleRedo() {
    if (!activeWebsite || historyFuture.length === 0) return;
    const nextSnap = historyFuture[0];
    const currentSnap = cloneSnapshot(activeWebsite);
    setHistoryFuture((fut) => fut.slice(1));
    setHistoryPast((past) => [...past, currentSnap]);
    setActiveWebsite((prev) => (prev ? { ...prev, ...nextSnap } : prev));
    setHasUnsavedChanges(true);
  }

  function updateActivePage(updater: (page: WebsitePageRecord) => WebsitePageRecord) {
    if (!activeWebsitePage) return;
    const targetId = activeWebsitePage.id;
    commitEditorMutation((site) => ({
      ...site,
      pages: site.pages.map((p) => (p.id === targetId ? updater(p) : p)),
    }));
  }

  function updateSectionById(sectionId: string, patch: Partial<StudioSection>) {
    updateActivePage((page) => ({
      ...page,
      sections: page.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)),
    }));
  }

  function handleReorderSections(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) return;
    updateActivePage((page) => {
      const next = [...page.sections];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return page;
      next.splice(toIndex, 0, moved);
      return { ...page, sections: next };
    });
  }

  function handleDuplicateSection(sectionId: string) {
    updateActivePage((page) => {
      const idx = page.sections.findIndex((s) => s.id === sectionId);
      if (idx === -1) return page;
      const original = page.sections[idx];
      const cloned: StudioSection = {
        ...JSON.parse(JSON.stringify(original)),
        id: `sec-${original.type}-${Date.now().toString(36)}`,
      };
      const next = [...page.sections];
      next.splice(idx + 1, 0, cloned);
      setSelectedSectionId(cloned.id);
      return { ...page, sections: next };
    });
  }

  function handleDeleteSection(sectionId: string) {
    if (!activeWebsitePage || activeWebsitePage.sections.length <= 1) {
      onNotify('A page must keep at least one section.', 'error');
      return;
    }
    updateActivePage((page) => ({
      ...page,
      sections: page.sections.filter((s) => s.id !== sectionId),
    }));
    if (selectedSectionId === sectionId) {
      setSelectedSectionId(null);
    }
  }

  function handleAddSection(template: (typeof ADD_SECTION_TEMPLATES)[number]) {
    const newId = `sec-${template.type}-${Date.now().toString(36)}`;
    const fallbackPhoto = curatedPhotos[0];
    const section: StudioSection = {
      id: newId,
      type: template.type,
      layout: template.type === 'services' ? 'bento_asymmetric' : 'centered_minimal',
      eyebrow: activeWebsite?.name || 'Local Specialist',
      heading: template.defaultHeading,
      subheading: 'Customized directly inside the Visual Website Studio.',
      body:
        template.type === 'about' || template.type === 'cta'
          ? 'Clear written estimates, transparent scheduling, and accountable local workmanship.'
          : undefined,
      ctaLabel:
        template.type === 'hero' || template.type === 'cta' || template.type === 'about'
          ? 'Request Estimate'
          : undefined,
      spacing: 'balanced',
      tone: template.type === 'cta' || template.type === 'lead_form' ? 'contrast' : 'surface',
      ...(template.type === 'hero' || template.type === 'about'
        ? {
            media: {
              url: fallbackPhoto?.url || '/src/assets/images/home_services_exterior_1796890022002.jpg',
              alt: fallbackPhoto?.alt || 'Local architectural project photograph',
              aspectRatio: '16:9',
              caption: 'Illustrative architectural photography',
            },
          }
        : {}),
      ...(template.type === 'trust_bar'
        ? {
            stats: [
              { value: 'Written', label: 'Itemized Project Quotes' },
              { value: 'Local', label: 'Dedicated Area Crews' },
              { value: 'Direct', label: 'Appointment Scheduling' },
              { value: 'Transparent', label: 'Clear Milestone Updates' },
            ],
          }
        : {}),
      ...(template.type === 'services' || template.type === 'steps'
        ? {
            items: [
              {
                title: template.type === 'steps' ? '01 · On-Site Assessment' : 'Primary Service Scope',
                description: 'Detailed evaluation of property conditions with a clear written scope.',
                tag: 'Core',
              },
              {
                title: template.type === 'steps' ? '02 · Itemized Proposal' : 'Preventive Maintenance',
                description: 'Scheduled care plans and transparent material specifications.',
                tag: 'Care',
              },
            ],
          }
        : {}),
      ...(template.type === 'gallery'
        ? {
            gallery: curatedPhotos.slice(0, 3).map((p) => ({
              url: p.url,
              alt: p.alt,
              caption: `${p.title} (Illustrative template photo — replace with verified client work)`,
              aspectRatio: p.aspectRatio,
              isClientOwned: false,
            })),
          }
        : {}),
      ...(template.type === 'pricing'
        ? {
            pricingTiers: [
              {
                name: 'Diagnostic & Assessment',
                audience: 'Homeowners',
                priceLabel: 'Written Quote',
                cadence: 'On-Site Visit',
                summary: 'Comprehensive site inspection and itemized project options.',
                limits: ['Written scope of work', 'Timeline forecast', 'Material comparison'],
                ctaLabel: 'Book Assessment',
              },
              {
                name: 'Complete Turnkey Project',
                audience: 'Most Requested',
                priceLabel: 'Fixed Scope',
                cadence: 'Milestone Billing',
                featured: true,
                summary: 'Full end-to-end execution managed by our local project lead.',
                limits: ['Dedicated supervisor', 'Permit coordination', 'Final walkthrough'],
                ctaLabel: 'Request Estimate',
              },
            ],
          }
        : {}),
      ...(template.type === 'testimonials'
        ? {
            testimonials: [
              {
                quote:
                  'Add a real client quote from your Reputation module before publishing this website.',
                authorName: 'Verified Client Review Slot',
                authorContext: 'Replace with real customer feedback',
                isPlaceholder: true,
              },
            ],
          }
        : {}),
      ...(template.type === 'service_areas'
        ? {
            areas: activeWebsite?.footerConfig?.serviceAreas?.length
              ? activeWebsite.footerConfig.serviceAreas
              : ['Central Metro', 'North Suburbs', 'Westside'],
          }
        : {}),
      ...(template.type === 'faq'
        ? {
            faqs: [
              {
                question: 'How quickly can we schedule an on-site estimate?',
                answer: 'Available slots are synced live with our team calendar via the contact form.',
              },
            ],
          }
        : {}),
      ...(template.type === 'lead_form' || template.type === 'appointment'
        ? { showFormWidget: true, showBookingWidget: true }
        : {}),
    };

    updateActivePage((page) => ({
      ...page,
      sections: [...page.sections, section],
    }));
    setSelectedSectionId(newId);
    setInspectorTab('section');
  }

  async function handleSaveStudioChanges() {
    if (!activeWebsite) return;
    setSavingStudio(true);
    try {
      await apiRequest(`/api/sites/websites/${activeWebsite.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: activeWebsite.name,
          slug: activeWebsite.slug,
          designConcept: activeWebsite.designConcept,
          customDomain: activeWebsite.customDomain,
          sslStatus: activeWebsite.sslStatus,
          designTokens: activeWebsite.designTokens,
          navigation: activeWebsite.navigation,
          footerConfig: activeWebsite.footerConfig,
          seoDefaults: activeWebsite.seoDefaults,
        }),
      });

      for (const pg of activeWebsite.pages) {
        await apiRequest(`/api/sites/websites/${activeWebsite.id}/pages/${pg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: pg.title,
            slug: pg.slug,
            formId: pg.formId,
            seo: pg.seo,
            sections: pg.sections,
          }),
        });
      }

      setHasUnsavedChanges(false);
      await loadStudio();
      onNotify(`Saved all edits to "${activeWebsite.name}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save Studio changes.', 'error');
    } finally {
      setSavingStudio(false);
    }
  }

  async function handleToggleWebsitePublish(site: StudioWebsiteWithPages) {
    const nextStatus = site.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    try {
      const res = await apiRequest<{ website: StudioWebsiteWithPages }>(
        `/api/sites/websites/${site.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (activeWebsite && activeWebsite.id === site.id) {
        setActiveWebsite((prev) =>
          prev
            ? {
                ...prev,
                status: res.website.status,
                publishedAt: res.website.publishedAt,
                pages: prev.pages.map((p) => ({ ...p, status: res.website.status })),
              }
            : prev,
        );
      }
      await loadStudio();
      onNotify(
        nextStatus === 'PUBLISHED'
          ? `Published "${site.name}" live!`
          : `Moved "${site.name}" back to Draft.`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update publish status.', 'error');
    }
  }

  async function handleDeleteStudioWebsite(id: number, name: string) {
    try {
      await apiRequest(`/api/sites/websites/${id}`, { method: 'DELETE' });
      if (activeWebsite?.id === id) setActiveWebsite(null);
      await loadStudio();
      onNotify(`Deleted website "${name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete website.', 'error');
    }
  }

  async function handleSeedBenchmarkWebsites() {
    setSeedingBenchmarks(true);
    try {
      await apiRequest('/api/sites/websites/seed-benchmarks', { method: 'POST' });
      await loadStudio();
      onNotify('Created 3 agency benchmark sites (Roofing, Dental, Home Renovation)!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load benchmark sites.', 'error');
    } finally {
      setSeedingBenchmarks(false);
    }
  }

  async function handleCreateStudioPage(e: FormEvent) {
    e.preventDefault();
    if (!activeWebsite || !newPageTitle.trim()) return;
    setCreatingPage(true);
    try {
      const slug =
        (newPageSlug || newPageTitle)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || 'custom-page';

      const res = await apiRequest<{ page: WebsitePageRecord }>(
        `/api/sites/websites/${activeWebsite.id}/pages`,
        {
          method: 'POST',
          body: JSON.stringify({
            pageType: newPageType,
            title: newPageTitle.trim(),
            slug,
            formId: activeWebsite.pages[0]?.formId ?? null,
          }),
        },
      );
      setActiveWebsite((prev) =>
        prev
          ? {
              ...prev,
              pages: [...prev.pages, res.page],
              navigation: prev.navigation.some((n) => n.slug === res.page.slug)
                ? prev.navigation
                : [
                    ...prev.navigation.filter((n) => !n.isCta),
                    { label: res.page.title, slug: res.page.slug },
                    ...prev.navigation.filter((n) => n.isCta),
                  ],
            }
          : prev,
      );
      setActivePageId(res.page.id);
      setSelectedSectionId(res.page.sections?.[0]?.id ?? null);
      setAddPageOpen(false);
      setNewPageTitle('');
      setNewPageSlug('');
      await loadStudio();
      onNotify(`Added "${res.page.title}" page.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add page.', 'error');
    } finally {
      setCreatingPage(false);
    }
  }

  async function handleDeleteStudioPage(page: WebsitePageRecord) {
    if (!activeWebsite || page.isHomePage) return;
    try {
      await apiRequest(`/api/sites/websites/${activeWebsite.id}/pages/${page.id}`, {
        method: 'DELETE',
      });
      const remaining = activeWebsite.pages.filter((p) => p.id !== page.id);
      setActiveWebsite((prev) => (prev ? { ...prev, pages: remaining } : prev));
      if (activePageId === page.id) {
        setActivePageId(remaining[0]?.id ?? null);
      }
      await loadStudio();
      onNotify(`Deleted page "${page.title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete page.', 'error');
    }
  }

  async function handleRunAiEdit(e: FormEvent) {
    e.preventDefault();
    if (!activeWebsite || !activeWebsitePage || aiEditInstruction.trim().length < 3) return;
    setAiEditing(true);
    try {
      const proposal = await apiRequest<AiEditProposal>(
        `/api/sites/websites/${activeWebsite.id}/pages/${activeWebsitePage.id}/ai-edit`,
        {
          method: 'POST',
          body: JSON.stringify({ instruction: aiEditInstruction.trim() }),
        },
      );
      setAiProposal(proposal);
      onNotify('AI prepared a targeted design edit — preview and apply when ready.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI edit failed.', 'error');
    } finally {
      setAiEditing(false);
    }
  }

  function handleApplyAiProposal() {
    if (!aiProposal || !activeWebsitePage) return;
    const targetPageId = activeWebsitePage.id;
    commitEditorMutation((site) => ({
      ...site,
      designTokens: aiProposal.proposedDesignTokens,
      designConcept: aiProposal.proposedDesignTokens.conceptId || site.designConcept,
      pages: site.pages.map((p) =>
        p.id === targetPageId
          ? {
              ...p,
              seo: aiProposal.proposedSeo,
              sections: aiProposal.proposedSections,
            }
          : p,
      ),
    }));
    setAiProposal(null);
    setAiEditInstruction('');
    onNotify('Applied AI changes — click Save Changes to persist.');
  }

  function handleSelectMediaForTarget(asset: StudioMediaAsset) {
    if (!mediaTarget?.sectionId || !activeWebsitePage) return;
    const sec = activeWebsitePage.sections.find((s) => s.id === mediaTarget.sectionId);
    if (!sec) return;
    if (typeof mediaTarget.galleryIndex === 'number' && sec.gallery) {
      const nextGallery = [...sec.gallery];
      nextGallery[mediaTarget.galleryIndex] = asset;
      updateSectionById(sec.id, { gallery: nextGallery });
    } else {
      updateSectionById(sec.id, { media: asset });
    }
    setMediaTarget(null);
  }

  async function handleDeleteClientMedia(mediaId: number) {
    try {
      await apiRequest(`/api/sites/media/${mediaId}`, { method: 'DELETE' });
      await loadStudio();
      onNotify('Removed uploaded image from Media Library.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete image.', 'error');
    }
  }

  function getLiveSitePath(siteSlug: string, pageSlug?: string) {
    const base = `${window.location.origin}/site/${activeOrg.slug}/${siteSlug}`;
    return pageSlug && pageSlug !== 'home' ? `${base}/${pageSlug}` : base;
  }

  function copyStudioPublicUrl(siteSlug: string, pageSlug?: string) {
    const url = getLiveSitePath(siteSlug, pageSlug);
    navigator.clipboard.writeText(url).then(() => {
      onNotify('Copied public SEO website URL to clipboard!');
    });
  }

  // -------------------------------------------------------------------------
  // EXISTING SINGLE LANDING PAGES HANDLERS (Preserved Intact)
  // -------------------------------------------------------------------------
  function openNew() {
    setEditingId(null);
    setForm({
      title: '',
      slug: '',
      industry: 'Roofing',
      headline: '',
      subheadline: '',
      ctaLabel: 'Get Your Free Estimate',
      phone: activeOrg.phone || '',
      formId: forms[0] ? String(forms[0].id) : '',
      status: 'PUBLISHED',
      servicesHeading: 'Included Services & Inspection',
      servicesBody: 'Licensed, insured local technicians with upfront written estimates.',
      servicesItemsText:
        'Same-day local dispatch, Photo inspection report, Workmanship warranty',
    });
    setModalOpen(true);
  }

  function openEdit(p: LandingPageRow) {
    const firstSvc = p.sections.find((s) => s.type === 'services');
    setEditingId(p.id);
    setForm({
      title: p.title,
      slug: p.slug,
      industry: p.industry,
      headline: p.headline,
      subheadline: p.subheadline,
      ctaLabel: p.ctaLabel,
      phone: p.phone,
      formId: p.formId ? String(p.formId) : '',
      status: p.status,
      servicesHeading: firstSvc?.heading || 'Included Services',
      servicesBody: firstSvc?.body || '',
      servicesItemsText: firstSvc?.items?.join(', ') || '',
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const cleanSlug = form.slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    const items = form.servicesItemsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      title: form.title,
      slug: cleanSlug,
      industry: form.industry,
      headline: form.headline,
      subheadline: form.subheadline,
      ctaLabel: form.ctaLabel,
      phone: form.phone,
      formId: form.formId ? Number(form.formId) : null,
      status: form.status,
      sections: form.servicesHeading.trim()
        ? [
            {
              type: 'services' as const,
              heading: form.servicesHeading.trim(),
              body: form.servicesBody.trim(),
              items,
            },
          ]
        : [],
    };

    try {
      if (editingId) {
        await apiRequest(`/api/sites/pages/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify(`Updated page "${form.title}".`);
      } else {
        await apiRequest('/api/sites/pages', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify(`Created page "${form.title}".`);
      }
      setModalOpen(false);
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save landing page.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAiGenerate(e: FormEvent) {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await apiRequest<{ page: LandingPageRow }>('/api/sites/pages/ai-generate', {
        method: 'POST',
        body: JSON.stringify(aiForm),
      });
      onNotify(
        `Generated high-converting ${aiForm.industry} landing page "${res.page.title}"!`,
        'success',
      );
      setAiModalOpen(false);
      await loadSites();
      setPreviewPage(res.page);
      setPreviewAnswers({});
      setPreviewSubmittedMsg('');
      setExpandedFaqIndex(0);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate landing page.', 'error');
    } finally {
      setGenerating(false);
    }
  }

  async function handleSeedTemplates() {
    try {
      await apiRequest('/api/sites/pages/seed-templates', { method: 'POST' });
      onNotify('Loaded starter high-converting landing pages.');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load templates.', 'error');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/sites/pages/${id}`, { method: 'DELETE' });
      onNotify('Deleted landing page.');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete page.', 'error');
    }
  }

  async function handlePreviewSubmit(e: FormEvent) {
    e.preventDefault();
    if (!previewPage?.formId) return;
    setSubmittingPreview(true);
    try {
      const res = await apiRequest<{ thankYouMessage: string }>(
        `/api/sites/public/forms/${previewPage.formId}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            answers: previewAnswers,
            sourceSlug: previewPage.slug,
          }),
        },
      );
      setPreviewSubmittedMsg(res.thankYouMessage);
      onNotify('Submitted lead inquiry directly into CRM contacts!', 'success');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Form submission failed.', 'error');
    } finally {
      setSubmittingPreview(false);
    }
  }

  function copyPublicLink(slug: string) {
    const url = `${window.location.origin}/api/sites/public/pages/${activeOrg.slug}/${slug}`;
    navigator.clipboard.writeText(url).then(() => {
      onNotify('Copied public page URL to clipboard!');
    });
  }

  const attachedForm = previewPage?.formId
    ? forms.find((f) => f.id === previewPage.formId) || null
    : null;

  const PROVEN_OFFERS: Record<LocalIndustry, string[]> = {
    Roofing: [
      'Free 21-Point Drone Storm Damage Inspection & Photo Report',
      '$500 Off Any Full Shingle or Metal Roof Replacement',
      'Zero-Deductible Insurance Storm Damage Claims Assistance',
    ],
    HVAC: [
      '$79 Same-Day Comprehensive AC & Furnace Safety Tune-Up',
      '$1,500 Instant Utility Rebate on High-Efficiency Heat Pumps',
      'Free Second Opinion on Any Compressor or Furnace Replacement',
    ],
    Plumbing: [
      '$49 Clogged Drain Clearing Special with Camera Inspection',
      '$200 Off Tankless Water Heater Same-Day Replacement',
      'Free Whole-Home Acoustic Water Leak Detection Audit',
    ],
    Electrical: [
      '$250 Off 200A Electrical Panel Upgrade with Free Surge Protector',
      'Free Level 2 EV Home Charger Electrical Safety Audit',
      '$99 Whole-Home Electrical Safety & Code Compliance Inspection',
    ],
    Dental: [
      '$99 Comprehensive New Patient Exam, Digital 3D X-Rays & Clean',
      '$500 Off Invisalign Clear Aligner Smile Transformation',
      'Free Cosmetic Veneer & Smile Whitening Consultation',
    ],
    Landscaping: [
      'Free 3D Architectural Landscape & Patio Design Consultation',
      '$750 Off Any Custom Paver Patio or Outdoor Kitchen Project',
      'Complimentary Sprinkler System Audit & Drought-Tolerant Redesign',
    ],
    Solar: [
      '$0 Down Solar Savings Blueprint: Cut Electric Bills by 65%',
      'Free Tesla Powerwall Battery Backup with Whole-Home Solar',
      '30% Federal Tax Credit Assistance & Instant Production Guarantee',
    ],
    Painting: [
      '$300 Off Whole-House Interior or Exterior Paint Project',
      'Free In-Home Professional Color Consultation & Surface Audit',
      'Kitchen Cabinet Factory-Spray Refinishing Special',
    ],
    Remodeling: [
      'Free In-Home 3D Kitchen or Master Bath Remodeling Blueprint',
      'Guaranteed Fixed-Price Turnkey Renovation Contract',
      '$1,000 Material Credit on Custom Cabinetry & Quartz Tops',
    ],
    'Pest Control': [
      '$49 Initial Eco-Friendly Whole-Home Pest Defense Treatment',
      'Free Comprehensive Termite & Wood-Destroying Insect Inspection',
      'Guaranteed 100% Free Retreatments if Pests Return',
    ],
    'Auto Repair': [
      'Free 40-Point Digital Photo Vehicle Health Inspection with Any Oil Service',
      '$50 Off Complete Brake Pad & Rotor Replacement per Axle',
      'Free Check Engine Light Computerized Diagnostic Scan',
    ],
    Cleaning: [
      '$30 Off Your First Top-to-Bottom Residential Deep Cleaning',
      '100% Security Deposit-Back Move-Out Cleaning Guarantee',
      'Eco-Friendly Recurring Maid Service Special with Free Fridge Clean',
    ],
  };

  // -------------------------------------------------------------------------
  // FULL-SCREEN VISUAL WEBSITE STUDIO EDITOR
  // -------------------------------------------------------------------------
  if (studioMode === 'studio' && activeWebsite && activeWebsitePage) {
    const tk = activeWebsite.designTokens;
    const footer = activeWebsite.footerConfig;

    return (
      <div className="space-y-4">
        {/* Top Studio Header Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setActiveWebsite(null);
                setAiProposal(null);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Sites</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={activeWebsite.name}
                  onChange={(e) =>
                    commitEditorMutation((site) => ({ ...site, name: e.target.value }))
                  }
                  aria-label="Website Name"
                  className="text-sm font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none truncate max-w-[220px]"
                />
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${
                    activeWebsite.status === 'PUBLISHED'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {activeWebsite.status}
                </span>
                {hasUnsavedChanges && (
                  <span className="text-[11px] text-amber-700 font-medium">· Unsaved edits</span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 font-mono truncate">
                /site/{activeOrg.slug}/{activeWebsite.slug} · {activeWebsite.industry}
              </div>
            </div>
          </div>

          {/* Device Viewport & Undo/Redo + Publish Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={handleUndo}
                disabled={historyPast.length === 0}
                title="Undo"
                className="p-1.5 rounded text-slate-600 hover:bg-white disabled:opacity-35"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={historyFuture.length === 0}
                title="Redo"
                className="p-1.5 rounded text-slate-600 hover:bg-white disabled:opacity-35"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setEditorDevice('desktop')}
                className={`p-1.5 rounded text-xs ${
                  editorDevice === 'desktop'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Desktop Preview"
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEditorDevice('tablet')}
                className={`p-1.5 rounded text-xs ${
                  editorDevice === 'tablet'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Tablet Preview"
              >
                <Tablet className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEditorDevice('mobile')}
                className={`p-1.5 rounded text-xs ${
                  editorDevice === 'mobile'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Mobile Preview"
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleSaveStudioChanges}
              disabled={savingStudio}
              className="h-8 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
            >
              {savingStudio ? 'Saving...' : 'Save Changes'}
            </button>

            <button
              type="button"
              onClick={() => handleToggleWebsitePublish(activeWebsite)}
              className={`h-8 px-3 rounded-lg border text-xs font-semibold ${
                activeWebsite.status === 'PUBLISHED'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {activeWebsite.status === 'PUBLISHED' ? 'Unpublish' : 'Publish Live'}
            </button>

            <button
              type="button"
              onClick={() => copyStudioPublicUrl(activeWebsite.slug, activeWebsitePage.slug)}
              title="Copy Live URL"
              className="h-8 px-2.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>

            {activeWebsite.status === 'PUBLISHED' && (
              <a
                href={`/site/${activeOrg.slug}/${activeWebsite.slug}${activeWebsitePage.isHomePage ? '' : `/${activeWebsitePage.slug}`}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Live</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => {
                setMeetWebsiteId(activeWebsite.id);
                setMeetModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Present on Meet</span>
            </button>
          </div>
        </div>

        {/* Multi-Page Switcher & AI Edit Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-3 shadow-xs">
          {/* Pages Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                Pages:
              </span>
              {activeWebsite.pages.map((pg) => {
                const active = pg.id === activeWebsitePage.id;
                return (
                  <div key={pg.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setActivePageId(pg.id);
                        setSelectedSectionId(pg.sections?.[0]?.id ?? null);
                        setAiProposal(null);
                      }}
                      className={`h-7 px-3 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {pg.title}
                    </button>
                    {!pg.isHomePage && active && (
                      <button
                        type="button"
                        onClick={() => handleDeleteStudioPage(pg)}
                        title={`Delete ${pg.title} page`}
                        className="ml-1 p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setAddPageOpen((v) => !v)}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-dashed border-slate-300 text-xs text-slate-600 hover:border-blue-500 hover:text-blue-600"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Add Page</span>
              </button>
            </div>

            <div className="text-[11px] text-slate-500">
              Click any section below to edit inline, reorder via drag-and-drop, or inspect properties.
            </div>
          </div>

          {addPageOpen && (
            <form
              onSubmit={handleCreateStudioPage}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap items-end gap-2.5"
            >
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Page Type
                </label>
                <select
                  value={newPageType}
                  onChange={(e) => setNewPageType(e.target.value as PageType)}
                  className="h-8 px-2.5 rounded-md border border-slate-300 text-xs bg-white"
                >
                  {PAGE_TYPE_OPTIONS.map((pt) => (
                    <option key={pt.value} value={pt.value}>
                      {pt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Page Title
                </label>
                <input
                  type="text"
                  required
                  value={newPageTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewPageTitle(val);
                    setNewPageSlug(
                      val
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, ''),
                    );
                  }}
                  placeholder="e.g. Storm Restoration"
                  className="h-8 px-2.5 rounded-md border border-slate-300 text-xs bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Slug</label>
                <input
                  type="text"
                  required
                  value={newPageSlug}
                  onChange={(e) => setNewPageSlug(e.target.value)}
                  placeholder="storm-restoration"
                  className="h-8 px-2.5 rounded-md border border-slate-300 text-xs font-mono bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={creatingPage}
                className="h-8 px-3 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                {creatingPage ? 'Adding...' : 'Create Page'}
              </button>
              <button
                type="button"
                onClick={() => setAddPageOpen(false)}
                className="h-8 px-2.5 rounded-md border border-slate-200 text-xs text-slate-600 bg-white"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Natural-Language AI Website Editing Bar */}
          <form onSubmit={handleRunAiEdit} className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[260px]">
              <Wand2 className="w-3.5 h-3.5 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={aiEditInstruction}
                onChange={(e) => setAiEditInstruction(e.target.value)}
                placeholder='AI Design Editor: e.g. "Make the homepage look more luxurious", "Use darker colors", "Add a project gallery"...'
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={aiEditing || aiEditInstruction.trim().length < 3}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              {aiEditing ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Refining...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Edit Page</span>
                </>
              )}
            </button>
            <div className="hidden xl:flex items-center gap-1">
              {[
                'Make it look more luxurious',
                'Use darker contrast colors',
                'Add a project gallery',
                'Make the headline more persuasive',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAiEditInstruction(preset)}
                  className="text-[11px] px-2 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                >
                  {preset}
                </button>
              ))}
            </div>
          </form>

          {/* AI Edit Diff Preview Banner */}
          {aiProposal && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <div className="font-semibold text-blue-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  <span>AI Proposal Ready — Review Before Applying</span>
                </div>
                <p className="text-blue-800">{aiProposal.summary}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAiProposal(null)}
                  className="h-8 px-3 rounded-md border border-blue-200 bg-white text-xs font-medium text-slate-700"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={handleApplyAiProposal}
                  className="h-8 px-3.5 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Apply Changes
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Visual Canvas + Right Inspector Drawer */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Center Live Canvas */}
          <div className="xl:col-span-8 space-y-3">
            <div className="bg-slate-200/70 border border-slate-300/80 rounded-xl p-2 sm:p-4 overflow-x-auto">
              <div
                className={`mx-auto transition-all duration-200 bg-white shadow-xl border border-slate-300 overflow-hidden ${
                  editorDevice === 'mobile'
                    ? 'max-w-[390px] rounded-[28px] border-4 border-slate-800'
                    : editorDevice === 'tablet'
                      ? 'max-w-[780px] rounded-xl'
                      : 'w-full rounded-lg'
                }`}
              >
                <SiteRenderer
                  website={activeWebsite}
                  pages={activeWebsite.pages}
                  activePage={activeWebsitePage}
                  attachedForm={activeStudioForm}
                  deviceViewport={editorDevice}
                  editable={true}
                  selectedSectionId={selectedSectionId}
                  onSelectPage={(slug) => {
                    const matched = activeWebsite.pages.find((p) => p.slug === slug);
                    if (matched) {
                      setActivePageId(matched.id);
                      setSelectedSectionId(matched.sections?.[0]?.id ?? null);
                    }
                  }}
                  onSelectSection={(secId) => {
                    setSelectedSectionId(secId);
                    setInspectorTab('section');
                  }}
                  onUpdateSectionInline={(secId, patch) => updateSectionById(secId, patch)}
                  onReorderSections={handleReorderSections}
                  onDuplicateSection={handleDuplicateSection}
                  onDeleteSection={handleDeleteSection}
                  onRequestMediaPick={(secId, galleryIdx) => {
                    setMediaTarget({ sectionId: secId, galleryIndex: galleryIdx });
                    setImageModalOpen(true);
                  }}
                />
              </div>
            </div>

            {/* Quick Add Section Bar */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 shadow-xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Add Section to "{activeWebsitePage.title}"
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ADD_SECTION_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.type}
                    type="button"
                    onClick={() => handleAddSection(tpl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white hover:border-blue-500 text-xs font-medium text-slate-700"
                  >
                    <Plus className="w-3 h-3 text-blue-600" />
                    <span>{tpl.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Inspector Panel */}
          <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden sticky top-4">
            <div className="grid grid-cols-4 border-b border-slate-200 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setInspectorTab('section')}
                className={`py-2.5 flex flex-col items-center gap-1 border-b-2 ${
                  inspectorTab === 'section'
                    ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Section</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('theme')}
                className={`py-2.5 flex flex-col items-center gap-1 border-b-2 ${
                  inspectorTab === 'theme'
                    ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Palette className="w-3.5 h-3.5" />
                <span>Design</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('seo')}
                className={`py-2.5 flex flex-col items-center gap-1 border-b-2 ${
                  inspectorTab === 'seo'
                    ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
                <span>SEO & Form</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('domain')}
                className={`py-2.5 flex flex-col items-center gap-1 border-b-2 ${
                  inspectorTab === 'domain'
                    ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Nav & Domain</span>
              </button>
            </div>

            <div className="p-4 max-h-[75vh] overflow-y-auto space-y-4 text-xs">
              {/* TAB 1: SECTION INSPECTOR */}
              {inspectorTab === 'section' &&
                (!selectedSection ? (
                  <div className="py-10 text-center text-slate-500 space-y-1">
                    <div className="font-semibold text-slate-800">No Section Selected</div>
                    <p>Click any section on the website canvas to edit its copy, layout, and photography.</p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <span className="font-mono uppercase text-[11px] font-semibold text-blue-600">
                        {selectedSection.type}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMediaTarget({ sectionId: selectedSection.id });
                          setImageModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-blue-600"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Pick / Upload Photo</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Layout Variant
                        </label>
                        <select
                          value={selectedSection.layout}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, {
                              layout: e.target.value as SectionLayoutVariant,
                            })
                          }
                          className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                        >
                          {LAYOUT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Surface Tone
                        </label>
                        <select
                          value={selectedSection.tone || 'canvas'}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, {
                              tone: e.target.value as 'canvas' | 'surface' | 'contrast',
                            })
                          }
                          className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                        >
                          <option value="canvas">Primary Canvas</option>
                          <option value="surface">Tinted Surface</option>
                          <option value="contrast">Dark Contrast Band</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Section Spacing
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['compact', 'balanced', 'airy'] as const).map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => updateSectionById(selectedSection.id, { spacing: sp })}
                            className={`h-7 rounded-md border capitalize ${
                              (selectedSection.spacing || 'balanced') === sp
                                ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                                : 'border-slate-200 text-slate-600'
                            }`}
                          >
                            {sp}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Eyebrow Kicker
                      </label>
                      <input
                        type="text"
                        value={selectedSection.eyebrow || ''}
                        onChange={(e) =>
                          updateSectionById(selectedSection.id, { eyebrow: e.target.value })
                        }
                        className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Heading
                      </label>
                      <textarea
                        rows={2}
                        value={selectedSection.heading}
                        onChange={(e) =>
                          updateSectionById(selectedSection.id, { heading: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Subheading
                      </label>
                      <textarea
                        rows={2}
                        value={selectedSection.subheading || ''}
                        onChange={(e) =>
                          updateSectionById(selectedSection.id, { subheading: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 text-xs"
                      />
                    </div>

                    {selectedSection.body !== undefined && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Body Copy
                        </label>
                        <textarea
                          rows={3}
                          value={selectedSection.body || ''}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, { body: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 text-xs"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Primary Button Label
                        </label>
                        <input
                          type="text"
                          value={selectedSection.ctaLabel || ''}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, { ctaLabel: e.target.value })
                          }
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Button Link / Slug
                        </label>
                        <input
                          type="text"
                          value={selectedSection.ctaHref || '#quote-form'}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, { ctaHref: e.target.value })
                          }
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs font-mono"
                        />
                      </div>
                    </div>

                    {selectedSection.type === 'hero' && (
                      <label className="flex items-center gap-2 pt-1 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedSection.showFormWidget)}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, {
                              showFormWidget: e.target.checked,
                              layout: e.target.checked ? 'bold_capture' : 'editorial_split',
                            })
                          }
                        />
                        <span>Show embedded quote/booking form in hero</span>
                      </label>
                    )}

                    {/* Service Items / Process Steps Editor */}
                    {selectedSection.items && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">Section Items</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateSectionById(selectedSection.id, {
                                items: [
                                  ...(selectedSection.items || []),
                                  { title: 'New Capability', description: 'Describe scope.', tag: 'Scope' },
                                ],
                              })
                            }
                            className="text-blue-600 font-semibold hover:underline"
                          >
                            + Add Item
                          </button>
                        </div>
                        {selectedSection.items.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <input
                                type="text"
                                value={item.title}
                                onChange={(e) => {
                                  const next = [...(selectedSection.items || [])];
                                  next[idx] = { ...item, title: e.target.value };
                                  updateSectionById(selectedSection.id, { items: next });
                                }}
                                className="flex-1 h-7 px-2 rounded border border-slate-300 bg-white font-medium"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = (selectedSection.items || []).filter((_, i) => i !== idx);
                                  updateSectionById(selectedSection.id, { items: next });
                                }}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            <textarea
                              rows={2}
                              value={item.description}
                              onChange={(e) => {
                                const next = [...(selectedSection.items || [])];
                                next[idx] = { ...item, description: e.target.value };
                                updateSectionById(selectedSection.id, { items: next });
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Service Areas Quick Editor */}
                    {selectedSection.type === 'service_areas' && (
                      <div className="pt-2 border-t border-slate-100">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Service Areas (comma-separated)
                        </label>
                        <input
                          type="text"
                          value={(selectedSection.areas || []).join(', ')}
                          onChange={(e) =>
                            updateSectionById(selectedSection.id, {
                              areas: e.target.value
                                .split(',')
                                .map((a) => a.trim())
                                .filter(Boolean),
                            })
                          }
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                        />
                      </div>
                    )}

                    {/* FAQ Editor */}
                    {selectedSection.faqs && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">FAQ Entries</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateSectionById(selectedSection.id, {
                                faqs: [
                                  ...(selectedSection.faqs || []),
                                  { question: 'New Question?', answer: 'Clear factual answer.' },
                                ],
                              })
                            }
                            className="text-blue-600 font-semibold hover:underline"
                          >
                            + Add FAQ
                          </button>
                        </div>
                        {selectedSection.faqs.map((faq, idx) => (
                          <div key={idx} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5">
                            <input
                              type="text"
                              value={faq.question}
                              onChange={(e) => {
                                const next = [...(selectedSection.faqs || [])];
                                next[idx] = { ...faq, question: e.target.value };
                                updateSectionById(selectedSection.id, { faqs: next });
                              }}
                              className="w-full h-7 px-2 rounded border border-slate-300 bg-white font-medium"
                            />
                            <textarea
                              rows={2}
                              value={faq.answer}
                              onChange={(e) => {
                                const next = [...(selectedSection.faqs || [])];
                                next[idx] = { ...faq, answer: e.target.value };
                                updateSectionById(selectedSection.id, { faqs: next });
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

              {/* TAB 2: DESIGN SYSTEM & THEME INSPECTOR */}
              {inspectorTab === 'theme' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800">Switch Design Concept Preset</div>
                    <div className="space-y-2">
                      {(Object.keys(DESIGN_CONCEPT_PRESETS) as DesignConceptId[]).map((cid) => {
                        const preset = DESIGN_CONCEPT_PRESETS[cid];
                        const active = tk.conceptId === cid;
                        return (
                          <button
                            key={cid}
                            type="button"
                            onClick={() =>
                              commitEditorMutation((site) => ({
                                ...site,
                                designConcept: cid,
                                designTokens: { ...preset.tokens },
                              }))
                            }
                            className={`w-full p-2.5 rounded-lg border text-left transition-colors ${
                              active
                                ? 'border-blue-600 bg-blue-50/60'
                                : 'border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-900">{preset.label}</span>
                              <div className="flex items-center gap-1">
                                <span
                                  className="w-3.5 h-3.5 rounded border border-slate-200"
                                  style={{ backgroundColor: preset.tokens.backgroundColor }}
                                />
                                <span
                                  className="w-3.5 h-3.5 rounded border border-slate-200"
                                  style={{ backgroundColor: preset.tokens.primaryColor }}
                                />
                                <span
                                  className="w-3.5 h-3.5 rounded border border-slate-200"
                                  style={{ backgroundColor: preset.tokens.accentColor }}
                                />
                              </div>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {preset.typographySummary}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="font-semibold text-slate-800">Color System</div>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          ['backgroundColor', 'Canvas'],
                          ['surfaceColor', 'Surface'],
                          ['contrastBgColor', 'Contrast Band'],
                          ['primaryColor', 'Primary CTA'],
                          ['accentColor', 'Accent'],
                          ['textColor', 'Body Text'],
                        ] as const
                      ).map(([field, label]) => (
                        <label
                          key={field}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200"
                        >
                          <span className="text-[11px] text-slate-700">{label}</span>
                          <input
                            type="color"
                            value={tk[field]}
                            onChange={(e) =>
                              commitEditorMutation((site) => ({
                                ...site,
                                designTokens: { ...site.designTokens, [field]: e.target.value },
                              }))
                            }
                            className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="font-semibold text-slate-800">Typography & Geometry</div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Display Heading Font
                      </label>
                      <select
                        value={tk.displayFont}
                        onChange={(e) =>
                          commitEditorMutation((site) => ({
                            ...site,
                            designTokens: { ...site.designTokens, displayFont: e.target.value },
                          }))
                        }
                        className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                      >
                        {DISPLAY_FONT_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Body Font
                      </label>
                      <select
                        value={tk.bodyFont}
                        onChange={(e) =>
                          commitEditorMutation((site) => ({
                            ...site,
                            designTokens: { ...site.designTokens, bodyFont: e.target.value },
                          }))
                        }
                        className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                      >
                        {BODY_FONT_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Corner Radius
                        </label>
                        <select
                          value={tk.radiusScale}
                          onChange={(e) =>
                            commitEditorMutation((site) => ({
                              ...site,
                              designTokens: {
                                ...site.designTokens,
                                radiusScale: e.target.value as DesignTokens['radiusScale'],
                              },
                            }))
                          }
                          className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                        >
                          <option value="sharp">Sharp (0px)</option>
                          <option value="refined">Refined (8px)</option>
                          <option value="soft">Soft (16px)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Header Style
                        </label>
                        <select
                          value={tk.headerStyle}
                          onChange={(e) =>
                            commitEditorMutation((site) => ({
                              ...site,
                              designTokens: {
                                ...site.designTokens,
                                headerStyle: e.target.value as DesignTokens['headerStyle'],
                              },
                            }))
                          }
                          className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                        >
                          <option value="editorial_top">Editorial Clean</option>
                          <option value="minimal_bar">Minimal Bar</option>
                          <option value="conversion_sticky">Sticky Contrast</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: SEO & CRM FORM */}
              {inspectorTab === 'seo' && (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Page Title
                    </label>
                    <input
                      type="text"
                      value={activeWebsitePage.title}
                      onChange={(e) =>
                        updateActivePage((pg) => ({ ...pg, title: e.target.value }))
                      }
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      URL Slug
                    </label>
                    <input
                      type="text"
                      disabled={activeWebsitePage.isHomePage}
                      value={activeWebsitePage.slug}
                      onChange={(e) =>
                        updateActivePage((pg) => ({
                          ...pg,
                          slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Attached CRM Lead Form
                    </label>
                    <select
                      value={activeWebsitePage.formId ? String(activeWebsitePage.formId) : ''}
                      onChange={(e) =>
                        updateActivePage((pg) => ({
                          ...pg,
                          formId: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs"
                    >
                      <option value="">Default Lead Capture Form</option>
                      {forms.map((fm) => (
                        <option key={fm.id} value={fm.id}>
                          {fm.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pt-2 border-t border-slate-100 space-y-2.5">
                    <div className="font-semibold text-slate-800">Search Engine & OpenGraph</div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Meta Title
                      </label>
                      <input
                        type="text"
                        value={activeWebsitePage.seo?.metaTitle || ''}
                        onChange={(e) =>
                          updateActivePage((pg) => ({
                            ...pg,
                            seo: { ...pg.seo, metaTitle: e.target.value },
                          }))
                        }
                        className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Meta Description
                      </label>
                      <textarea
                        rows={3}
                        value={activeWebsitePage.seo?.metaDescription || ''}
                        onChange={(e) =>
                          updateActivePage((pg) => ({
                            ...pg,
                            seo: { ...pg.seo, metaDescription: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 text-xs"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(activeWebsitePage.seo?.noIndex)}
                        onChange={(e) =>
                          updateActivePage((pg) => ({
                            ...pg,
                            seo: { ...pg.seo, noIndex: e.target.checked },
                          }))
                        }
                      />
                      <span>Hide this page from search engines (noindex)</span>
                    </label>
                    {activeWebsite.status === 'PUBLISHED' && (
                      <a
                        href={`/api/sites/public/websites/${activeOrg.slug}/${activeWebsite.slug}/sitemap.xml`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-blue-600 font-semibold hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>View Live XML Sitemap</span>
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: NAVIGATION, FOOTER & CUSTOM DOMAIN */}
              {inspectorTab === 'domain' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800">Header Navigation Links</div>
                    {activeWebsite.navigation.map((nav, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <input
                          type="text"
                          value={nav.label}
                          onChange={(e) => {
                            const next = [...activeWebsite.navigation];
                            next[idx] = { ...nav, label: e.target.value };
                            commitEditorMutation((site) => ({ ...site, navigation: next }));
                          }}
                          className="col-span-5 h-7 px-2 rounded border border-slate-300 text-xs"
                        />
                        <select
                          value={nav.slug}
                          onChange={(e) => {
                            const next = [...activeWebsite.navigation];
                            next[idx] = { ...nav, slug: e.target.value };
                            commitEditorMutation((site) => ({ ...site, navigation: next }));
                          }}
                          className="col-span-5 h-7 px-1.5 rounded border border-slate-300 text-xs bg-white"
                        >
                          {activeWebsite.pages.map((p) => (
                            <option key={p.id} value={p.slug}>
                              /{p.slug}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            commitEditorMutation((site) => ({
                              ...site,
                              navigation: site.navigation.filter((_, i) => i !== idx),
                            }))
                          }
                          className="col-span-2 p-1 text-slate-400 hover:text-red-600 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="font-semibold text-slate-800">Business Contact & Footer</div>
                    <input
                      type="text"
                      value={footer.phone || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          footerConfig: { ...site.footerConfig, phone: e.target.value },
                        }))
                      }
                      placeholder="Direct Phone"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                    <input
                      type="text"
                      value={footer.whatsappNumber || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          footerConfig: { ...site.footerConfig, whatsappNumber: e.target.value },
                        }))
                      }
                      placeholder="WhatsApp Number (optional, e.g. +15125550148)"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                    <input
                      type="email"
                      value={footer.email || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          footerConfig: { ...site.footerConfig, email: e.target.value },
                        }))
                      }
                      placeholder="Business Email"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                    <input
                      type="text"
                      value={footer.address || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          footerConfig: { ...site.footerConfig, address: e.target.value },
                        }))
                      }
                      placeholder="Street Address"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                    <input
                      type="text"
                      value={footer.businessHours || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          footerConfig: { ...site.footerConfig, businessHours: e.target.value },
                        }))
                      }
                      placeholder="Business Hours (e.g. Mon-Sat 8:00 AM - 6:00 PM)"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs"
                    />
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="font-semibold text-slate-800">Custom Domain & SSL</div>
                    <input
                      type="text"
                      value={activeWebsite.customDomain || ''}
                      onChange={(e) =>
                        commitEditorMutation((site) => ({
                          ...site,
                          customDomain: e.target.value,
                          sslStatus: e.target.value.trim() ? 'PENDING_DNS' : 'NONE',
                        }))
                      }
                      placeholder="www.yourbusiness.com"
                      className="w-full h-8 px-2.5 rounded-md border border-slate-300 text-xs font-mono"
                    />
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
                      <div>
                        SSL Status:{' '}
                        <strong className="text-slate-900">{activeWebsite.sslStatus}</strong>
                      </div>
                      {activeWebsite.customDomain ? (
                        <p>
                          Point a DNS <strong>CNAME</strong> record for{' '}
                          <span className="font-mono">{activeWebsite.customDomain}</span> to your
                          workspace host, then click Save Changes.
                        </p>
                      ) : (
                        <p>
                          Hosted live at{' '}
                          <span className="font-mono">
                            /site/{activeOrg.slug}/{activeWebsite.slug}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Image Studio Modal */}
        <ImageStudioModal
          open={imageModalOpen}
          websiteId={activeWebsite.id}
          curatedPhotos={curatedPhotos}
          clientMedia={clientMedia}
          onClose={() => {
            setImageModalOpen(false);
            setMediaTarget(null);
          }}
          onSelectMedia={handleSelectMediaForTarget}
          onMediaUploaded={loadStudio}
          onNotify={onNotify}
        />

        <MeetShowcaseModal
          open={meetModalOpen}
          orgSlug={activeOrg.slug}
          agencyName={activeOrg.name}
          websites={websites.map((w) => ({
            id: w.id,
            name: w.name,
            slug: w.slug,
            industry: w.industry,
            status: w.status,
            pagesCount: w.pages.length,
            businessId: w.businessId,
          }))}
          initialWebsiteId={meetWebsiteId ?? activeWebsite.id}
          onClose={() => setMeetModalOpen(false)}
          onNotify={onNotify}
        />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TOP LEVEL WORKSPACE (STUDIO GRID | SINGLE FUNNELS | CLIENT MEDIA)
  // -------------------------------------------------------------------------
  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Website Studio"
        subtitle="Design agency-grade multi-page local business websites across 15+ industries with 3 distinct concepts, visual editing, AI copy/layout editing, and CRM + Calendar booking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {studioMode === 'studio' && (
              <>
                <button
                  type="button"
                  disabled={seedingBenchmarks}
                  onClick={handleSeedBenchmarkWebsites}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shadow-xs disabled:opacity-60"
                >
                  <Layers className="w-3.5 h-3.5 text-slate-600" />
                  <span>{seedingBenchmarks ? 'Building Samples...' : 'Load 3 Sample Websites'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMeetWebsiteId(websites[0]?.id ?? null);
                    setMeetModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shadow-xs"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Client Video Call (Meet)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWizardOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shadow-xs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>New AI Website (3 Concepts)</span>
                </button>
              </>
            )}

            {studioMode === 'funnels' && (
              <>
                <button
                  type="button"
                  onClick={handleSeedTemplates}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shadow-xs"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  <span>Load Starter Funnels</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiModalOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap shadow-xs"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>AI Funnel Generator</span>
                </button>
                <button
                  type="button"
                  onClick={openNew}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>Custom Funnel</span>
                </button>
              </>
            )}

            {studioMode === 'media' && (
              <button
                type="button"
                onClick={() => setImageModalOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shadow-xs"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload & Crop Client Photo</span>
              </button>
            )}
          </div>
        }
      />

      {/* Mode Switcher Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setStudioMode('studio')}
          className={`pb-3 border-b-2 transition-colors ${
            studioMode === 'studio'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Multi-Page Website Studio ({websites.length})
        </button>
        <button
          type="button"
          onClick={() => setStudioMode('funnels')}
          className={`pb-3 border-b-2 transition-colors ${
            studioMode === 'funnels'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Single Landing Pages ({pages.length})
        </button>
        <button
          type="button"
          onClick={() => setStudioMode('media')}
          className={`pb-3 border-b-2 transition-colors ${
            studioMode === 'media'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Client Media Library ({clientMedia.length})
        </button>
      </div>

      {/* TAB A: MULTI-PAGE WEBSITE STUDIO */}
      {studioMode === 'studio' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Multi-Page Websites</div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {websites.length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Complete studio workspaces</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Published Live</div>
              <div className="mt-2 text-2xl font-bold font-mono text-emerald-700">
                {websites.filter((w) => w.status === 'PUBLISHED').length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">SEO & sitemap endpoints active</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Total Studio Pages</div>
              <div className="mt-2 text-2xl font-bold font-mono text-blue-600">
                {websites.reduce((sum, w) => sum + (w.pages?.length || 0), 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Home, Services, Projects, About, Contact</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Client Photography Assets</div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {clientMedia.length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Cropped & optimized uploads</div>
            </div>
          </div>

          {studioLoading ? (
            <SkeletonCards count={3} />
          ) : websites.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="Launch your first agency-grade local business website"
              description="Describe a business in natural language to review 3 distinct architectural design concepts, or load our 3 sample benchmark websites (Roofing, Dental, Home Renovation)."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setWizardOpen(true)}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Design With AI (3 Concepts)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSeedBenchmarkWebsites}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                  >
                    <span>Load 3 Sample Websites</span>
                  </button>
                </div>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {websites.map((site) => {
                const conceptMeta =
                  DESIGN_CONCEPT_PRESETS[site.designConcept as DesignConceptId] ||
                  DESIGN_CONCEPT_PRESETS.modern_minimal;
                const heroImg =
                  site.pages?.[0]?.sections?.find((s) => s.media?.url)?.media?.url ||
                  '/src/assets/images/home_services_exterior_1796890022002.jpg';

                return (
                  <div
                    key={site.id}
                    className="bg-white border border-slate-200/90 rounded-xl overflow-hidden flex flex-col justify-between shadow-xs hover:border-slate-300 transition-colors"
                  >
                    <div>
                      <div className="h-36 bg-slate-100 relative overflow-hidden border-b border-slate-100">
                        <img
                          src={heroImg}
                          alt={site.name}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-950/80 text-white text-[10px] font-medium">
                          {site.industry}
                        </div>
                        <div
                          className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded text-[10px] font-semibold ${
                            site.status === 'PUBLISHED'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white/95 text-slate-800'
                          }`}
                        >
                          {site.status}
                        </div>
                      </div>

                      <div className="p-5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-base font-semibold text-slate-900 truncate">
                            {site.name}
                          </h3>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className="w-3 h-3 rounded border border-slate-200"
                              style={{ backgroundColor: site.designTokens.backgroundColor }}
                            />
                            <span
                              className="w-3 h-3 rounded border border-slate-200"
                              style={{ backgroundColor: site.designTokens.primaryColor }}
                            />
                            <span
                              className="w-3 h-3 rounded border border-slate-200"
                              style={{ backgroundColor: site.designTokens.accentColor }}
                            />
                          </div>
                        </div>

                        <div className="text-xs text-slate-600">
                          {conceptMeta.label} · {site.pages.length} pages
                        </div>

                        <div className="text-[11px] font-mono text-slate-500 truncate pt-1 border-t border-slate-100">
                          /site/{activeOrg.slug}/{site.slug}
                        </div>
                      </div>
                    </div>

                    <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openWebsiteEditor(site)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Open Studio Editor</span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleWebsitePublish(site)}
                          className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {site.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                        </button>
                        {site.status === 'PUBLISHED' && (
                          <a
                            href={`/site/${activeOrg.slug}/${site.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            title="Open Live Website"
                            className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-blue-600"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMeetWebsiteId(site.id);
                            setMeetModalOpen(true);
                          }}
                          title="Present Website on Google Meet"
                          className="p-1.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        >
                          <Video className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => copyStudioPublicUrl(site.slug)}
                          title="Copy Live URL"
                          className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStudioWebsite(site.id, site.name)}
                          title="Delete Website"
                          className="p-1.5 rounded border border-slate-200 bg-white text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB B: PRESERVED SINGLE LANDING PAGES */}
      {studioMode === 'funnels' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Published Funnels</div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {pages.filter((p) => p.status === 'PUBLISHED').length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Active single-page funnels</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Total Page Impressions</div>
              <div className="mt-2 text-2xl font-bold font-mono text-blue-600">
                {pages.reduce((acc, p) => acc + (p.viewsCount || 0), 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Live visitor traffic recorded</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Active Forms Attached</div>
              <div className="mt-2 text-2xl font-bold font-mono text-emerald-600">
                {pages.filter((p) => p.formId !== null).length}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Auto-routes inquiries to CRM leads</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Conversion Architecture</div>
              <div className="mt-2 text-base font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>High-Trust Funnels</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Direct lead capture & FAQ flow</div>
            </div>
          </div>

          {loading ? (
            <SkeletonCards count={4} />
          ) : pages.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="No single landing pages built yet"
              description="Use the AI Funnel Generator or load starter funnels for single-offer ad campaigns."
              action={
                <button
                  type="button"
                  onClick={() => setAiModalOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Launch AI Funnel Generator</span>
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {pages.map((p) => {
                const hasReviews = p.sections.some((s) => s.type === 'reviews');
                const hasFaq = p.sections.some((s) => s.type === 'faq');
                const hasSteps = p.sections.some((s) => s.type === 'steps');
                return (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs hover:border-slate-300 transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-700">{p.industry}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            p.status === 'PUBLISHED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 leading-snug">
                        {p.title}
                      </h3>
                      <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {p.headline}
                      </p>
                      <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px] text-slate-500 font-mono">
                        <div className="truncate">
                          /{activeOrg.slug}/{p.slug}
                        </div>
                        <div className="flex items-center justify-between text-slate-400">
                          <span>{p.viewsCount} views</span>
                          <div className="flex items-center gap-1">
                            {hasReviews && <span title="Reviews Included">Reviews</span>}
                            {hasFaq && <span title="FAQ Included">FAQ</span>}
                            {hasSteps && <span title="Steps">Steps</span>}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewPage(p);
                          setPreviewAnswers({});
                          setPreviewSubmittedMsg('');
                          setExpandedFaqIndex(0);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview & Test
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyPublicLink(p.slug)}
                          title="Copy Public URL"
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title="Edit Page"
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p.id)}
                          title="Delete Page"
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB C: CLIENT MEDIA & PHOTOGRAPHY LIBRARY */}
      {studioMode === 'media' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Client-Uploaded Photography ({clientMedia.length})
            </h3>
            {clientMedia.length === 0 ? (
              <EmptyState
                icon={<ImageIcon className="w-5 h-5" />}
                title="No client project photographs uploaded yet"
                description="Upload real crew, storefront, clinic, or finished project photographs. Images are cropped and JPEG-optimized directly in-browser."
                action={
                  <button
                    type="button"
                    onClick={() => setImageModalOpen(true)}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload & Crop First Photo</span>
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {clientMedia.map((m) => (
                  <div
                    key={m.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
                  >
                    <img src={m.url} alt={m.altText} className="w-full h-40 object-cover" />
                    <div className="p-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {m.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {m.aspectRatio} · {m.width}x{m.height}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteClientMedia(m.id)}
                        className="p-1 text-slate-400 hover:text-red-600"
                        title="Delete Image"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Studio Architectural Asset Library ({curatedPhotos.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {curatedPhotos.map((p) => (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
                >
                  <img src={p.url} alt={p.alt} className="w-full h-44 object-cover" />
                  <div className="p-3 space-y-1">
                    <div className="text-xs font-semibold text-slate-900">{p.title}</div>
                    <div className="text-[11px] text-slate-500">
                      Best for: {p.industries.join(', ')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3-Concept AI Website Studio Wizard */}
      <ConceptWizardModal
        open={wizardOpen}
        businesses={studioBusinesses}
        defaultOrgName={activeOrg.name || ''}
        defaultCity={activeOrg.city || ''}
        defaultPhone={activeOrg.phone || ''}
        onClose={() => setWizardOpen(false)}
        onWebsiteCreated={async (created) => {
          await loadStudio();
          openWebsiteEditor(created);
        }}
        onNotify={onNotify}
      />

      {/* Image Studio Modal (Media Tab upload use case) */}
      {studioMode === 'media' && (
        <ImageStudioModal
          open={imageModalOpen}
          websiteId={null}
          curatedPhotos={curatedPhotos}
          clientMedia={clientMedia}
          onClose={() => setImageModalOpen(false)}
          onSelectMedia={() => setImageModalOpen(false)}
          onMediaUploaded={loadStudio}
          onNotify={onNotify}
        />
      )}

      {/* Existing AI Landing Page Designer Modal (Single Funnels) */}
      {aiModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl p-6 sm:p-7 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 uppercase tracking-wider mb-1">
                  <Zap className="w-3.5 h-3.5" />
                  AI Funnel Generator
                </div>
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Design High-Converting Single Landing Page
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAiModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAiGenerate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry / Niche
                  </label>
                  <select
                    value={aiForm.industry}
                    onChange={(e) => {
                      const ind = e.target.value as LocalIndustry;
                      const offers = PROVEN_OFFERS[ind] || [];
                      setAiForm((f) => ({
                        ...f,
                        industry: ind,
                        offer: offers[0] || f.offer,
                      }));
                    }}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="Roofing">Roofing & Storm Damage</option>
                    <option value="HVAC">Heating, Ventilation & AC</option>
                    <option value="Plumbing">Emergency Plumbing & Drains</option>
                    <option value="Electrical">Master Electrical & EV</option>
                    <option value="Dental">Cosmetic & Family Dental</option>
                    <option value="Landscaping">Luxury Landscape & Hardscape</option>
                    <option value="Solar">Residential Solar & Storage</option>
                    <option value="Painting">Interior & Exterior Painting</option>
                    <option value="Remodeling">Kitchen & Bath Remodeling</option>
                    <option value="Pest Control">Pest & Termite Defense</option>
                    <option value="Auto Repair">Master Mechanical Auto Repair</option>
                    <option value="Cleaning">Residential & Move-Out Cleaning</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Target City / Metro Area
                  </label>
                  <input
                    type="text"
                    required
                    value={aiForm.city}
                    onChange={(e) => setAiForm((f) => ({ ...f, city: e.target.value }))}
                    placeholder="e.g. Austin, TX"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Local Business Name
                  </label>
                  <input
                    type="text"
                    required
                    value={aiForm.businessName}
                    onChange={(e) => setAiForm((f) => ({ ...f, businessName: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Direct Phone Number
                  </label>
                  <input
                    type="text"
                    value={aiForm.phone}
                    onChange={(e) => setAiForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Primary Hook / Lead Offer
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(PROVEN_OFFERS[aiForm.industry] || []).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAiForm((f) => ({ ...f, offer: preset }))}
                      className={`text-[11px] px-2.5 py-1 rounded-md border text-left ${
                        aiForm.offer === preset
                          ? 'border-blue-600 bg-blue-50 text-blue-700 font-medium'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  value={aiForm.offer}
                  onChange={(e) => setAiForm((f) => ({ ...f, offer: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setAiModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{generating ? 'Generating Funnel...' : 'Generate & Publish Funnel'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Existing Manual Funnel Editor Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingId ? 'Edit Landing Page' : 'New Custom Landing Page'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Page Title
                  </label>
                  <input
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => {
                      const title = e.target.value;
                      setForm((f) => ({
                        ...f,
                        title,
                        slug:
                          editingId || f.slug
                            ? f.slug
                            : title
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-|-$/g, ''),
                      }));
                    }}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">URL Slug</label>
                  <input
                    type="text"
                    required
                    value={form.slug}
                    onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <input
                    type="text"
                    value={form.industry}
                    onChange={(e) => setForm((f) => ({ ...f, industry: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Attached Lead Form
                  </label>
                  <select
                    value={form.formId}
                    onChange={(e) => setForm((f) => ({ ...f, formId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">No embedded form</option>
                    {forms.map((fm) => (
                      <option key={fm.id} value={fm.id}>
                        {fm.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as 'DRAFT' | 'PUBLISHED' }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="PUBLISHED">Published</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Hero Headline
                </label>
                <input
                  type="text"
                  required
                  value={form.headline}
                  onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Subheadline
                </label>
                <textarea
                  rows={2}
                  value={form.subheadline}
                  onChange={(e) => setForm((f) => ({ ...f, subheadline: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    CTA Button Text
                  </label>
                  <input
                    type="text"
                    value={form.ctaLabel}
                    onChange={(e) => setForm((f) => ({ ...f, ctaLabel: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Display Phone
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Page'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Existing Single-Funnel Preview Modal */}
      {previewPage && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-start p-2 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-6xl bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-white shadow-xl mb-3 sticky top-0 z-30">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold">{previewPage.title}</span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-400 font-mono text-[11px]">
                /{activeOrg.slug}/{previewPage.slug}
              </span>
            </div>

            <div className="flex items-center gap-1 bg-slate-800/90 p-1 rounded-lg border border-slate-700/60">
              <button
                type="button"
                onClick={() => setPreviewDevice('desktop')}
                className={`p-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                  previewDevice === 'desktop' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Desktop</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('tablet')}
                className={`p-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                  previewDevice === 'tablet' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Tablet className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Tablet</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('mobile')}
                className={`p-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                  previewDevice === 'mobile' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Mobile</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyPublicLink(previewPage.slug)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Share Link</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewPage(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className={`w-full transition-all duration-300 mx-auto ${
              previewDevice === 'mobile'
                ? 'max-w-[400px] border-8 border-slate-900 rounded-[40px] shadow-2xl overflow-hidden'
                : previewDevice === 'tablet'
                  ? 'max-w-[800px] border-4 border-slate-800 rounded-2xl shadow-2xl overflow-hidden'
                  : 'max-w-6xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden'
            } bg-white`}
          >
            <div className="bg-[#FAFBFD] text-slate-900 font-sans antialiased">
              <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
                <div className="font-bold text-sm sm:text-base text-slate-900 truncate">
                  {previewPage.title.split('—')[0]?.trim() || previewPage.title}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {previewPage.phone && (
                    <a
                      href={`tel:${previewPage.phone}`}
                      className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-slate-700"
                    >
                      <Phone className="w-3.5 h-3.5 text-blue-600" />
                      <span>{previewPage.phone}</span>
                    </a>
                  )}
                  <a
                    href="#lead-form"
                    className="h-8 sm:h-9 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold flex items-center justify-center"
                  >
                    {previewPage.ctaLabel || 'Get Free Quote'}
                  </a>
                </div>
              </header>

              <section className="px-4 sm:px-8 py-12 bg-slate-900 text-white">
                <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                  <div className="lg:col-span-7 space-y-4">
                    <h1 className="text-2xl sm:text-4xl font-bold tracking-tight leading-tight">
                      {previewPage.headline}
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">
                      {previewPage.subheadline}
                    </p>
                    <div className="grid grid-cols-2 gap-2 pt-2 text-xs text-slate-200">
                      <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-lg p-2.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Transparent Written Scopes</span>
                      </div>
                      <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-lg p-2.5">
                        <Clock className="w-4 h-4 text-blue-400 shrink-0" />
                        <span>Same-Day Local Dispatch</span>
                      </div>
                      <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-lg p-2.5">
                        <Award className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Dedicated Project Lead</span>
                      </div>
                      <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-lg p-2.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Direct CRM Follow-Up</span>
                      </div>
                    </div>
                  </div>

                  <div
                    id="lead-form"
                    className="lg:col-span-5 bg-white text-slate-900 rounded-2xl p-5 sm:p-6 shadow-2xl border border-slate-200"
                  >
                    <h3 className="text-base font-bold text-slate-900 text-center pb-3 border-b border-slate-100">
                      {previewPage.ctaLabel || 'Get Your Free Estimate'}
                    </h3>
                    {!attachedForm ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        Attach a CRM form to capture inquiries directly into your sales pipeline.
                      </div>
                    ) : previewSubmittedMsg ? (
                      <div className="py-8 text-center space-y-3">
                        <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                        <p className="text-xs text-slate-600">{previewSubmittedMsg}</p>
                        <button
                          type="button"
                          onClick={() => setPreviewSubmittedMsg('')}
                          className="text-xs font-semibold text-blue-600"
                        >
                          Submit Another Inquiry
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={handlePreviewSubmit} className="space-y-3 pt-3">
                        {attachedForm.fields.map((field) => (
                          <div key={field.name}>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              {field.label} {field.required ? '*' : ''}
                            </label>
                            <input
                              type={field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : 'text'}
                              required={field.required}
                              value={previewAnswers[field.name] || ''}
                              onChange={(e) =>
                                setPreviewAnswers((a) => ({ ...a, [field.name]: e.target.value }))
                              }
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
                            />
                          </div>
                        ))}
                        <button
                          type="submit"
                          disabled={submittingPreview}
                          className="w-full h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                        >
                          {submittingPreview ? 'Routing...' : attachedForm.submitLabel}
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              </section>

              {previewPage.sections
                .filter((s) => s.type === 'faq')
                .map((faqSec, sIdx) => (
                  <section key={sIdx} className="bg-slate-50 py-10 px-4 sm:px-8 border-t border-slate-200">
                    <div className="max-w-3xl mx-auto space-y-3">
                      <h2 className="text-xl font-bold text-slate-900 text-center">
                        {faqSec.heading}
                      </h2>
                      {(faqSec.items || []).map((faqItem, idx) => {
                        const [q, a] = faqItem.includes('—') ? faqItem.split('—') : [faqItem, ''];
                        const open = expandedFaqIndex === idx;
                        return (
                          <div key={idx} className="bg-white border border-slate-200 rounded-xl">
                            <button
                              type="button"
                              onClick={() => setExpandedFaqIndex(open ? null : idx)}
                              className="w-full px-4 py-3 text-left text-xs font-semibold flex items-center justify-between"
                            >
                              <span>{q}</span>
                              <ChevronDown className={`w-4 h-4 ${open ? 'rotate-180' : ''}`} />
                            </button>
                            {open && a && (
                              <div className="px-4 pb-3 text-xs text-slate-600">{a}</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}

              <footer className="bg-slate-950 text-slate-400 py-6 px-4 text-center text-xs">
                <div className="inline-flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5" />
                  <span>
                    &copy; {new Date().getFullYear()} {activeOrg.name}
                  </span>
                </div>
              </footer>
            </div>
          </div>
        </div>
      )}

      <MeetShowcaseModal
        open={meetModalOpen}
        orgSlug={activeOrg.slug}
        agencyName={activeOrg.name}
        websites={websites.map((w) => ({
          id: w.id,
          name: w.name,
          slug: w.slug,
          industry: w.industry,
          status: w.status,
          pagesCount: w.pages.length,
          businessId: w.businessId,
        }))}
        initialWebsiteId={meetWebsiteId}
        onClose={() => setMeetModalOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
