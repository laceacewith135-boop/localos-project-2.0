export interface ProspectCandidate {
  placeId: string;
  name: string;
  address: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  businessStatus?: string;
  types?: string[];
  rebuildingRecommended: boolean;
  gbpOptimizationRecommended: boolean;
  opportunityReason: string;
}

export async function searchProspectsViaGoogleMaps(params: {
  query: string;
  location?: string;
  maxResults?: number;
  apiKey?: string;
}): Promise<{ ok: true; query: string; prospects: ProspectCandidate[]; rawCount: number } | { ok: false; error: string }> {
  const apiKey =
    params.apiKey?.trim() ||
    process.env['VITE_GOOGLE_MAPS_API_KEY']?.trim() ||
    process.env['GOOGLE_MAPS_API_KEY']?.trim();

  if (!apiKey) {
    return {
      ok: false,
      error: 'Google Maps API key is not configured. Please enable Google Maps in integration settings or provide VITE_GOOGLE_MAPS_API_KEY.',
    };
  }

  const textQuery = params.location ? `${params.query} in ${params.location}` : params.query;
  const maxResultCount = Math.min(20, Math.max(1, params.maxResults || 10));

  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.websiteUri,places.businessStatus,places.types',
      },
      body: JSON.stringify({
        textQuery,
        maxResultCount,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Google Maps Places API returned HTTP ${res.status}: ${errText.slice(0, 200) || 'Search failed'}`,
      };
    }

    const payload = (await res.json()) as {
      places?: Array<{
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        rating?: number;
        userRatingCount?: number;
        websiteUri?: string;
        businessStatus?: string;
        types?: string[];
      }>;
    };

    const rawPlaces = payload.places || [];
    const prospects: ProspectCandidate[] = rawPlaces.map((p) => {
      const name = p.displayName?.text || 'Local Business';
      const address = p.formattedAddress || 'Address unavailable';
      const websiteUri = p.websiteUri?.trim() || '';
      const rating = p.rating;
      const reviewCount = p.userRatingCount || 0;

      const rebuildingRecommended = !websiteUri || websiteUri.includes('facebook.com') || websiteUri.includes('yelp.com');
      const gbpOptimizationRecommended = !rating || rating < 4.2 || reviewCount < 15;

      let opportunityReason = 'Good local candidate for digital expansion.';
      if (rebuildingRecommended && gbpOptimizationRecommended) {
        opportunityReason = 'High priority: Missing or non-custom website & low/no Google reviews (GBP optimization needed).';
      } else if (rebuildingRecommended) {
        opportunityReason = 'Website rebuilding opportunity: Lacks dedicated professional domain website.';
      } else if (gbpOptimizationRecommended) {
        opportunityReason = 'GBP optimization opportunity: Low rating or few reviews on Google Business Profile.';
      }

      return {
        placeId: p.id || '',
        name,
        address,
        rating,
        userRatingCount: reviewCount,
        websiteUri: websiteUri || undefined,
        businessStatus: p.businessStatus || 'OPERATIONAL',
        types: p.types || [],
        rebuildingRecommended,
        gbpOptimizationRecommended,
        opportunityReason,
      };
    });

    return {
      ok: true,
      query: textQuery,
      prospects,
      rawCount: prospects.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to query Google Maps Places API: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}
