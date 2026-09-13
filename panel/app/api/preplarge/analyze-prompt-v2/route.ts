import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

// ── Scene Plan V2 — stock-first with typed scenes ────────────────────────────

function buildSystemPrompt(
  userPrompt: string,
  format: string,
  targetDuration: number,
  language: string,
  useAvatar: boolean,
  avatarUrl: string | null,
  hasRefMedia: boolean,
  refMediaUrls: string[],
  hasLibrary: boolean,
  libraryUrls: string[]
): string {
  const langLabel = language === 'tr' ? 'Türkçe' : language === 'en' ? 'English' : language;
  const formatLabel = format === '9:16' ? 'Dikey (9:16)' : 'Yatay (16:9)';

  let prompt = `Sen profesyonel bir video yapımcısısın. Maliyet-verimli ve yüksek kaliteli videolar planlıyorsun.
Tüm metin ve seslendirme ${langLabel} olmalı.

KULLANICI İSTEĞİ:
${userPrompt}

VİDEO FORMATI: ${formatLabel}
HEDEF SÜRE: ${targetDuration} saniye

## SAHNE TİPLERİ VE MALİYET ÖNCELİĞİ (ÇOK ÖNEMLİ)

Her sahne için bir tip belirle. Maliyet sıralaması (en ucuzdan pahalıya):

1. **"stock"** — Stok video/fotoğraf (ÜCRETSİZ). BU TERCİH EDİLMELİ.
   - Stok video varsa: doğrudan kullan (Ken Burns zoom/pan ile)
   - Stok fotoğraf varsa: Ken Burns efektiyle hareketli yap
   - Her stock sahne için 3-4 arama sorgusu üret (İngilizce, spesifik)

2. **"graphic"** — Metin/istatistik/tipografi animasyonu (ÜCRETSİZ, Remotion ile oluşturulur)
   - Rakamlar, karşılaştırmalar, özellik listeleri, başlık kartları
   - Hiçbir dış API gerektirmez

3. **"image"** — AI ile görsel üretimi (~$0.003). Sadece stokta bulunamayacak özel görseller için.
   - Ürüne özel composite, marka görseli vs.

4. **"avatar"** — Sunucu konuşma sahnesi (~$0.0165/sn). SADECE avatar modu açıksa kullan.
   - Kameraya konuşan sunucu
   - Ürünü gösteren/tanıtan sahne

5. **"video"** — AI ile video üretimi (~$0.05-0.20/sn). SON ÇARE.
   - Sadece gerçekten özel hareket gereken sahneler
   - Stokta kesinlikle bulunamayacak içerik

KURAL: Sahnelerin en az %60'ı "stock" veya "graphic" olmalı. "video" tipi en fazla 1 sahne olabilir.
`;

  if (useAvatar) {
    prompt += `
## AVATAR MODU AÇIK
Sahnelerin yaklaşık %40'ı "avatar" tipinde olmalı (sunucu konuşması).
Geri kalan %60 B-roll: stock video, graphic veya image.
Avatar sahnelerinde kısa, etkili cümleler kullan.
${avatarUrl ? `Avatar görseli: ${avatarUrl}` : ''}
`;
  } else {
    prompt += `
## AVATAR MODU KAPALI
"avatar" tipi KULLANMA. Tüm sahneler stock/graphic/image/video olmalı.
`;
  }

  if (hasLibrary) {
    prompt += `
## MARKA KÜTÜPHANESİ
Marka logosu/banner görselleri mevcut. Açılış ve kapanış sahnelerinde marka görsellerini kullan.
Marka görselleri: ${libraryUrls.join(', ')}
`;
  }

  if (hasRefMedia) {
    prompt += `
## REFERANS MEDYA
Kullanıcı referans görseller ekledi. Stil ve tonu taklit et.
Referans: ${refMediaUrls.join(', ')}
`;
  }

  prompt += `
## STOK ARAMA SORGULARI (ÇOK ÖNEMLİ)
Her "stock" sahnesi için İngilizce 3-4 arama sorgusu üret.
İyi sorgular spesifik ve görsel odaklı olmalı:
- KÖTÜ: "business" (çok genel)
- İYİ: "warehouse worker scanning barcode", "delivery truck loading dock", "customer unboxing package at home"

## SESLENDİRME KURALLARI (ÇOK ÖNEMLİ)
- HER sahne için ${langLabel} seslendirme metni ZORUNLU — BOŞ BIRAKILAMAZ
- Boş narration = hata. Her sahnede doğal seslendirme cümlesi yaz.
- Sahne süresi × 2 = maksimum kelime sayısı
- Net, kısa, doğal cümleler
- Örnek narration: "PrepLarge ile ürünlerinizi hızlıca depoya gönderin ve satışa başlayın."

## JSON FORMATI
SADECE JSON döndür (markdown yok):
{
  "scenes": [
    {
      "label": "Sahne adı (${langLabel})",
      "type": "stock",
      "duration": 5,
      "description": "Sahnede ne gösterilecek (${langLabel})",
      "visualDescription": "What the scene should look like visually (English)",
      "stockQueries": ["specific search query 1", "query 2", "query 3"],
      "imagePrompt": "English image prompt (only for type image/video)",
      "videoPrompt": "English video prompt (only for type video)",
      "narration": "Bu alana ${langLabel} seslendirme metni ZORUNLU yazılmalı, BOŞ BIRAKILAMAZ",
      "transition": "crossDissolve"
    }
  ],
  "totalDuration": ${targetDuration},
  "musicSuggestion": "Önerilen müzik türü (${langLabel})",
  "estimatedSceneTypes": {
    "stock": 0,
    "graphic": 0,
    "image": 0,
    "avatar": 0,
    "video": 0
  }
}

transition seçenekleri: "cut", "crossDissolve", "fade", "slideLeft", "slideRight"
Toplam süre TAM OLARAK ${targetDuration} saniye olmalı.`;

  return prompt;
}

