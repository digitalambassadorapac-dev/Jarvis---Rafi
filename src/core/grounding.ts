import type { SearchSource } from './types.ts';

export interface RawGroundingChunk {
  web?: {
    uri?: string;
    title?: string;
  };
}

export interface RawGroundingMetadata {
  webSearchQueries?: string[];
  groundingChunks?: RawGroundingChunk[];
}

export function extractSafeHttpUrl(rawUri: string | undefined): URL | null {
  if (!rawUri || typeof rawUri !== 'string') return null;
  try {
    const parsed = new URL(rawUri.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function formatDomainFromUrl(url: URL): string {
  return url.hostname.replace(/^www\./i, '');
}

/**
 * Extracts validated, deduplicated web search sources and queries from Gemini
 * groundingMetadata payloads.
 */
export function extractGroundingSources(
  metadata: RawGroundingMetadata | undefined | null,
  now: number = Date.now(),
): { sources: SearchSource[]; queries: string[] } {
  if (!metadata) {
    return { sources: [], queries: [] };
  }

  const queries = Array.isArray(metadata.webSearchQueries)
    ? metadata.webSearchQueries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map((q) => q.trim())
    : [];

  const primaryQuery = queries[0];
  const seen = new Set<string>();
  const sources: SearchSource[] = [];

  for (const chunk of metadata.groundingChunks ?? []) {
    const parsed = extractSafeHttpUrl(chunk?.web?.uri);
    if (!parsed) continue;
    const canonical = parsed.toString();
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const domain = formatDomainFromUrl(parsed);
    const rawTitle = chunk?.web?.title?.trim();
    sources.push({
      uri: canonical,
      title: rawTitle && rawTitle.length > 0 ? rawTitle : domain,
      domain,
      timestamp: now,
      query: primaryQuery,
    });
  }

  return { sources, queries };
}
