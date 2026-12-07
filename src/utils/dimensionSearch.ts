import { normalizeGameName, parseDimensionsFromText } from '../data/boardGameDatabase';

export interface GeekdoBoxDimensions {
  width: number;
  height: number;
  depth: number;
  editionName: string;
}

/**
 * Selects the best realistic retail box dimensions from BGG Geekdo `boardgameversion` items.
 * Converts inches to cm rounded to 1 decimal place.
 * Prefers English/Italian/Multilingual standard editions over mini/promo/deluxe unless requested.
 */
export function selectBestGeekdoVersionDimensions(
  items: any[],
  queryName: string = ''
): GeekdoBoxDimensions | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  const toCm = (inches: string | number) =>
    Math.round(parseFloat(String(inches)) * 2.54 * 10) / 10;

  const qLower = queryName.toLowerCase();
  const wantsSpecialVariant =
    /travel|compact|mini|pocket|deluxe|collector|big box|mega|giant|duel/i.test(qLower);

  const candidates: Array<GeekdoBoxDimensions & { score: number }> = [];

  for (const item of items) {
    const rawW = parseFloat(String(item?.width ?? '0'));
    const rawL = parseFloat(String(item?.length ?? '0'));
    const rawD = parseFloat(String(item?.depth ?? '0'));

    if (!(rawW > 0.5 && rawL > 0.5 && rawD > 0.2)) continue;

    const w = toCm(rawW);
    const h = toCm(rawL);
    const d = toCm(rawD);

    const sorted = [w, h, d].sort((a, b) => a - b);
    if (sorted[0] < 0.8 || sorted[1] < 3.0 || sorted[2] > 120) continue;

    const edName = String(item?.name || '');
    const edLower = edName.toLowerCase();
    let score = 0;

    if (/\b(english|italian|italiano|multilingual|international)\b/i.test(edLower)) {
      score += 15;
    } else if (/\b(french|german|spanish|first|retail|standard)\b/i.test(edLower)) {
      score += 8;
    }

    if (
      !wantsSpecialVariant &&
      /\b(travel|compact|mini|pocket|deluxe|collector|big box|mega|giant|kickstarter|all-in|promo)\b/i.test(
        edLower
      )
    ) {
      score -= 12;
    }

    candidates.push({
      width: w,
      height: h,
      depth: d,
      editionName: edName || 'Edizione BGG',
      score,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    width: best.width,
    height: best.height,
    depth: best.depth,
    editionName: best.editionName,
  };
}

/**
 * Ranks Wikidata wbsearchentities results to prioritize board/card/tabletop games
 * over unrelated songs, albums, films, or cities with the same title.
 */
export function scoreWikidataCandidates(
  candidates: any[],
  targetName: string
): Array<{ id: string; label: string; description: string; score: number }> {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const targetNorm = normalizeGameName(targetName);
  const targetWords = targetNorm.split(' ').filter((w) => w.length > 1);

  return candidates
    .filter((c) => c && c.id)
    .map((c) => {
      const label = String(c.label || c.display?.label?.value || '');
      const desc = String(c.description || c.display?.description?.value || '');
      const labelNorm = normalizeGameName(label);
      const descLower = desc.toLowerCase();

      let score = 0;

      if (labelNorm === targetNorm) {
        score += 30;
      } else if (labelNorm.startsWith(targetNorm) || targetNorm.startsWith(labelNorm)) {
        score += 18;
      } else if (targetWords.length > 0 && targetWords.every((w) => labelNorm.includes(w))) {
        score += 12;
      }

      if (
        /board\s*game|card\s*game|tabletop|strategy\s*game|dice\s*game|party\s*game|gioco\s*da\s*tavolo|gioco\s*di\s*carte|brettspiel|jeu\s*de\s*soci/i.test(
          descLower
        )
      ) {
        score += 40;
      } else if (/\bgame\b|\bgioco\b|\bspiel\b|\bjeu\b/i.test(descLower) && !/video\s*game/i.test(descLower)) {
        score += 15;
      }

      if (
        /video\s*game|film|movie|album|song|band|singer|actor|actress|sculpture|airline|street|motorcycle|television|episode|novel|book/i.test(
          descLower
        )
      ) {
        score -= 40;
      }

      return {
        id: String(c.id),
        label,
        description: desc,
        score,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Extracts BGG IDs (from external links) and Wikidata Q-IDs (from pageprops)
 * out of a MediaWiki `query.pages` object.
 */
export function extractBggAndWikidataFromWikipediaPages(
  pagesObj: Record<string, any> | undefined,
  targetName: string
): { bggIds: number[]; wikibaseItems: string[] } {
  if (!pagesObj || typeof pagesObj !== 'object') {
    return { bggIds: [], wikibaseItems: [] };
  }

  const targetNorm = normalizeGameName(targetName);
  const targetWords = targetNorm.split(' ').filter((w) => w.length > 2);

  const scoredPages = Object.values(pagesObj)
    .filter((p: any) => p && typeof p === 'object')
    .map((p: any) => {
      const title = String(p.title || '');
      const titleNorm = normalizeGameName(title.replace(/\(.*?\)/g, ''));
      const shortDesc = String(p.pageprops?.['wikibase-shortdesc'] || '').toLowerCase();

      let score = 0;
      if (titleNorm === targetNorm) score += 30;
      else if (targetWords.length > 0 && targetWords.every((w) => titleNorm.includes(w))) score += 18;
      else if (titleNorm.includes(targetNorm) || targetNorm.includes(titleNorm)) score += 10;

      if (/board\s*game|card\s*game|tabletop|gioco\s*da\s*tavolo|brettspiel|jeu\s*de\s*soci|\bgioco\b|\bjeu\b|\bspiel\b/i.test(title + ' ' + shortDesc)) {
        score += 35;
      }
      if (/video\s*game|videogioco|film|episode|episodio|disambiguation|disambigua|list\s+of|bioregion|region|album|song|brano|band|river|city|municipality/i.test(title + ' ' + shortDesc)) {
        score -= 30;
      }
      return { page: p, score };
    })
    .sort((a, b) => b.score - a.score);

  const bggIds: number[] = [];
  const wikibaseItems: string[] = [];
  const topScore = scoredPages[0]?.score ?? 0;
  const minScore = topScore >= 50 ? 45 : 5;

  for (const { page, score } of scoredPages) {
    if (score < minScore && scoredPages.length > 1) continue;

    const extlinks: any[] = Array.isArray(page.extlinks) ? page.extlinks : [];
    for (const link of extlinks) {
      const url = String(link?.['*'] || link?.url || '');
      const match = url.match(/boardgamegeek\.com\/boardgame(?:expansion)?\/(\d+)/i);
      if (match) {
        const id = parseInt(match[1], 10);
        if (id > 0 && !bggIds.includes(id)) {
          bggIds.push(id);
        }
      }
    }

    const qId = page.pageprops?.wikibase_item;
    if (typeof qId === 'string' && /^Q\d+$/.test(qId) && !wikibaseItems.includes(qId)) {
      wikibaseItems.push(qId);
    }
  }

  return { bggIds, wikibaseItems };
}

/**
 * Determines whether splitting a colon-separated game title (e.g. "Game: Subtitle")
 * is safe for web ID resolution. Never strip subtitles that designate expansions,
 * sequels, or distinct standalone spin-offs (e.g. "Everdell: Farshore", "Root: The Riverfolk Expansion").
 */
export function shouldSplitColonSubtitleForWebSearch(gameName: string): boolean {
  if (!gameName || !gameName.includes(':')) return false;
  const parts = gameName.split(':');
  const subtitle = parts.slice(1).join(':').trim();
  if (!subtitle) return false;
  if (
    /\b(expansion|espansione|extension|erweiterung|duel|duetto|dice|roll|architects|farshore|riverfolk|underworld|marauder|oceania|european|asia|cities|knights|seafarers|prelude|venus|colonies|turmoil|summer\s+pavilion|queen['’]?s?\s+garden|stained\s+glass|legacy|chronicles|odyssey|season|part\s*\d+|vol\.?\s*\d+|\d+|travel|pocket|compact|big\s*box|deluxe|junior|kids|express)\b/i.test(
      subtitle
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Checks whether a resolved Geekdo item title is compatible with the queried title,
 * preventing an expansion/spin-off query (like "Root: The Riverfolk Expansion") from
 * accidentally accepting the base game's dimensions when resolving BGG IDs via search.
 */
export function isGeekdoTitleCompatibleWithQuery(
  geekdoTitle: string,
  queryName: string
): boolean {
  const gNorm = normalizeGameName(geekdoTitle);
  const qNorm = normalizeGameName(queryName);
  if (!gNorm || !qNorm) return true;
  if (gNorm === qNorm) return true;

  const isExpansionOrSpinOffQuery =
    /\b(expansion|espansione|extension|erweiterung|duel|duetto|architects|farshore|riverfolk|underworld|marauder|oceania|european|asia|cities|seafarers|prelude|legacy|odyssey|travel|pocket|big\s*box)\b/i.test(
      queryName
    ) || queryName.includes(':');

  if (!isExpansionOrSpinOffQuery) {
    return true;
  }

  // If the query has a colon subtitle or expansion keyword, check that at least one
  // significant distinguishing word from the subtitle appears in the Geekdo title.
  const subtitlePart = queryName.includes(':')
    ? queryName.split(':').slice(1).join(' ')
    : queryName;
  const distinguishingWords = normalizeGameName(subtitlePart)
    .split(' ')
    .filter(
      (w) =>
        w.length >= 3 &&
        !/^(the|and|for|with|del|dei|delle|degli|gli|una|uno|con|per|expansion|espansione|edition|edizione|game|gioco)$/.test(
          w
        )
    );

  if (distinguishingWords.length === 0) return true;
  return distinguishingWords.some((w) => gNorm.includes(w));
}

/**
 * Checks whether a game's dimensionSource represents a placeholder estimate
 * that should be upgraded via online web dimension search.
 */
export function isEstimatedDimensionSource(dimensionSource?: string): boolean {
  if (!dimensionSource || !dimensionSource.trim()) return true;
  const lower = dimensionSource.toLowerCase();
  return lower.includes('stima') || lower.includes('standard');
}

/**
 * Normalizes a persisted game's dimensionSource on app load so legacy items lacking
 * a real source (and still sitting at default 29.7 x 29.7 x 7.2 fallback dims)
 * remain eligible for automatic online dimension search.
 */
export function normalizeLoadedDimensionSource(
  game: {
    dimensionSource?: string;
    bggId?: number;
    width?: number;
    height?: number;
    depth?: number;
  },
  isVerifiedInCatalog: boolean
): string {
  if (game.dimensionSource && game.dimensionSource.trim()) {
    return game.dimensionSource;
  }
  if (isVerifiedInCatalog) {
    return 'Catalogo';
  }
  const isDefaultFallbackBox =
    Math.abs((game.width ?? 29.7) - 29.7) < 0.05 &&
    Math.abs((game.height ?? 29.7) - 29.7) < 0.05 &&
    Math.abs((game.depth ?? 7.2) - 7.2) < 0.05;
  if (!isDefaultFallbackBox && game.bggId && game.bggId > 0) {
    return 'BGG';
  }
  return 'Stima standard';
}

/**
 * Extracts matching product ASINs from Amazon search result HTML.
 * Only selects products whose card text matches the game's significant words and avoids sleeves/inserts/accessories.
 */
export function extractAmazonAsinsFromSearchHtml(html: string, gameName: string): string[] {
  if (!html || !gameName) return [];

  const targetNorm = normalizeGameName(gameName);
  const targetWords = targetNorm.split(' ').filter((w) => w.length > 1);
  if (targetWords.length === 0) return [];

  const matches: Array<{ asin: string; score: number }> = [];
  const seen = new Set<string>();

  // Split by search result blocks containing data-asin
  const blocks = html.split(/data-asin="/g).slice(1);
  for (const block of blocks.slice(0, 20)) {
    const asinMatch = block.match(/^([A-Z0-9]{10})"/);
    if (!asinMatch) continue;
    const asin = asinMatch[1];
    if (seen.has(asin)) continue;
    seen.add(asin);

    // Inspect heading/title text inside this result card
    const cardSnippet = block.slice(0, 4000).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const cardNorm = normalizeGameName(cardSnippet);

    const matchedWords = targetWords.filter((w) => cardNorm.includes(w));
    if (matchedWords.length < Math.max(1, Math.ceil(targetWords.length * 0.6))) continue;

    let score = matchedWords.length * 10;
    if (cardNorm.includes(targetNorm)) score += 20;
    if (/bustine|sleeves|organizer|insert|inserto|playmat|tappetino|espansione|expansion/i.test(cardSnippet) &&
        !/espansione|expansion/i.test(gameName)) {
      score -= 25;
    }

    matches.push({ asin, score });
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.filter((m) => m.score > 0).slice(0, 2).map((m) => m.asin);
}

/**
 * Extracts box dimensions from an Amazon product detail page HTML.
 * Prioritizes explicit "Dimensioni prodotto" / "Dimensioni articolo" / "Product Dimensions" tables.
 */
export function extractAmazonProductDimensions(
  html: string
): { width: number; height: number; depth: number } | null {
  if (!html) return null;

  const cleanText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  // Priority 1: Look specifically near "Dimensioni prodotto / articolo / collo" or "Product / Package Dimensions"
  const specPattern = /(?:Dimensioni\s+(?:prodotto|articolo|del\s+collo|imballo)|Product\s+Dimensions|Package\s+Dimensions)[^.;]{0,120}/gi;
  const specMatches = cleanText.match(specPattern) || [];
  for (const snippet of specMatches) {
    const parsed = parseDimensionsFromText(snippet);
    if (parsed && parsed.width > 0 && parsed.height > 0 && parsed.depth > 0) {
      return parsed;
    }
  }

  return null;
}

/**
 * Parses Gemini JSON response text for box dimensions, supporting markdown fences and extra prose.
 */
export function parseGeminiJsonDimensions(
  text: string
): { width: number; height: number; depth: number } | null {
  if (!text) return null;

  const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const jsonBlocks = cleaned.match(/\{[\s\S]*?\}/g) || [];
  for (const block of jsonBlocks) {
    try {
      const data = JSON.parse(block);
      if (data.found === false) continue;
      const w = parseFloat(String(data.width).replace(',', '.'));
      const h = parseFloat(String(data.height).replace(',', '.'));
      const d = parseFloat(String(data.depth).replace(',', '.'));
      if (w >= 2 && h >= 2 && d >= 0.5 && w <= 120 && h <= 120 && d <= 60) {
        return {
          width: Math.round(w * 10) / 10,
          height: Math.round(h * 10) / 10,
          depth: Math.round(d * 10) / 10,
        };
      }
    } catch {
      // Try next JSON block or regex fallback
    }
  }

  return parseDimensionsFromText(cleaned);
}

/**
 * Detects whether an error from @google/genai represents a 429 / RESOURCE_EXHAUSTED quota/rate-limit error.
 */
export function isGeminiRateLimitError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.status ?? err.code ?? err?.error?.code);
  if (status === 429) return true;
  const msg = String(err.message || err?.error?.message || err);
  return /\b429\b|RESOURCE_EXHAUSTED|rate[\s_-]*limit|quota/i.test(msg);
}

