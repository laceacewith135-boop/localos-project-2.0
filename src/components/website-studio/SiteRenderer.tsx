import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  GripVertical,
  Image as ImageIcon,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Phone,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type {
  DesignTokens,
  StudioSection,
  WebsiteFooterConfig,
  WebsiteNavItem,
  WebsitePageRecord,
  WebsiteRecord,
} from '../../types/website-studio';

export interface PublicFormDefinition {
  id: number;
  name: string;
  submitLabel: string;
  thankYouMessage: string;
  fields: Array<{
    name: string;
    label: string;
    type: 'text' | 'email' | 'phone' | 'textarea' | 'select';
    required: boolean;
    options?: string[];
  }>;
}

export interface OpenCalendarSlot {
  startsAt: string;
  endsAt: string;
  label: string;
}

interface SiteRendererProps {
  website: Pick<
    WebsiteRecord,
    'name' | 'slug' | 'industry' | 'designTokens' | 'navigation' | 'footerConfig'
  >;
  pages: Array<Pick<WebsitePageRecord, 'id' | 'title' | 'slug' | 'isHomePage' | 'pageType'>>;
  activePage: Pick<WebsitePageRecord, 'id' | 'title' | 'slug' | 'sections' | 'formId'>;
  attachedForm?: PublicFormDefinition | null;
  openSlots?: OpenCalendarSlot[];
  orgSlug?: string;
  deviceViewport?: 'desktop' | 'tablet' | 'mobile';
  editable?: boolean;
  selectedSectionId?: string | null;
  onSelectPage?: (slug: string) => void;
  onSelectSection?: (sectionId: string) => void;
  onUpdateSectionInline?: (sectionId: string, patch: Partial<StudioSection>) => void;
  onReorderSections?: (fromIndex: number, toIndex: number) => void;
  onDuplicateSection?: (sectionId: string) => void;
  onDeleteSection?: (sectionId: string) => void;
  onRequestMediaPick?: (sectionId: string, galleryIndex?: number) => void;
}

const FALLBACK_IMAGE = '/src/assets/images/home_services_exterior_1796890022002.jpg';

function resolveRadiusClass(scale: DesignTokens['radiusScale']): string {
  if (scale === 'sharp') return 'rounded-none';
  if (scale === 'soft') return 'rounded-2xl';
  return 'rounded-lg';
}

function resolvePaddingClass(
  sectionSpacing: StudioSection['spacing'],
  globalScale: DesignTokens['spacingScale'],
): string {
  const mode = sectionSpacing || globalScale || 'balanced';
  if (mode === 'compact') return 'py-10 px-6 md:px-10';
  if (mode === 'airy') return 'py-20 md:py-24 px-6 md:px-12';
  return 'py-14 md:py-16 px-6 md:px-10';
}

function buildButtonStyle(tokens: DesignTokens, variant: 'primary' | 'secondary' | 'contrast') {
  const radius =
    tokens.buttonStyle === 'pill_clean'
      ? '9999px'
      : tokens.radiusScale === 'sharp'
        ? '0px'
        : tokens.radiusScale === 'soft'
          ? '12px'
          : '8px';

  if (variant === 'secondary') {
    return {
      borderRadius: radius,
      border: `1px solid ${tokens.borderColor}`,
      color: tokens.textColor,
      backgroundColor: 'transparent',
    };
  }
  if (variant === 'contrast') {
    return {
      borderRadius: radius,
      backgroundColor: tokens.accentColor,
      color: '#FFFFFF',
    };
  }
  if (tokens.buttonStyle === 'editorial_underline') {
    return {
      borderRadius: '0px',
      backgroundColor: tokens.primaryColor,
      color: '#FFFFFF',
    };
  }
  return {
    borderRadius: radius,
    backgroundColor: tokens.primaryColor,
    color: '#FFFFFF',
  };
}

