import { useCallback, useEffect, useState } from 'react';
import type { WebsitePageRecord, WebsiteRecord } from '../../types/website-studio';
import {
  type OpenCalendarSlot,
  type PublicFormDefinition,
  SiteRenderer,
} from './SiteRenderer';

interface PublicWebsitePayload {
  organizationName: string;
  orgSlug: string;
  website: WebsiteRecord;
  pages: Array<Pick<WebsitePageRecord, 'id' | 'pageType' | 'title' | 'slug' | 'isHomePage'>>;
  activePage: WebsitePageRecord;
  form: PublicFormDefinition | null;
  openSlots: OpenCalendarSlot[];
}

export function PublicWebsitePage({
  orgSlug,
  siteSlug,
  initialPageSlug,
}: {
  orgSlug: string;
  siteSlug: string;
  initialPageSlug?: string;
}) {
  const [pageSlug, setPageSlug] = useState(initialPageSlug || '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<PublicWebsitePayload | null>(null);

  const loadPage = useCallback(
    async (slugToLoad: string) => {
      setLoading(true);
      setError('');
      try {
        const qs = slugToLoad ? `?page=${encodeURIComponent(slugToLoad)}` : '';
        const res = await fetch(`/api/sites/public/websites/${orgSlug}/${siteSlug}${qs}`);
        const json = (await res.json()) as PublicWebsitePayload & { error?: string };
        if (!res.ok) throw new Error(json.error || 'Website not found.');
        setPayload(json);
        if (json.activePage?.seo?.metaTitle) {
          document.title = json.activePage.seo.metaTitle;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load website.');
      } finally {
        setLoading(false);
      }
    },
    [orgSlug, siteSlug],
  );

  useEffect(() => {
    loadPage(pageSlug);
  }, [loadPage, pageSlug]);

  if (loading && !payload) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-500">
        Loading website...
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-2">
          <h1 className="text-base font-semibold text-slate-900">Website Unavailable</h1>
          <p className="text-xs text-slate-600">{error || 'This website has not been published yet.'}</p>
        </div>
      </div>
    );
  }

  return (
    <SiteRenderer
      website={payload.website}
      pages={payload.pages}
      activePage={payload.activePage}
      attachedForm={payload.form}
      openSlots={payload.openSlots}
      orgSlug={payload.orgSlug}
      onSelectPage={(nextSlug) => {
        setPageSlug(nextSlug);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    />
  );
}
