import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { logUsage } from '@/lib/usage';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

const SCENE_PLAN_PROMPT = (userPrompt: string, format: string, targetDuration: number, avatarUrl: string | null, hasMedia: boolean, mediaUrls: string[]) => `
Sen PrepLarge deposu için sosyal medya videoları planlayan bir profesyonel video yapımcısısın.
Tüm metin ve konuşmalar TÜRKÇE olmalı.

KULLANICI İSTEĞİ:
${userPrompt}

VİDEO FORMATI: ${format === '9:16' ? 'Dikey (Instagram Reels / TikTok — 9:16)' : 'Yatay (YouTube — 16:9)'}

${avatarUrl ? `AVATAR / SUNUCU:
Kullanıcı videoda kullanılacak bir avatar/sunucu görseli seçti.
Bu kişiyi videoda TUTARLI bir şekilde kullan — her sahnede bu kişinin yüzü ve görünüşü BİREBİR AYNI olmalı.
Her imagePrompt'a bu avatarın görünüşünü tanımlayan bir referans ekle.
Avatar URL: ${avatarUrl}` : ''}

${hasMedia ? `REFERANS MEDYA (ÇOK ÖNEMLİ):
Kullanıcı referans fotoğraf/video ekledi. Bu görselleri DİKKATLİCE analiz et.

KRİTİK KURALLAR:
1. Referans görsellerdeki GÖRSEL STİLİ (renk paleti, aydınlatma, kamera açısı, kompozisyon) BİREBİR TAKLİT ET
2. Referanstaki SAHNE YAPISI ve AKIŞI aynı sırayla kopyala
3. imagePrompt'larda referans görsellerin stilini detaylı tanımla: "cinematic lighting matching reference, same color grading, similar camera angle"
4. Referansta gördüğün ortam/mekan/arka plan stilini HER sahnede koru
5. Eğer referansta bir kişi varsa, o kişinin tarzını (kıyafet, poz, enerji) tanımla

Medya URL'leri: ${mediaUrls.join(', ')}` : ''}

PREPLARGE HAKKINDA:
- ABD New Jersey'de bulunan profesyonel depo ve fulfillment hizmeti
- Türkiye merkezli e-ticaret girişimcileri için ABD içi hızlı kargo (2-5 gün)
- Ürün depolama, paketleme, etiketleme ve kargo hizmetleri

GÖREV:
Bu istek için bir sahne planı oluştur. Her sahne şunları içermeli:
- label: Sahne adı (Türkçe)
- duration: Saniye cinsinden süre (5-8 saniye arası)
- description: Sahnede ne gösterilecek (Türkçe)
- imagePrompt: Görsel üretimi için İngilizce prompt (${format} format belirtilmeli). MUTLAKA şunları ekle: "photorealistic, real person, professional photography, natural lighting". Asla çizgi film veya illüstrasyon üretme.
- videoPrompt: Video üretimi için İngilizce prompt (kamera hareketi + aksiyon)
- narrationTR: Sahnedeki Türkçe seslendirme metni (opsiyonel, boş bırakılabilir)

Toplam video süresi TAM OLARAK ${targetDuration} saniye olmalı. Bu süreyi aşma!
Her imagePrompt'a format bilgisini ekle: "${format === '9:16' ? '9:16 vertical portrait' : '16:9 horizontal landscape'}"

SADECE JSON döndür (markdown yok, açıklama yok):
{
  "scenes": [
    {
      "label": "Sahne adı",
      "duration": 6,
      "description": "Sahnede ne olacak",
      "imagePrompt": "English image generation prompt with aspect ratio",
      "videoPrompt": "English video prompt — camera movement + action",
      "narrationTR": "Türkçe seslendirme metni veya boş string"
    }
  ],
  "totalDuration": ${targetDuration},
  "musicSuggestion": "Önerilen müzik türü ve hissi (Türkçe)"
}`;

type ClaudeBlock = { type: string; text?: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { prompt, format, duration, avatarUrl, mediaUrls, libraryUrls } = await req.json();
  if (!prompt?.trim()) {
    return NextResponse.json({ error: 'Prompt gerekli' }, { status: 400 });
  }

  const settings = getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  const allMediaUrls = [...(mediaUrls || []), ...(libraryUrls || [])];
  const hasMedia = allMediaUrls.length > 0;

  const targetDuration = Math.min(Math.max(duration || 15, 10), 35);
  const systemPrompt = SCENE_PLAN_PROMPT(prompt, format || '9:16', targetDuration, avatarUrl || null, hasMedia, allMediaUrls);

  const userContent: any[] = [];
  // Send avatar image so Claude can see the person's appearance
  if (avatarUrl) {
    userContent.push({
      type: 'image',
      source: { type: 'url', url: avatarUrl },
    });
  }
  if (hasMedia && allMediaUrls.length > 0) {
    for (const url of allMediaUrls) {
      if (url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i)) {
        userContent.push({
          type: 'image',
          source: { type: 'url', url },
        });
      }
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

    logUsage('claude', 'preplarge-scene-plan', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const block = data.content.find(b => b.type === 'text');
    if (!block?.text) throw new Error('Empty response from Claude');

    const text = block.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const scenePlan = JSON.parse(text);

    return NextResponse.json({ scenePlan });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Scene plan generation failed' },
      { status: 500 }
    );
  }
}
