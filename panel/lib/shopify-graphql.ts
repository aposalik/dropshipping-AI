const API_VERSION = '2024-01';

interface GraphQLError { message: string; locations?: unknown[]; path?: string[] }
interface GraphQLResponse<T> { data?: T; errors?: GraphQLError[] }

export async function shopifyGraphQL<T>(
  shop: string,
  token: string,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Shopify GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
  }

  const json = await res.json() as GraphQLResponse<T>;
  if (json.errors?.length) {
    throw new Error(`Shopify GraphQL error: ${json.errors.map(e => e.message).join('; ')}`);
  }
  if (!json.data) throw new Error('Shopify GraphQL: empty data');
  return json.data;
}

// ── REST: create an empty unpublished theme ───────────────────────────────────

export async function themeCreate(
  shop: string,
  token: string,
  name: string,
): Promise<{ id: number; name: string }> {
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/themes.json`, {
    method: 'POST',
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ theme: { name, role: 'unpublished' } }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`themeCreate HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const { theme } = await res.json() as { theme: { id: number; name: string } };
  return theme;
}

// ── REST: delete a theme ──────────────────────────────────────────────────────
// Used for fail-closed cleanup: if any file upload fails we delete the partial
// draft theme so the store is never left in a mixed-state.

export async function deleteTheme(shop: string, token: string, themeId: string): Promise<void> {
  const numericId = themeId.startsWith('gid://') ? themeId.split('/').pop()! : themeId;
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/themes/${numericId}.json`, {
    method: 'DELETE',
    headers: { 'X-Shopify-Access-Token': token },
  });
  // 404 = already gone, still fine
  if (!res.ok && res.status !== 404) {
    const text = await res.text();
    throw new Error(`deleteTheme HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
}

// ── REST: list installed themes ───────────────────────────────────────────────

export interface ShopifyThemeSummary {
  id: number;
  name: string;
  role: string; // 'main' | 'unpublished' | 'demo'
  updated_at: string;
}

export async function listThemes(shop: string, token: string): Promise<ShopifyThemeSummary[]> {
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/themes.json`, {
    headers: { 'X-Shopify-Access-Token': token },
  });
  if (!res.ok) throw new Error(`listThemes HTTP ${res.status}`);
  const { themes } = await res.json() as { themes: ShopifyThemeSummary[] };
  return themes ?? [];
}

// ── themeDuplicate ────────────────────────────────────────────────────────────

interface ThemeDuplicateData {
  themeDuplicate: {
    newTheme: { id: string; name: string } | null;
    userErrors: { field: string[]; message: string }[];
  };
}

export async function themeDuplicate(
  shop: string,
  token: string,
  sourceThemeId: string,
  newName: string,
): Promise<{ id: string; name: string }> {
  // themeDuplicate only accepts `id` — rename with themeUpdate after
  const data = await shopifyGraphQL<ThemeDuplicateData>(shop, token, `
    mutation ThemeDuplicate($id: ID!) {
      themeDuplicate(id: $id) {
        newTheme { id name }
        userErrors { field message }
      }
    }
  `, { id: `gid://shopify/OnlineStoreTheme/${sourceThemeId}` });

  const { newTheme, userErrors } = data.themeDuplicate;
  if (userErrors.length) throw new Error(`themeDuplicate error: ${userErrors.map(e => e.message).join('; ')}`);
  if (!newTheme) throw new Error('themeDuplicate returned no theme');

  // Rename the duplicate
  await themeUpdate(shop, token, newTheme.id, newName);
  return { ...newTheme, name: newName };
}

interface ThemeUpdateData {
  themeUpdate: {
    theme: { id: string; name: string } | null;
    userErrors: { field: string[]; message: string }[];
  };
}

async function themeUpdate(shop: string, token: string, themeGid: string, name: string): Promise<void> {
  const data = await shopifyGraphQL<ThemeUpdateData>(shop, token, `
    mutation ThemeUpdate($id: ID!, $input: OnlineStoreThemeInput!) {
      themeUpdate(id: $id, input: $input) {
        theme { id name }
        userErrors { field message }
      }
    }
  `, { id: themeGid, input: { name } });

  const { userErrors } = data.themeUpdate;
  if (userErrors.length) {
    // Non-fatal — log but don't throw; the build can proceed with the auto-name
    console.warn('themeUpdate warning:', userErrors.map(e => e.message).join('; '));
  }
}

// ── themeFilesUpsert — REST Assets API ───────────────────────────────────────
// Shopify's GraphQL themeFilesUpsert uses an internal input type that isn't
// exposed in the public Admin API schema. The REST Assets endpoint is the
// documented public path and is already proven in the existing codebase.

export interface ThemeFileInput {
  filename: string;
  body: string;       // text content, OR base64 string when isBinary=true
  isBinary?: boolean; // if true, send as `attachment` (base64) instead of `value`
}

// Shopify REST Assets API: hard limit of 2 req/s per client.
// Upload sequentially with a 550ms gap — gives ~1.8 req/s, safely under the cap.
const UPLOAD_DELAY_MS = 550;

export async function themeFilesUpsert(
  shop: string,
  token: string,
  themeId: string, // GID like gid://shopify/OnlineStoreTheme/123 OR numeric string
  files: ThemeFileInput[],
  onBatch?: (done: number, total: number) => void,
): Promise<void> {
  const numericId = themeId.startsWith('gid://')
    ? themeId.split('/').pop()!
    : themeId;

  const url = `https://${shop}/admin/api/${API_VERSION}/themes/${numericId}/assets.json`;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];

    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'X-Shopify-Access-Token': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        asset: f.isBinary
          ? { key: f.filename, attachment: f.body }
          : { key: f.filename, value: f.body },
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      // Log the full body — truncating at 200 hides errors past the 4th field
      throw new Error(`Asset upload failed for ${f.filename}: HTTP ${res.status} — ${text}`);
    }

    onBatch?.(i + 1, files.length);

    if (i + 1 < files.length) await sleep(UPLOAD_DELAY_MS);
  }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