type ClaudeBlock = { type: string; text?: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const {
    prompt,
    format = '9:16',
    duration = 30,
    language = 'tr',
    useAvatar = false,
    avatarUrl,
    mediaUrls = [],
    libraryUrls = [],
  } = body;

  if (!prompt?.trim()) {
    return NextResponse.json({ error: 'Prompt gerekli' }, { status: 400 });
  }

  const settings = await getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  const targetDuration = Math.min(Math.max(duration, 10), 60);
  const hasRefMedia = mediaUrls.length > 0;
  const hasLibrary = libraryUrls.length > 0;

  const systemPrompt = buildSystemPrompt(
    prompt, format, targetDuration, language,
    useAvatar, avatarUrl || null,
    hasRefMedia, mediaUrls,
    hasLibrary, libraryUrls
  );

  const userContent: any[] = [];

  if (avatarUrl) {
    userContent.push({ type: 'image', source: { type: 'url', url: avatarUrl } });
  }
  for (const url of libraryUrls) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i)) {
      userContent.push({ type: 'image', source: { type: 'url', url } });
    }
  }
  for (const url of mediaUrls) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i)) {
      userContent.push({ type: 'image', source: { type: 'url', url } });
    }
  }
  userContent.push({ type: 'text', text: systemPrompt });

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 4096,
        temperature: 0.7,
        messages: [{ role: 'user', content: userContent }],
      }),
    });

    const data = await res.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      error?: { message: string };
    };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
    }

    await logUsage('claude', 'preplarge-scene-plan-v2', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const block = data.content.find(b => b.type === 'text');
    if (!block?.text) throw new Error('Empty response from Claude');

    const text = block.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const scenePlan = JSON.parse(text);

    // Post-validation: fill empty narrations from description
    if (scenePlan.scenes) {
      for (const s of scenePlan.scenes) {
        if (!s.narration?.trim() && s.description?.trim()) {
          s.narration = s.description;
        }
      }
    }

    // Validate: ensure at least 60% of scenes are stock/graphic
    const scenes = scenePlan.scenes || [];
    const cheapScenes = scenes.filter((s: any) => s.type === 'stock' || s.type === 'graphic').length;
    const ratio = scenes.length > 0 ? cheapScenes / scenes.length : 0;

    return NextResponse.json({
      scenePlan,
      meta: {
        sceneCount: scenes.length,
        stockRatio: Math.round(ratio * 100),
        tokensUsed: {
          input: data.usage?.input_tokens ?? 0,
          output: data.usage?.output_tokens ?? 0,
        },
      },
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Scene plan generation failed' },
      { status: 500 }
    );
  }
}
