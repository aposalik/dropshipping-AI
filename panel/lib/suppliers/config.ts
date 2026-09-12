import { getSettings } from '@/lib/db';
import { SUPPLIER_ORDER, type SupplierConfig, type SupplierName } from './types';

/* ═══════════════════════════════════════════════════════════════
   SUPPLIER CONFIG

   The brief specifies a nested document:

     { "suppliers": { "cj": { "apiKey": "***", "enabled": true }, ... } }

   STORAGE IS FLAT ANYWAY. `settings` is a two-column (key, value) table
   and 40+ routes read individual keys off it (`cj_api_key`,
   `zendrop_api_key`, `apify_api_token`, …). Writing a nested JSON blob
   under one key would either orphan those readers or duplicate every
   credential in two places, which is exactly how a rotated key ends up
   half-applied. So the flat rows stay authoritative and this module
   PROJECTS them into the requested shape.

   `apiKey` here is a presence indicator, never a credential: it is
   masked before it leaves the server. Callers that need the real value
   read it from the specific client module (lib/cj.ts, lib/zendrop.ts,
   lib/aliexpress.ts), which keeps secrets off every path that can reach
   a response body.
   ═══════════════════════════════════════════════════════════════ */

/* Which flat rows back each supplier's "is a key present" test.
   Any one of them counts — CJ authenticates by apiKey OR email+password. */
const KEY_ROWS: Record<SupplierName, string[]> = {
  cj: ['cj_api_key', 'cj_email'],
  aliexpress: ['aliexpress_app_key'],
  zendrop: ['zendrop_api_key'],
};

const ENABLED_ROW: Record<SupplierName, string> = {
  cj: 'cj_enabled',
  aliexpress: 'aliexpress_enabled',
  zendrop: 'zendrop_enabled',
};

/* Default when the row has never been written. AliExpress defaults OFF
   because the brief requires an unconfigured AliExpress to be skipped
   silently; CJ and Zendrop default ON so this change does not silently
   disable two suppliers that worked yesterday. */
const ENABLED_DEFAULT: Record<SupplierName, boolean> = {
  cj: true,
  aliexpress: false,
  zendrop: true,
};

function mask(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  if (v.length <= 8) return '••••';
  return `${v.slice(0, 4)}••••${v.slice(-4)}`;
}

/** The nested view. Safe to serialise into an API response — every
 *  `apiKey` is masked. */
export async function getSupplierConfig(): Promise<SupplierConfig> {
  const s = await getSettings();
  const suppliers = {} as SupplierConfig['suppliers'];

  for (const name of SUPPLIER_ORDER) {
    const rawKey = KEY_ROWS[name].map(k => s[k]).find(v => v?.trim());
    const flag = s[ENABLED_ROW[name]];
    suppliers[name] = {
      apiKey: mask(rawKey),
      /* An enabled toggle with no key is still "not usable", but the
         toggle is reported as the user set it — the adapter's
         isConfigured() is what actually gates the call. Conflating them
         here would make the settings UI silently flip the user's switch. */
      enabled: flag === undefined || flag === '' ? ENABLED_DEFAULT[name] : flag === '1',
    };
  }

  return { suppliers };
}

/** Server-side only: is this supplier switched on? Does not check for a
 *  key — that is the adapter's job. */
export async function isSupplierEnabled(name: SupplierName): Promise<boolean> {
  const s = await getSettings();
  const flag = s[ENABLED_ROW[name]];
  if (flag === undefined || flag === '') return ENABLED_DEFAULT[name];
  return flag === '1';
}

export { ENABLED_ROW };
