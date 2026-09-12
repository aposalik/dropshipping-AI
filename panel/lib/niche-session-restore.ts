export interface SavedNicheSession {
  meta?: {
    id?: number;
    niche?: string;
    sources?: string[];
    created_at?: string;
    video_count?: number;
    cluster_count?: number;
  };
  products?: unknown;
  facebook?: unknown;
  tiktok?: unknown;
}

export interface RestoredNicheSession<T extends object = Record<string, unknown>> {
  facebook: T[];
  tiktok: T[];
  niche: string;
  sessionId: number | null;
  createdAt: string | null;
  crossrefStats: {
    facebookOnly: number;
    tiktokOnly: number;
    crossValidated: number;
    productsFound: number;
  } | null;
}

function rows<T extends object>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((row): row is T => Boolean(row) && typeof row === 'object')
    : [];
}

/** Normalize every persisted result shape into the two lists rendered by
 * the client. This keeps refresh restoration independent of React. */
export function parseSavedNicheSession<T extends object = Record<string, unknown>>(
  input: SavedNicheSession,
): RestoredNicheSession<T> {
  const crossFacebook = rows<T>(input.facebook);
  const crossTikTok = rows<T>(input.tiktok);
  const legacyProducts = rows<T>(input.products);
  const facebook = crossFacebook.length > 0 || crossTikTok.length > 0
    ? crossFacebook
    : legacyProducts;
  const tiktok = crossTikTok;

  let crossrefStats: RestoredNicheSession<T>['crossrefStats'] = null;
  if (crossFacebook.length > 0 || crossTikTok.length > 0) {
    const crossValidated = crossFacebook.filter(
      row => (row as Record<string, unknown>).sourceTag === '[FB+TT ✓]',
    ).length;
    crossrefStats = {
      facebookOnly: crossFacebook.length - crossValidated,
      tiktokOnly: crossTikTok.filter(
        row => (row as Record<string, unknown>).sourceTag !== '[FB+TT ✓]',
      ).length,
      crossValidated,
      productsFound: crossFacebook.length + crossTikTok.length,
    };
  }

  return {
    facebook,
    tiktok,
    niche: String(input.meta?.niche ?? 'all'),
    sessionId: Number.isFinite(Number(input.meta?.id)) ? Number(input.meta?.id) : null,
    createdAt: input.meta?.created_at ? String(input.meta.created_at) : null,
    crossrefStats,
  };
}
