import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export const maxDuration = 300; // 5 minutes — uploading many files takes time
import { readFile } from 'fs/promises';
import { join } from 'path';
import JSZip from 'jszip';

const THEMES_DIR = join(process.cwd(), 'user-themes');
const TEXT_EXTS = new Set(['.liquid', '.json', '.js', '.css', '.html', '.txt', '.yml', '.yaml', '.svg', '.scss', '.map']);
const VALID_PREFIXES = ['assets/', 'config/', 'layout/', 'locales/', 'sections/', 'snippets/', 'templates/'];

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

function getStore(storeId: number) {
  return db.prepare('SELECT * FROM shopify_stores WHERE id = ?').get(storeId) as
    { id: number; name: string; shop_domain: string; access_token: string } | undefined;
}

// Detect the root folder inside ZIP (some themes wrap everything in a subfolder)
function detectRootPrefix(zip: JSZip): string {
  const entries = Object.keys(zip.files);
  // Check if any top-level entry is a valid Shopify path
  const hasDirectRoot = entries.some(p => VALID_PREFIXES.some(vp => p.startsWith(vp)));
  if (hasDirectRoot) return '';

  // Find the common top-level folder
  const topFolders = new Set(entries.map(p => p.split('/')[0]).filter(Boolean));
  if (topFolders.size === 1) return [...topFolders][0] + '/';
  return '';
}

async function callGeminiForTheme(apiKey: string, niche: string, description: string, colorKeys: string[]): Promise<ThemeAI> {
  const colorKeyList = colorKeys.length > 0 ? `\nExisting color keys in this theme: ${colorKeys.join(', ')}` : '';
  const prompt = `You are an expert Shopify store designer. Create a brand identity for a "${niche}" dropshipping store.
${description ? `Store description: ${description}` : ''}${colorKeyList}

Output ONLY a raw JSON object. No markdown fences, no backticks, no explanation — just the JSON:
{"storeName":"brand name","tagline":"short tagline","heroHeadline":"hero headline","heroSubtext":"hero subtext sentence","aboutText":"2 sentence brand story","cta":"Shop Now","colors":{"primary":"#hexcolor","secondary":"#hexcolor","accent":"#hexcolor","text":"#hexcolor","background":"#hexcolor","buttonText":"#ffffff"},"font":"Inter","productDescriptionStyle":"example product description"}

Rules: colors must look great for ${niche}. Background should be light. Text should be dark. ButtonText must be white or very light.`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.8, maxOutputTokens: 2048 },
      }),
    }
  );
  const data = await res.json() as {
    candidates?: { content: { parts: { text: string }[] }; finishReason?: string }[];
    error?: { message: string };
  };
  if (data.error) throw new Error(`AI error: ${data.error.message}`);
  if (!data.candidates?.length) throw new Error('AI returned no response');

  const candidate = data.candidates[0];
  if (candidate.finishReason === 'MAX_TOKENS') {
    throw new Error('AI response was truncated (hit token limit). Try a shorter description.');
  }

  let raw = candidate.content.parts[0].text.trim();

  // Strip markdown code fences if Gemini ignores the instruction
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();

  // Extract the JSON object
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`AI did not return valid JSON. Got: ${raw.slice(0, 300)}`);
  }
  const jsonStr = raw.slice(start, end + 1);

  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    throw new Error(`JSON parse failed: ${e instanceof Error ? e.message : e}. Raw: ${jsonStr.slice(0, 300)}`);
  }
}

interface ThemeAI {
  storeName: string;
  tagline: string;
  heroHeadline: string;
  heroSubtext: string;
  aboutText: string;
  cta: string;
  colors: { primary: string; secondary: string; accent: string; text: string; background: string; buttonText: string };
  font: string;
  productDescriptionStyle: string;
}

function applyColorsToSettings(settingsJson: string, colors: ThemeAI['colors']): string {
  try {
    const s = JSON.parse(settingsJson);
    const target = s.current || s;

    // Map our color keys to common Shopify theme setting keys
    const colorMap: Record<string, string> = {
      colors_accent_1: colors.primary,
      colors_accent_2: colors.secondary,
      colors_accent_3: colors.accent,
      colors_background_1: colors.background,
      colors_background_2: adjustBrightness(colors.background, -10),
      colors_text: colors.text,
      colors_solid_button_labels: colors.buttonText,
      colors_outline_button_labels: colors.primary,
      colors_button: colors.primary,
      colors_button_text: colors.buttonText,
    };

    Object.entries(colorMap).forEach(([key, value]) => {
      if (key in target) target[key] = value;
    });

    return JSON.stringify(s, null, 2);
  } catch {
    return settingsJson;
  }
}

