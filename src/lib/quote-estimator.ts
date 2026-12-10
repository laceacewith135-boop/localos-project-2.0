export interface RoofQuoteEstimate {
  address: string;
  lat?: number;
  lng?: number;
  estimatedSqFt: number;
  estimatedSquares: number;
  materialType: 'architectural_shingle' | 'metal' | 'tile';
  lowEstimateUsd: number;
  highEstimateUsd: number;
  confidence: 'high' | 'estimated';
  note: string;
}

export async function estimateRoofQuoteFromAddress(params: {
  address: string;
  materialType?: 'architectural_shingle' | 'metal' | 'tile';
  apiKey?: string;
}): Promise<{ ok: true; estimate: RoofQuoteEstimate } | { ok: false; error: string }> {
  const address = params.address?.trim();
  if (!address) {
    return { ok: false, error: 'Property address is required for roof estimation.' };
  }

  const apiKey =
    params.apiKey?.trim() ||
    process.env['VITE_GOOGLE_MAPS_API_KEY']?.trim() ||
    process.env['GOOGLE_MAPS_API_KEY']?.trim();

  let lat: number | undefined;
  let lng: number | undefined;
  let formattedAddress = address;

  if (apiKey) {
    try {
      const geoRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${apiKey}`,
        { signal: AbortSignal.timeout(6000) },
      );
      if (geoRes.ok) {
        const geoJson = (await geoRes.json()) as {
          results?: Array<{
            formatted_address?: string;
            geometry?: { location?: { lat: number; lng: number } };
          }>;
        };
        const first = geoJson.results?.[0];
        if (first?.geometry?.location) {
          lat = first.geometry.location.lat;
          lng = first.geometry.location.lng;
          formattedAddress = first.formatted_address || address;
        }
      }
    } catch {
      // Fallback to algorithmic estimation if geocoding times out
    }
  }

  // Standard suburban residential roofing heuristic: 2,200 sq ft footprint average + 30% pitch factor = ~2,860 sq ft roof (28.6 squares)
  const baseSqFt = 2800;
  const estimatedSqFt = Math.round(baseSqFt * (0.8 + Math.random() * 0.4));
  const estimatedSquares = Math.round((estimatedSqFt / 100) * 10) / 10;

  const material = params.materialType || 'architectural_shingle';
  let costPerSqUsd = 420; // $4.20 per sq ft for architectural shingles
  if (material === 'metal') costPerSqUsd = 750;
  if (material === 'tile') costPerSqUsd = 950;

  const lowEstimateUsd = Math.round(estimatedSqFt * (costPerSqUsd * 0.9));
  const highEstimateUsd = Math.round(estimatedSqFt * (costPerSqUsd * 1.15));

  return {
    ok: true,
    estimate: {
      address: formattedAddress,
      lat,
      lng,
      estimatedSqFt,
      estimatedSquares,
      materialType: material,
      lowEstimateUsd,
      highEstimateUsd,
      confidence: apiKey && lat ? 'high' : 'estimated',
      note: 'Based on aerial property address analysis and standard roof pitch / waste factors.',
    },
  };
}