export function SiteRenderer({
  website,
  pages,
  activePage,
  attachedForm,
  openSlots = [],
  orgSlug,
  deviceViewport = 'desktop',
  editable = false,
  selectedSectionId = null,
  onSelectPage,
  onSelectSection,
  onUpdateSectionInline,
  onReorderSections,
  onDuplicateSection,
  onDeleteSection,
  onRequestMediaPick,
}: SiteRendererProps) {
  const tokens = website.designTokens;
  const footer: WebsiteFooterConfig = website.footerConfig;
  const radiusCls = resolveRadiusClass(tokens.radiusScale);
  const isCompactViewport = deviceViewport === 'mobile';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);

  // Interactive Conversion Form state
  const [formAnswers, setFormAnswers] = useState<Record<string, string>>({});
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [formSubmittedMessage, setFormSubmittedMessage] = useState('');
  const [formError, setFormError] = useState('');

  // Interactive Appointment Booking state
  const [bookingTab, setBookingTab] = useState<'quote' | 'appointment'>('quote');
  const [selectedSlot, setSelectedSlot] = useState<string>(openSlots[0]?.startsAt || '');
  const [bookName, setBookName] = useState('');
  const [bookEmail, setBookEmail] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [bookNotes, setBookNotes] = useState('');
  const [bookSubmitting, setBookSubmitting] = useState(false);
  const [bookConfirmation, setBookConfirmation] = useState('');
  const [bookError, setBookError] = useState('');

  const navItems: WebsiteNavItem[] =
    website.navigation && website.navigation.length > 0
      ? website.navigation
      : pages.map((p) => ({ label: p.title, slug: p.slug }));

  const navLinks = navItems.filter((n) => !n.isCta).slice(0, 5);
  const navCta = navItems.find((n) => n.isCta) || {
    label: 'Request Estimate',
    slug: 'contact',
    isCta: true,
  };

  function handleNavigatePage(slug: string) {
    setMobileMenuOpen(false);
    if (onSelectPage) {
      onSelectPage(slug);
      return;
    }
    const el = document.getElementById('quote-form');
    if (slug === 'contact' && el && !orgSlug) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!attachedForm?.id) {
      setFormSubmittedMessage(
        'Preview verified — attach an active Lead Form in Page Settings to store submissions in CRM.',
      );
      return;
    }
    setFormSubmitting(true);
    try {
      const res = await fetch(`/api/sites/public/forms/${attachedForm.id}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answers: formAnswers,
          sourceSlug: `${website.slug}/${activePage.slug}`,
        }),
      });
      const json = (await res.json()) as { error?: string; thankYouMessage?: string };
      if (!res.ok) throw new Error(json.error || 'Submission failed.');
      setFormSubmittedMessage(
        json.thankYouMessage || 'Thank you! Your request has been sent to our desk.',
      );
      setFormAnswers({});
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not send form.');
    } finally {
      setFormSubmitting(false);
    }
  }

  async function handleBookingSubmit(e: FormEvent) {
    e.preventDefault();
    setBookError('');
    if (!orgSlug) {
      setBookConfirmation(
        'Preview booking verified — publish the site to activate live CRM & Calendar booking.',
      );
      return;
    }
    const slotToUse = selectedSlot || openSlots[0]?.startsAt || new Date(Date.now() + 86_400_000).toISOString();
    setBookSubmitting(true);
    try {
      const res = await fetch(`/api/sites/public/websites/${orgSlug}/${website.slug}/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: bookName,
          email: bookEmail,
          phone: bookPhone,
          startsAt: slotToUse,
          appointmentType: `${website.industry} Consultation`,
          notes: bookNotes,
          pageSlug: activePage.slug,
        }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || 'Booking failed.');
      setBookConfirmation(json.message || 'Appointment reserved!');
      setBookName('');
      setBookEmail('');
      setBookPhone('');
      setBookNotes('');
    } catch (err) {
      setBookError(err instanceof Error ? err.message : 'Could not book slot.');
    } finally {
      setBookSubmitting(false);
    }
  }

  const cleanPhoneHref = footer.phone
    ? `tel:${footer.phone.replace(/[^+\d]/g, '')}`
    : undefined;
  const whatsappHref = footer.whatsappNumber
    ? `https://wa.me/${footer.whatsappNumber.replace(/[^\d]/g, '')}`
    : undefined;

  function renderLeadOrBookingCard(darkSurface: boolean) {
    const cardBg = darkSurface ? 'rgba(255,255,255,0.06)' : tokens.surfaceColor;
    const cardBorder = darkSurface ? 'rgba(255,255,255,0.16)' : tokens.borderColor;
    const headingClr = darkSurface ? tokens.contrastTextColor : tokens.textColor;
    const subClr = darkSurface ? 'rgba(255,255,255,0.72)' : tokens.mutedTextColor;
    const inputStyle = {
      backgroundColor: darkSurface ? 'rgba(255,255,255,0.09)' : '#FFFFFF',
      borderColor: darkSurface ? 'rgba(255,255,255,0.2)' : tokens.borderColor,
      color: darkSurface ? '#FFFFFF' : tokens.textColor,
    };

    const formFields = attachedForm?.fields?.length
      ? attachedForm.fields
      : [
          { name: 'full_name', label: 'Full Name', type: 'text' as const, required: true },
          { name: 'phone', label: 'Phone Number', type: 'phone' as const, required: true },
          { name: 'email', label: 'Email Address', type: 'email' as const, required: true },
          {
            name: 'project_details',
            label: 'Project Notes',
            type: 'textarea' as const,
            required: false,
          },
        ];

    return (
      <div
        className={`p-6 md:p-7 border ${radiusCls}`}
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div
          className="flex items-center gap-1 p-1 mb-5 border text-xs font-medium"
          style={{
            borderColor: cardBorder,
            borderRadius: tokens.radiusScale === 'sharp' ? '0px' : '8px',
          }}
        >
          <button
            type="button"
            onClick={() => setBookingTab('quote')}
            className="flex-1 py-2 px-3 text-center whitespace-nowrap transition-colors"
            style={{
              backgroundColor:
                bookingTab === 'quote'
                  ? darkSurface
                    ? '#FFFFFF'
                    : tokens.primaryColor
                  : 'transparent',
              color:
                bookingTab === 'quote'
                  ? darkSurface
                    ? '#0F172A'
                    : '#FFFFFF'
                  : subClr,
              borderRadius: tokens.radiusScale === 'sharp' ? '0px' : '6px',
            }}
          >
            Request Written Quote
          </button>
          <button
            type="button"
            onClick={() => setBookingTab('appointment')}
            className="flex-1 py-2 px-3 text-center whitespace-nowrap transition-colors flex items-center justify-center gap-1.5"
            style={{
              backgroundColor:
                bookingTab === 'appointment'
                  ? darkSurface
                    ? '#FFFFFF'
                    : tokens.primaryColor
                  : 'transparent',
              color:
                bookingTab === 'appointment'
                  ? darkSurface
                    ? '#0F172A'
                    : '#FFFFFF'
                  : subClr,
              borderRadius: tokens.radiusScale === 'sharp' ? '0px' : '6px',
            }}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Book Time Slot</span>
          </button>
        </div>

        {bookingTab === 'quote' ? (
          formSubmittedMessage ? (
            <div className="py-8 text-center space-y-3">
              <div
                className="w-10 h-10 mx-auto flex items-center justify-center rounded-full"
                style={{ backgroundColor: tokens.accentColor, color: '#FFFFFF' }}
              >
                <Check className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium" style={{ color: headingClr }}>
                {formSubmittedMessage}
              </p>
              <button
                type="button"
                onClick={() => setFormSubmittedMessage('')}
                className="text-xs underline"
                style={{ color: subClr }}
              >
                Submit another request
              </button>
            </div>
          ) : (
            <form onSubmit={handleFormSubmit} className="space-y-3.5">
              {formError && (
                <div className="text-xs text-red-500 font-medium">{formError}</div>
              )}
              {formFields.map((field) => (
                <div key={field.name}>
                  <label
                    className="block text-xs font-medium mb-1"
                    style={{ color: headingClr }}
                  >
                    {field.label} {field.required ? '*' : ''}
                  </label>
                  {field.type === 'textarea' ? (
                    <textarea
                      rows={3}
                      required={field.required}
                      value={formAnswers[field.name] || ''}
                      onChange={(e) =>
                        setFormAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      className={`w-full px-3 py-2 text-xs border focus:outline-none ${radiusCls}`}
                      style={inputStyle}
                    />
                  ) : field.type === 'select' ? (
                    <select
                      required={field.required}
                      value={formAnswers[field.name] || ''}
                      onChange={(e) =>
                        setFormAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      className={`w-full h-10 px-3 text-xs border focus:outline-none ${radiusCls}`}
                      style={inputStyle}
                    >
                      <option value="">Select...</option>
                      {(field.options || []).map((opt) => (
                        <option key={opt} value={opt} style={{ color: '#0F172A' }}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={
                        field.type === 'email'
                          ? 'email'
                          : field.type === 'phone'
                            ? 'tel'
                            : 'text'
                      }
                      required={field.required}
                      value={formAnswers[field.name] || ''}
                      onChange={(e) =>
                        setFormAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      className={`w-full h-10 px-3 text-xs border focus:outline-none ${radiusCls}`}
                      style={inputStyle}
                    />
                  )}
                </div>
              ))}
              <button
                type="submit"
                disabled={formSubmitting}
                className="w-full h-11 text-xs font-semibold tracking-wide transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
                style={buildButtonStyle(tokens, darkSurface ? 'contrast' : 'primary')}
              >
                {formSubmitting
                  ? 'Sending Request...'
                  : attachedForm?.submitLabel || 'Request Written Estimate'}
              </button>
            </form>
          )
        ) : bookConfirmation ? (
          <div className="py-8 text-center space-y-3">
            <div
              className="w-10 h-10 mx-auto flex items-center justify-center rounded-full"
              style={{ backgroundColor: tokens.accentColor, color: '#FFFFFF' }}
            >
              <Check className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium" style={{ color: headingClr }}>
              {bookConfirmation}
            </p>
            <button
              type="button"
              onClick={() => setBookConfirmation('')}
              className="text-xs underline"
              style={{ color: subClr }}
            >
              Book another consultation
            </button>
          </div>
        ) : (
          <form onSubmit={handleBookingSubmit} className="space-y-3">
            {bookError && <div className="text-xs text-red-500 font-medium">{bookError}</div>}
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: headingClr }}>
                Select Available Window
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(openSlots.length > 0
                  ? openSlots.slice(0, 4)
                  : [
                      {
                        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
                        endsAt: new Date(Date.now() + 88_200_000).toISOString(),
                        label: 'Tomorrow · 10:00 AM',
                      },
                      {
                        startsAt: new Date(Date.now() + 93_600_000).toISOString(),
                        endsAt: new Date(Date.now() + 95_400_000).toISOString(),
                        label: 'Tomorrow · 2:00 PM',
                      },
                    ]
                ).map((slot) => {
                  const active = (selectedSlot || openSlots[0]?.startsAt) === slot.startsAt;
                  return (
                    <button
                      key={slot.startsAt}
                      type="button"
                      onClick={() => setSelectedSlot(slot.startsAt)}
                      className={`px-3 py-2 text-left text-[11px] font-medium border transition-colors ${radiusCls}`}
                      style={{
                        borderColor: active ? tokens.accentColor : cardBorder,
                        backgroundColor: active
                          ? darkSurface
                            ? 'rgba(255,255,255,0.14)'
                            : '#FFFFFF'
                          : 'transparent',
                        color: headingClr,
                      }}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder="Full Name *"
                value={bookName}
                onChange={(e) => setBookName(e.target.value)}
                className={`h-9 px-3 text-xs border focus:outline-none ${radiusCls}`}
                style={inputStyle}
              />
              <input
                type="tel"
                required
                placeholder="Phone *"
                value={bookPhone}
                onChange={(e) => setBookPhone(e.target.value)}
                className={`h-9 px-3 text-xs border focus:outline-none ${radiusCls}`}
                style={inputStyle}
              />
            </div>
            <input
              type="email"
              required
              placeholder="Email Address *"
              value={bookEmail}
              onChange={(e) => setBookEmail(e.target.value)}
              className={`w-full h-9 px-3 text-xs border focus:outline-none ${radiusCls}`}
              style={inputStyle}
            />
            <input
              type="text"
              placeholder="Address or project summary"
              value={bookNotes}
              onChange={(e) => setBookNotes(e.target.value)}
              className={`w-full h-9 px-3 text-xs border focus:outline-none ${radiusCls}`}
              style={inputStyle}
            />
            <button
              type="submit"
              disabled={bookSubmitting}
              className="w-full h-11 text-xs font-semibold tracking-wide transition-opacity hover:opacity-90 cursor-pointer"
              style={buildButtonStyle(tokens, darkSurface ? 'contrast' : 'primary')}
            >
              {bookSubmitting ? 'Reserving Slot...' : 'Confirm Consultation Window'}
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div
      className="w-full min-h-full selection:bg-slate-900 selection:text-white"
      style={{
        backgroundColor: tokens.backgroundColor,
        color: tokens.textColor,
        fontFamily: tokens.bodyFont,
      }}
    >
      {/* Header Architecture (Top Bar Contract: Brand + <=5 Links + 1 Primary CTA) */}
      <header
        className={`${tokens.headerStyle === 'conversion_sticky' ? 'sticky top-0 z-30' : 'relative z-20'} border-b`}
        style={{
          backgroundColor:
            tokens.headerStyle === 'conversion_sticky'
              ? tokens.contrastBgColor
              : tokens.backgroundColor,
          color:
            tokens.headerStyle === 'conversion_sticky'
              ? tokens.contrastTextColor
              : tokens.textColor,
          borderColor:
            tokens.headerStyle === 'conversion_sticky'
              ? 'rgba(255,255,255,0.12)'
              : tokens.borderColor,
        }}
      >
        <div className="max-w-[1220px] mx-auto px-6 h-16 md:h-20 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => handleNavigatePage('home')}
            className="text-left font-bold tracking-tight text-base md:text-lg whitespace-nowrap shrink-0 cursor-pointer"
            style={{ fontFamily: tokens.displayFont }}
          >
            {website.name}
          </button>

          {!isCompactViewport && (
            <nav className="hidden md:flex items-center gap-7">
              {navLinks.map((item) => {
                const isActive = activePage.slug === item.slug;
                return (
                  <button
                    key={`${item.slug}-${item.label}`}
                    type="button"
                    onClick={() => handleNavigatePage(item.slug)}
                    className="text-xs font-medium tracking-wide whitespace-nowrap transition-opacity hover:opacity-75 cursor-pointer"
                    style={{
                      opacity: isActive ? 1 : 0.78,
                      borderBottom: isActive
                        ? `1.5px solid ${tokens.accentColor}`
                        : '1.5px solid transparent',
                      paddingBottom: '2px',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {!isCompactViewport && cleanPhoneHref && tokens.headerStyle === 'conversion_sticky' && (
              <a
                href={cleanPhoneHref}
                className="hidden lg:inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap tabular-nums hover:opacity-80"
              >
                <Phone className="w-3.5 h-3.5" style={{ color: tokens.accentColor }} />
                <span>{footer.phone}</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => handleNavigatePage(navCta.slug)}
              className={`${isCompactViewport ? 'hidden' : 'hidden sm:inline-flex'} items-center gap-1.5 px-4 h-10 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 cursor-pointer`}
              style={
                tokens.headerStyle === 'conversion_sticky'
                  ? buildButtonStyle(tokens, 'contrast')
                  : buildButtonStyle(tokens, 'primary')
              }
            >
              <span>{navCta.label}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle site menu"
              className={`${isCompactViewport ? 'inline-flex' : 'inline-flex md:hidden'} p-2 border`}
              style={{
                borderColor:
                  tokens.headerStyle === 'conversion_sticky'
                    ? 'rgba(255,255,255,0.2)'
                    : tokens.borderColor,
              }}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div
            className="px-6 py-4 border-t space-y-2.5"
            style={{
              backgroundColor: tokens.backgroundColor,
              color: tokens.textColor,
              borderColor: tokens.borderColor,
            }}
          >
            {pages.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleNavigatePage(p.slug)}
                className="block w-full text-left py-2 text-sm font-medium border-b"
                style={{ borderColor: tokens.borderColor }}
              >
                {p.title}
              </button>
            ))}
            <div className="pt-2 flex flex-wrap gap-2">
              {cleanPhoneHref && (
                <a
                  href={cleanPhoneHref}
                  className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold border"
                  style={{ borderColor: tokens.borderColor }}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>{footer.phone}</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => handleNavigatePage('contact')}
                className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold"
                style={buildButtonStyle(tokens, 'primary')}
              >
                <span>{navCta.label}</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Sections Loop */}
      <main>
        {activePage.sections.map((section, idx) => {
          const isContrast = section.tone === 'contrast';
          const isSurface = section.tone === 'surface';
          const sectionBg = isContrast
            ? tokens.contrastBgColor
            : isSurface
              ? tokens.surfaceColor
              : tokens.backgroundColor;
          const sectionText = isContrast ? tokens.contrastTextColor : tokens.textColor;
          const sectionMuted = isContrast ? 'rgba(255,255,255,0.72)' : tokens.mutedTextColor;
          const sectionBorder = isContrast ? 'rgba(255,255,255,0.14)' : tokens.borderColor;
          const isSelected = editable && selectedSectionId === section.id;

          return (
            <section
              key={section.id}
              id={section.type === 'lead_form' || section.type === 'appointment' ? 'quote-form' : section.type}
              draggable={editable}
              onDragStart={() => setDragIndex(idx)}
              onDragOver={(e) => {
                if (editable) e.preventDefault();
              }}
              onDrop={() => {
                if (editable && dragIndex !== null && dragIndex !== idx && onReorderSections) {
                  onReorderSections(dragIndex, idx);
                }
                setDragIndex(null);
              }}
              onClick={() => {
                if (editable && onSelectSection) onSelectSection(section.id);
              }}
              className={`relative border-b transition-shadow ${resolvePaddingClass(section.spacing, tokens.spacingScale)} ${
                editable ? 'cursor-pointer hover:ring-1 hover:ring-blue-400/70' : ''
              } ${isSelected ? 'ring-2 ring-blue-600 ring-inset' : ''}`}
              style={{
                backgroundColor: sectionBg,
                color: sectionText,
                borderColor: sectionBorder,
              }}
            >
              {/* Visual Editor Micro-Controls */}
              {editable && (
                <div
                  className={`absolute top-2.5 right-3 z-20 flex items-center gap-1 bg-slate-900/95 text-white px-2 py-1 rounded-md shadow-md text-[11px] ${
                    isSelected ? 'opacity-100' : 'opacity-0 hover:opacity-100'
                  } transition-opacity`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="cursor-grab text-slate-400 px-0.5" title="Drag to reorder">
                    <GripVertical className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-mono uppercase tracking-wider text-[10px] text-slate-300 px-1">
                    {section.type}
                  </span>
                  {idx > 0 && onReorderSections && (
                    <button
                      type="button"
                      onClick={() => onReorderSections(idx, idx - 1)}
                      title="Move Up"
                      className="p-1 hover:bg-slate-700 rounded"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                  )}
                  {idx < activePage.sections.length - 1 && onReorderSections && (
                    <button
                      type="button"
                      onClick={() => onReorderSections(idx, idx + 1)}
                      title="Move Down"
                      className="p-1 hover:bg-slate-700 rounded"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  )}
                  {(section.media || section.type === 'hero' || section.type === 'about') &&
                    onRequestMediaPick && (
                      <button
                        type="button"
                        onClick={() => onRequestMediaPick(section.id)}
                        title="Change Photo"
                        className="p-1 hover:bg-slate-700 rounded text-blue-300"
                      >
                        <ImageIcon className="w-3 h-3" />
                      </button>
                    )}
                  {onDuplicateSection && (
                    <button
                      type="button"
                      onClick={() => onDuplicateSection(section.id)}
                      title="Duplicate Section"
                      className="p-1 hover:bg-slate-700 rounded"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  )}
                  {onDeleteSection && activePage.sections.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteSection(section.id)}
                      title="Delete Section"
                      className="p-1 hover:bg-red-600 rounded text-red-300 hover:text-white"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              <div className="max-w-[1220px] mx-auto">
                {/* 1. HERO SECTION */}
                {section.type === 'hero' && (
                  <div
                    className={
                      section.layout === 'centered_minimal'
                        ? 'max-w-4xl mx-auto text-center space-y-8'
                        : `grid grid-cols-1 ${isCompactViewport ? '' : 'lg:grid-cols-12'} gap-10 lg:gap-12 items-center`
                    }
                  >
                    <div
                      className={
                        section.layout === 'centered_minimal'
                          ? 'space-y-5'
                          : `${isCompactViewport ? '' : section.layout === 'bold_capture' && section.showFormWidget ? 'lg:col-span-7' : 'lg:col-span-6'} space-y-5`
                      }
                    >
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: isContrast ? tokens.accentColor : tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h1
                        contentEditable={editable}
                        suppressContentEditableWarning
                        onBlur={(e) =>
                          editable &&
                          onUpdateSectionInline?.(section.id, {
                            heading: e.currentTarget.textContent || section.heading,
                          })
                        }
                        className="font-semibold tracking-tight leading-[1.08]"
                        style={{
                          fontFamily: tokens.displayFont,
                          fontSize:
                            tokens.conceptId === 'luxury_editorial'
                              ? isCompactViewport
                                ? '2rem'
                                : 'clamp(2.3rem, 4.2vw, 3.6rem)'
                              : isCompactViewport
                                ? '1.9rem'
                                : 'clamp(2.1rem, 3.6vw, 3.1rem)',
                          textWrap: 'balance',
                        }}
                      >
                        {section.heading}
                      </h1>
                      {section.subheading && (
                        <p
                          contentEditable={editable}
                          suppressContentEditableWarning
                          onBlur={(e) =>
                            editable &&
                            onUpdateSectionInline?.(section.id, {
                              subheading: e.currentTarget.textContent || section.subheading,
                            })
                          }
                          className={`text-base leading-relaxed ${
                            section.layout === 'centered_minimal' ? 'max-w-2xl mx-auto' : 'max-w-xl'
                          }`}
                          style={{ color: sectionMuted }}
                        >
                          {section.subheading}
                        </p>
                      )}

                      <div
                        className={`pt-2 flex flex-wrap items-center gap-3.5 ${
                          section.layout === 'centered_minimal' ? 'justify-center' : ''
                        }`}
                      >
                        {section.ctaLabel && (
                          <button
                            type="button"
                            onClick={() => {
                              const q = document.getElementById('quote-form');
                              if (q) q.scrollIntoView({ behavior: 'smooth' });
                              else handleNavigatePage('contact');
                            }}
                            className="inline-flex items-center gap-2 px-6 h-12 text-xs font-semibold tracking-wide transition-opacity hover:opacity-90 cursor-pointer"
                            style={buildButtonStyle(tokens, isContrast ? 'contrast' : 'primary')}
                          >
                            <span>{section.ctaLabel}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {cleanPhoneHref ? (
                          <a
                            href={cleanPhoneHref}
                            className="inline-flex items-center gap-2 px-5 h-12 text-xs font-semibold tabular-nums transition-opacity hover:opacity-80"
                            style={buildButtonStyle(tokens, 'secondary')}
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>Call {footer.phone}</span>
                          </a>
                        ) : (
                          section.secondaryCtaLabel && (
                            <button
                              type="button"
                              onClick={() => handleNavigatePage('services')}
                              className="inline-flex items-center gap-2 px-5 h-12 text-xs font-semibold cursor-pointer"
                              style={buildButtonStyle(tokens, 'secondary')}
                            >
                              <span>{section.secondaryCtaLabel}</span>
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {section.layout === 'bold_capture' && section.showFormWidget ? (
                      <div className={isCompactViewport ? '' : 'lg:col-span-5'}>
                        {renderLeadOrBookingCard(isContrast)}
                      </div>
                    ) : (
                      section.media && (
                        <div
                          className={
                            section.layout === 'centered_minimal'
                              ? 'w-full'
                              : isCompactViewport
                                ? ''
                                : 'lg:col-span-6'
                          }
                        >
                          <div
                            className={`overflow-hidden border ${radiusCls} relative group`}
                            style={{ borderColor: sectionBorder }}
                          >
                            <img
                              src={section.media.url}
                              alt={section.media.alt}
                              onError={(e) => {
                                e.currentTarget.src = FALLBACK_IMAGE;
                              }}
                              className="w-full h-72 md:h-[420px] object-cover block"
                            />
                            {section.media.caption && (
                              <div
                                className="px-4 py-2 text-[11px] border-t flex items-center justify-between gap-2"
                                style={{
                                  backgroundColor: isContrast
                                    ? 'rgba(0,0,0,0.45)'
                                    : tokens.surfaceColor,
                                  borderColor: sectionBorder,
                                  color: sectionMuted,
                                }}
                              >
                                <span className="truncate">{section.media.caption}</span>
                                {editable && onRequestMediaPick && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onRequestMediaPick(section.id);
                                    }}
                                    className="text-blue-600 font-semibold whitespace-nowrap hover:underline"
                                  >
                                    Replace Photo
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                )}

                {/* 2. TRUST / STANDARDS RIBBON */}
                {section.type === 'trust_bar' && section.stats && (
                  <div
                    className={`grid ${
                      isCompactViewport ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4'
                    } gap-6`}
                  >
                    {section.stats.map((st, sIdx) => (
                      <div
                        key={`${st.value}-${sIdx}`}
                        className="pl-4 border-l"
                        style={{ borderColor: tokens.accentColor }}
                      >
                        <div
                          className="text-lg md:text-xl font-bold tracking-tight tabular-nums"
                          style={{ fontFamily: tokens.displayFont }}
                        >
                          {st.value}
                        </div>
                        <div className="text-xs mt-1" style={{ color: sectionMuted }}>
                          {st.label}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 3. SERVICES / FEATURES (Distinct layouts: numbered_list vs bento_asymmetric vs grid_cards) */}
                {(section.type === 'services' || section.type === 'features') && (
                  <div className="space-y-10">
                    <div className="max-w-2xl space-y-3">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        contentEditable={editable}
                        suppressContentEditableWarning
                        onBlur={(e) =>
                          editable &&
                          onUpdateSectionInline?.(section.id, {
                            heading: e.currentTarget.textContent || section.heading,
                          })
                        }
                        className="text-2xl md:text-4xl font-semibold tracking-tight leading-tight"
                        style={{ fontFamily: tokens.displayFont, textWrap: 'balance' }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-sm md:text-base leading-relaxed" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}
                    </div>

                    {section.layout === 'numbered_list' ? (
                      <div className="divide-y border-y" style={{ borderColor: sectionBorder }}>
                        {(section.items || []).map((item, i) => (
                          <div
                            key={`${item.title}-${i}`}
                            className={`py-7 grid ${
                              isCompactViewport ? 'grid-cols-1 gap-3' : 'grid-cols-1 md:grid-cols-12 gap-6'
                            } items-baseline`}
                          >
                            <div
                              className="md:col-span-2 text-xs font-mono uppercase tracking-widest"
                              style={{ color: tokens.accentColor }}
                            >
                              0{i + 1} {item.tag ? `· ${item.tag}` : ''}
                            </div>
                            <div className="md:col-span-4">
                              <h3
                                className="text-lg font-semibold"
                                style={{ fontFamily: tokens.displayFont }}
                              >
                                {item.title}
                              </h3>
                            </div>
                            <div className="md:col-span-6 text-sm leading-relaxed" style={{ color: sectionMuted }}>
                              {item.description}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : section.layout === 'bento_asymmetric' ? (
                      <div
                        className={`grid ${
                          isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12'
                        } gap-5`}
                      >
                        {(section.items || []).map((item, i) => {
                          const spanClass =
                            !isCompactViewport && (i === 0 || i === 3)
                              ? 'md:col-span-7'
                              : !isCompactViewport
                                ? 'md:col-span-5'
                                : '';
                          return (
                            <div
                              key={`${item.title}-${i}`}
                              className={`${spanClass} p-6 md:p-7 border flex flex-col justify-between gap-4 ${radiusCls}`}
                              style={{
                                backgroundColor:
                                  i === 0 ? tokens.surfaceColor : tokens.backgroundColor,
                                borderColor: sectionBorder,
                              }}
                            >
                              <div className="space-y-2.5">
                                {item.tag && (
                                  <div
                                    className="text-[11px] font-semibold uppercase tracking-widest"
                                    style={{ color: tokens.accentColor }}
                                  >
                                    {item.tag}
                                  </div>
                                )}
                                <h3
                                  className="text-lg md:text-xl font-semibold leading-snug"
                                  style={{ fontFamily: tokens.displayFont }}
                                >
                                  {item.title}
                                </h3>
                                <p className="text-sm leading-relaxed" style={{ color: sectionMuted }}>
                                  {item.description}
                                </p>
                              </div>
                              {item.ctaLabel && (
                                <button
                                  type="button"
                                  onClick={() => handleNavigatePage('contact')}
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold hover:opacity-75 cursor-pointer self-start"
                                  style={{ color: tokens.primaryColor }}
                                >
                                  <span>{item.ctaLabel}</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        className={`grid ${
                          isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'
                        } gap-6`}
                      >
                        {(section.items || []).map((item, i) => (
                          <div
                            key={`${item.title}-${i}`}
                            className={`p-6 border space-y-3 ${radiusCls}`}
                            style={{ backgroundColor: tokens.surfaceColor, borderColor: sectionBorder }}
                          >
                            {item.tag && (
                              <div
                                className="text-[11px] font-semibold uppercase tracking-widest"
                                style={{ color: tokens.accentColor }}
                              >
                                {item.tag}
                              </div>
                            )}
                            <h3
                              className="text-lg font-semibold"
                              style={{ fontFamily: tokens.displayFont }}
                            >
                              {item.title}
                            </h3>
                            <p className="text-sm leading-relaxed" style={{ color: sectionMuted }}>
                              {item.description}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 4. GALLERY / PROJECT ARCHITECTURE */}
                {section.type === 'gallery' && (
                  <div className="space-y-8">
                    <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                      <div className="max-w-2xl space-y-2">
                        {section.eyebrow && (
                          <div
                            className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                            style={{ color: tokens.accentColor }}
                          >
                            {section.eyebrow}
                          </div>
                        )}
                        <h2
                          className="text-2xl md:text-4xl font-semibold tracking-tight"
                          style={{ fontFamily: tokens.displayFont, textWrap: 'balance' }}
                        >
                          {section.heading}
                        </h2>
                        {section.subheading && (
                          <p className="text-sm" style={{ color: sectionMuted }}>
                            {section.subheading}
                          </p>
                        )}
                      </div>
                    </div>

                    <div
                      className={`grid ${
                        isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12'
                      } gap-5`}
                    >
                      {(section.gallery || []).map((photo, gIdx) => (
                        <div
                          key={`${photo.url}-${gIdx}`}
                          className={`${
                            !isCompactViewport && (gIdx === 0 || gIdx === 3)
                              ? 'md:col-span-7'
                              : !isCompactViewport
                                ? 'md:col-span-5'
                                : ''
                          } overflow-hidden border group relative ${radiusCls}`}
                          style={{ borderColor: sectionBorder, backgroundColor: tokens.backgroundColor }}
                        >
                          <img
                            src={photo.url}
                            alt={photo.alt}
                            onError={(e) => {
                              e.currentTarget.src = FALLBACK_IMAGE;
                            }}
                            className="w-full h-64 md:h-72 object-cover block"
                          />
                          <div
                            className="px-4 py-2.5 text-xs border-t flex items-center justify-between gap-2"
                            style={{ borderColor: sectionBorder, color: sectionMuted }}
                          >
                            <span className="truncate">{photo.caption || photo.alt}</span>
                            {editable && onRequestMediaPick && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRequestMediaPick(section.id, gIdx);
                                }}
                                className="text-blue-600 font-semibold whitespace-nowrap hover:underline"
                              >
                                Replace
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 5. STEPS / PROCESS */}
                {section.type === 'steps' && (
                  <div className="space-y-8">
                    <div className="max-w-2xl space-y-2">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-4xl font-semibold tracking-tight"
                        style={{ fontFamily: tokens.displayFont, textWrap: 'balance' }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-sm" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}
                    </div>
                    <div
                      className={`grid ${
                        isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-4'
                      } gap-6`}
                    >
                      {(section.items || []).map((step, sIdx) => (
                        <div
                          key={`${step.title}-${sIdx}`}
                          className="pt-4 border-t space-y-2"
                          style={{ borderColor: sectionBorder }}
                        >
                          <h3
                            className="text-base font-semibold"
                            style={{ fontFamily: tokens.displayFont }}
                          >
                            {step.title}
                          </h3>
                          <p className="text-xs leading-relaxed" style={{ color: sectionMuted }}>
                            {step.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. PRICING / SERVICE PACKAGES */}
                {section.type === 'pricing' && (
                  <div className="space-y-8">
                    <div className="max-w-2xl space-y-2">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-4xl font-semibold tracking-tight"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-sm" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}
                    </div>
                    <div
                      className={`grid ${
                        isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3'
                      } gap-5`}
                    >
                      {(section.pricingTiers || []).map((tier, tIdx) => (
                        <div
                          key={`${tier.name}-${tIdx}`}
                          className={`p-6 border flex flex-col justify-between gap-6 ${radiusCls}`}
                          style={{
                            borderColor: tier.featured ? tokens.accentColor : sectionBorder,
                            backgroundColor: tier.featured
                              ? tokens.backgroundColor
                              : tokens.surfaceColor,
                          }}
                        >
                          <div className="space-y-3">
                            <div className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: tokens.accentColor }}>
                              {tier.audience}
                            </div>
                            <h3
                              className="text-xl font-semibold"
                              style={{ fontFamily: tokens.displayFont }}
                            >
                              {tier.name}
                            </h3>
                            <div className="flex items-baseline gap-2">
                              <span className="text-2xl font-bold tabular-nums">{tier.priceLabel}</span>
                              <span className="text-xs" style={{ color: sectionMuted }}>
                                {tier.cadence}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed" style={{ color: sectionMuted }}>
                              {tier.summary}
                            </p>
                            <ul className="space-y-2 pt-2 border-t text-xs" style={{ borderColor: sectionBorder }}>
                              {tier.limits.map((lim) => (
                                <li key={lim} className="flex items-start gap-2">
                                  <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: tokens.accentColor }} />
                                  <span>{lim}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleNavigatePage('contact')}
                            className="w-full h-10 text-xs font-semibold cursor-pointer"
                            style={buildButtonStyle(tokens, tier.featured ? 'primary' : 'secondary')}
                          >
                            {tier.ctaLabel}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 7. TESTIMONIALS (Verified Reviews or Honest Placeholder Slots) */}
                {section.type === 'testimonials' && (
                  <div className="space-y-8">
                    <div className="max-w-2xl space-y-2">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-4xl font-semibold tracking-tight"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-sm" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}
                    </div>
                    <div
                      className={`grid ${
                        isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'
                      } gap-6`}
                    >
                      {(section.testimonials || []).map((t, idxT) => (
                        <blockquote
                          key={`${t.authorName}-${idxT}`}
                          className={`p-6 md:p-7 border space-y-4 ${radiusCls} ${
                            t.isPlaceholder ? 'border-dashed' : ''
                          }`}
                          style={{
                            borderColor: sectionBorder,
                            backgroundColor: tokens.backgroundColor,
                          }}
                        >
                          <p
                            className="text-base leading-relaxed italic"
                            style={{ fontFamily: tokens.displayFont }}
                          >
                            "{t.quote}"
                          </p>
                          <footer className="text-xs">
                            <div className="font-semibold">{t.authorName}</div>
                            <div style={{ color: sectionMuted }}>{t.authorContext}</div>
                          </footer>
                        </blockquote>
                      ))}
                    </div>
                  </div>
                )}

                {/* 8. FAQ ACCORDION */}
                {section.type === 'faq' && (
                  <div className="max-w-3xl mx-auto space-y-6">
                    <div className="space-y-2 text-center">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-3xl font-semibold tracking-tight"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                    </div>
                    <div className="divide-y border-y" style={{ borderColor: sectionBorder }}>
                      {(section.faqs || []).map((faq, fIdx) => {
                        const isOpen = expandedFaq === fIdx;
                        return (
                          <div key={`${faq.question}-${fIdx}`} className="py-4">
                            <button
                              type="button"
                              onClick={() => setExpandedFaq(isOpen ? null : fIdx)}
                              className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold cursor-pointer"
                            >
                              <span>{faq.question}</span>
                              <ChevronDown
                                className={`w-4 h-4 shrink-0 transition-transform ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {isOpen && (
                              <p className="mt-2.5 text-sm leading-relaxed" style={{ color: sectionMuted }}>
                                {faq.answer}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 9. ABOUT / EDITORIAL SPLIT */}
                {section.type === 'about' && (
                  <div
                    className={`grid ${
                      isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
                    } gap-10 items-center`}
                  >
                    <div className={`${isCompactViewport ? '' : 'lg:col-span-6'} space-y-4`}>
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-4xl font-semibold tracking-tight leading-tight"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                      <p className="text-sm md:text-base leading-relaxed" style={{ color: sectionMuted }}>
                        {section.body}
                      </p>
                      {section.ctaLabel && (
                        <button
                          type="button"
                          onClick={() => handleNavigatePage('contact')}
                          className="inline-flex items-center gap-2 px-5 h-11 text-xs font-semibold cursor-pointer"
                          style={buildButtonStyle(tokens, 'primary')}
                        >
                          <span>{section.ctaLabel}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {section.media && (
                      <div className={isCompactViewport ? '' : 'lg:col-span-6'}>
                        <div className={`overflow-hidden border ${radiusCls}`} style={{ borderColor: sectionBorder }}>
                          <img
                            src={section.media.url}
                            alt={section.media.alt}
                            onError={(e) => {
                              e.currentTarget.src = FALLBACK_IMAGE;
                            }}
                            className="w-full h-72 md:h-96 object-cover block"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 10. SERVICE AREAS */}
                {section.type === 'service_areas' && (
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="space-y-1.5 max-w-xl">
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-xl md:text-2xl font-semibold"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-xs" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium">
                      {(section.areas || footer.serviceAreas || []).map((area) => (
                        <span key={area} className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5" style={{ color: tokens.accentColor }} />
                          <span>{area}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* 11. LEAD FORM & APPOINTMENT CONVERSION HUB */}
                {(section.type === 'lead_form' || section.type === 'appointment') && (
                  <div
                    className={`grid ${
                      isCompactViewport ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
                    } gap-10 items-start`}
                  >
                    <div className={`${isCompactViewport ? '' : 'lg:col-span-5'} space-y-5`}>
                      {section.eyebrow && (
                        <div
                          className="text-[11px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: tokens.accentColor }}
                        >
                          {section.eyebrow}
                        </div>
                      )}
                      <h2
                        className="text-2xl md:text-4xl font-semibold tracking-tight leading-tight"
                        style={{ fontFamily: tokens.displayFont, textWrap: 'balance' }}
                      >
                        {section.heading}
                      </h2>
                      {section.subheading && (
                        <p className="text-sm leading-relaxed" style={{ color: sectionMuted }}>
                          {section.subheading}
                        </p>
                      )}

                      <div className="space-y-2.5 pt-2 text-xs">
                        {cleanPhoneHref && (
                          <a
                            href={cleanPhoneHref}
                            className="flex items-center gap-2.5 font-semibold hover:opacity-80"
                          >
                            <Phone className="w-4 h-4" style={{ color: tokens.accentColor }} />
                            <span>Direct Line: {footer.phone}</span>
                          </a>
                        )}
                        {whatsappHref && (
                          <a
                            href={whatsappHref}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-2.5 font-semibold hover:opacity-80"
                          >
                            <MessageCircle className="w-4 h-4" style={{ color: tokens.accentColor }} />
                            <span>Message on WhatsApp</span>
                          </a>
                        )}
                        {footer.email && (
                          <a
                            href={`mailto:${footer.email}`}
                            className="flex items-center gap-2.5 hover:opacity-80"
                          >
                            <Mail className="w-4 h-4" style={{ color: tokens.accentColor }} />
                            <span>{footer.email}</span>
                          </a>
                        )}
                      </div>

                      {section.areas && section.areas.length > 0 && (
                        <div className="pt-4 border-t text-xs" style={{ borderColor: sectionBorder }}>
                          <div className="font-semibold mb-1.5">Primary Service Areas</div>
                          <div style={{ color: sectionMuted }}>{section.areas.join(' · ')}</div>
                        </div>
                      )}
                    </div>

                    <div className={isCompactViewport ? '' : 'lg:col-span-7'}>
                      {renderLeadOrBookingCard(isContrast)}
                    </div>
                  </div>
                )}

                {/* 12. STANDALONE CTA BAND */}
                {(section.type === 'cta' || section.type === 'blog_posts') && (
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="space-y-2 max-w-2xl">
                      <h2
                        className="text-2xl md:text-3xl font-semibold tracking-tight"
                        style={{ fontFamily: tokens.displayFont }}
                      >
                        {section.heading}
                      </h2>
                      {section.body && (
                        <p className="text-sm" style={{ color: sectionMuted }}>
                          {section.body}
                        </p>
                      )}
                    </div>
                    {section.ctaLabel && (
                      <button
                        type="button"
                        onClick={() => handleNavigatePage('contact')}
                        className="inline-flex items-center gap-2 px-6 h-12 text-xs font-semibold shrink-0 cursor-pointer"
                        style={buildButtonStyle(tokens, isContrast ? 'contrast' : 'primary')}
                      >
                        <span>{section.ctaLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </main>

      {/* Footer Architecture */}
      <footer
        className="border-t py-12 px-6"
        style={{
          backgroundColor:
            tokens.footerStyle === 'architectural'
              ? tokens.contrastBgColor
              : tokens.surfaceColor,
          color:
            tokens.footerStyle === 'architectural'
              ? tokens.contrastTextColor
              : tokens.textColor,
          borderColor: tokens.borderColor,
        }}
      >
        <div className="max-w-[1220px] mx-auto grid grid-cols-1 md:grid-cols-12 gap-8">
          <div className="md:col-span-5 space-y-3">
            <div className="text-lg font-bold" style={{ fontFamily: tokens.displayFont }}>
              {website.name}
            </div>
            <p className="text-xs leading-relaxed opacity-75 max-w-sm">{footer.tagline}</p>
            <div className="text-xs space-y-1 opacity-80 pt-1">
              {footer.address && <div>{footer.address}</div>}
              {footer.phone && <div>{footer.phone}</div>}
              {footer.businessHours && <div>{footer.businessHours}</div>}
            </div>
          </div>

          <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6 text-xs">
            <div>
              <div className="font-semibold uppercase tracking-wider text-[11px] mb-3 opacity-70">
                Pages
              </div>
              <ul className="space-y-2">
                {pages.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => handleNavigatePage(p.slug)}
                      className="hover:underline text-left opacity-85 cursor-pointer"
                    >
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {(footer.columns || []).slice(1, 2).map((col) => (
              <div key={col.heading}>
                <div className="font-semibold uppercase tracking-wider text-[11px] mb-3 opacity-70">
                  {col.heading}
                </div>
                <ul className="space-y-2">
                  {col.links.map((lnk) => (
                    <li key={lnk.label}>
                      <button
                        type="button"
                        onClick={() => handleNavigatePage(lnk.slug)}
                        className="hover:underline text-left opacity-85 cursor-pointer"
                      >
                        {lnk.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            <div>
              <div className="font-semibold uppercase tracking-wider text-[11px] mb-3 opacity-70">
                Service Area
              </div>
              <ul className="space-y-1.5 opacity-80">
                {(footer.serviceAreas || []).slice(0, 5).map((area) => (
                  <li key={area}>{area}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="max-w-[1220px] mx-auto mt-10 pt-6 border-t border-current/15 flex flex-wrap items-center justify-between gap-4 text-[11px] opacity-70">
          <span>
            &copy; {new Date().getFullYear()} {footer.copyrightText || website.name}
          </span>
          {orgSlug && (
            <a
              href={`/api/sites/public/websites/${orgSlug}/${website.slug}/sitemap.xml`}
              target="_blank"
              rel="noreferrer"
              className="hover:underline"
            >
              XML Sitemap
            </a>
          )}
        </div>
      </footer>
    </div>
  );
}