function adjustBrightness(hex: string, amount: number): string {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, Math.max(0, (num >> 16) + amount));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amount));
  const b = Math.min(255, Math.max(0, (num & 0xff) + amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

async function uploadAsset(shop: string, token: string, themeId: number, key: string, content: Buffer, isText: boolean) {
  const body = isText
    ? { asset: { key, value: content.toString('utf-8') } }
    : { asset: { key, attachment: content.toString('base64') } };

  const res = await fetch(`https://${shop}/admin/api/2024-01/themes/${themeId}/assets.json`, {
    method: 'PUT',
    headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error(`Asset upload failed [${key}]:`, err.slice(0, 200));
  }
  return res.ok;
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { themeFile, niche, description, vendor, storeId } = await req.json() as {
    themeFile: string; niche: string; description: string; vendor: string; storeId: number;
  };

  if (!themeFile) return NextResponse.json({ error: 'No theme file selected' }, { status: 400 });
  if (!niche && !description) return NextResponse.json({ error: 'Niche or description required' }, { status: 400 });

  const store = getStore(storeId);
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 400 });

  const settings = getSettings();
  const geminiKey = settings['gemini_api_key'];
  const openaiKey = settings['openai_api_key'];

  let apiKey = geminiKey;
  if (vendor === 'openai' && openaiKey) apiKey = openaiKey;
  if (!apiKey) return NextResponse.json({ error: 'No API key configured. Add Gemini or OpenAI key in Settings.' }, { status: 400 });

  try {
    // 1. Load the ZIP
    const zipBuffer = await readFile(join(THEMES_DIR, themeFile));
    const zip = await JSZip.loadAsync(zipBuffer);
    const rootPrefix = detectRootPrefix(zip);

    // 2. Find and read settings_data.json for color key discovery
    let colorKeys: string[] = [];
    let settingsPath = '';
    zip.forEach((path) => {
      if (path.endsWith('config/settings_data.json')) settingsPath = path;
    });

    let settingsContent = '{}';
    if (settingsPath) {
      settingsContent = await zip.file(settingsPath)!.async('string');
      try {
        const s = JSON.parse(settingsContent);
        colorKeys = Object.keys(s.current || s).filter(k => k.startsWith('colors_'));
      } catch { /* ignore */ }
    }

    // 3. Call AI
    const ai = await callGeminiForTheme(apiKey, niche || 'general', description, colorKeys);

    // 4. Modify settings_data.json with AI colors
    const modifiedSettings = settingsPath
      ? applyColorsToSettings(settingsContent, ai.colors)
      : null;

    // 5. Create theme in Shopify
    const themeName = `${ai.storeName} - AI (${niche})`;
    const createRes = await fetch(`https://${store.shop_domain}/admin/api/2024-01/themes.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': store.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: { name: themeName, role: 'unpublished' } }),
    });

    if (!createRes.ok) {
      const err = await createRes.text();
      return NextResponse.json({ error: `Shopify theme creation failed: ${err.slice(0, 300)}` }, { status: 500 });
    }

    const { theme } = await createRes.json() as { theme: { id: number; name: string } };

    // 6. Collect all files to upload
    const uploads: { key: string; content: Buffer; isText: boolean }[] = [];
    const promises: Promise<void>[] = [];

    zip.forEach((relativePath, file) => {
      if (file.dir) return;
      const shopifyKey = rootPrefix ? relativePath.slice(rootPrefix.length) : relativePath;
      if (!shopifyKey || !VALID_PREFIXES.some(p => shopifyKey.startsWith(p))) return;

      const ext = shopifyKey.includes('.') ? '.' + shopifyKey.split('.').pop()!.toLowerCase() : '';
      const isText = TEXT_EXTS.has(ext);
      const isModifiedSettings = shopifyKey === 'config/settings_data.json';

      promises.push(
        file.async('nodebuffer').then(buf => {
          uploads.push({
            key: shopifyKey,
            content: (isModifiedSettings && modifiedSettings)
              ? Buffer.from(modifiedSettings, 'utf-8')
              : buf,
            isText,
          });
        })
      );
    });

    await Promise.all(promises);

    // 7. Upload all assets in batches (3 concurrent, 400ms between batches)
    const BATCH = 3;
    for (let i = 0; i < uploads.length; i += BATCH) {
      const batch = uploads.slice(i, i + BATCH);
      await Promise.all(batch.map(f => uploadAsset(store.shop_domain, store.access_token, theme.id, f.key, f.content, f.isText)));
      if (i + BATCH < uploads.length) await sleep(400);
    }

    const themeEditorUrl = `https://${store.shop_domain}/admin/themes/${theme.id}/editor`;

    return NextResponse.json({
      ok: true,
      themeId: theme.id,
      themeName,
      themeEditorUrl,
      filesUploaded: uploads.length,
      ai,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
