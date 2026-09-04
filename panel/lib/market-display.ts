/* Presentation data for market-gap verdicts, shared by the manual
   scraper table and the overnight review page. Kept here rather than in
   either page because two copies of a colour map drift, and a verdict
   that is green on one screen and grey on the other is worse than no
   colour at all.

   Deliberately distinct from the product SIGNAL colours: a signal rates
   the PRODUCT, a verdict rates a COUNTRY for it, and colouring them
   alike invited misreading a saturated market as a weak product.
   `unknown` is grey and never green — a failed lookup must never look
   like a finding. */
export const VERDICT_CONFIG: Record<string, { color: string; bg: string; label: string; icon: string }> = {
  go:        { color: '#10b981', bg: 'rgba(16,185,129,0.12)', label: 'GO',        icon: '🟢' },
  early:     { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', label: 'EARLY',     icon: '🟡' },
  saturated: { color: '#6b7280', bg: 'rgba(107,114,128,0.12)', label: 'SATURATED', icon: '⚫' },
  skip:      { color: '#ef4444', bg: 'rgba(239,68,68,0.12)',  label: 'SKIP',      icon: '🔴' },
  unknown:   { color: '#6b7280', bg: 'rgba(107,114,128,0.10)', label: 'UNKNOWN',   icon: '⚪' },
};

export const FLAG: Record<string, string> = {
  US: '🇺🇸', GB: '🇬🇧', DE: '🇩🇪', FR: '🇫🇷', AU: '🇦🇺', CA: '🇨🇦',
};

export const COUNTRY_NAME: Record<string, string> = {
  US: 'United States', GB: 'United Kingdom', DE: 'Germany',
  FR: 'France', AU: 'Australia', CA: 'Canada',
};
