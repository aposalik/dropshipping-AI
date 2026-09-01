import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

const SCENE_PLAN_PROMPT = (userPrompt: string, format: string, targetDuration: number, avatarUrl: string | null, hasRefMedia: boolean, refMediaUrls: string[], hasLibrary: boolean, libraryUrls: string[]) => `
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

${hasLibrary ? `MARKA KÜTÜPHANESİ (ÇOK ÖNEMLİ — LOGO VE MARKA MATERYALLERİ):
Kullanıcı marka logosunu ve/veya banner görsellerini ekledi. Bu görselleri DİKKATLİCE incele.

KRİTİK KURALLAR:
1. Logonun GERÇEK görünüşünü (renk, şekil, yazı tipi, tasarım) DETAYLİCA analiz et
2. HER imagePrompt'a logoyu/marka materyalini TAM OLARAK tanımla — sadece "company logo" DEĞİL, logoyu gördüğün gibi betimleme: renkleri, şekli, içindeki yazı, tasarım stili
3. Logoyu uygun sahnelerde göster: açılış, kapanış, ürün yakın çekim ve CTA sahnelerinde
4. Marka renklerini TÜM sahnelerde tutarlı kullan (arka plan, metin renkleri, çerçeve renkleri)
5. imagePrompt'larda logoyu şöyle tanımla: "branded with [logo'nun detaylı görsel tanımı — renkleri, şekli, yazı tipi]"

Marka görselleri URL: ${libraryUrls.join(', ')}` : ''}

${hasRefMedia ? `REFERANS MEDYA (ÇOK ÖNEMLİ):
Kullanıcı referans fotoğraf/video ekledi. Bu görselleri DİKKATLİCE analiz et.

KRİTİK KURALLAR:
1. Referans görsellerdeki GÖRSEL STİLİ (renk paleti, aydınlatma, kamera açısı, kompozisyon) BİREBİR TAKLİT ET
2. Referanstaki SAHNE YAPISI ve AKIŞI aynı sırayla kopyala
3. imagePrompt'larda referans görsellerin stilini detaylı tanımla: "cinematic lighting matching reference, same color grading, similar camera angle"
4. Referansta gördüğün ortam/mekan/arka plan stilini HER sahnede koru
5. Eğer referansta bir kişi varsa, o kişinin tarzını (kıyafet, poz, enerji) tanımla

Medya URL'leri: ${refMediaUrls.join(', ')}` : ''}

PREPLARGE HAKKINDA:
- ABD New Jersey'de bulunan profesyonel depo ve fulfillment hizmeti
- Türkiye merkezli e-ticaret girişimcileri için ABD içi hızlı kargo (2-5 gün)
- Ürün depolama, paketleme, etiketleme ve kargo hizmetleri

SESLENDİRME KURALLARI (ÇOK ÖNEMLİ):
- HER sahne için Türkçe seslendirme metni (narrationTR) ZORUNLUDUR — boş bırakma!
- Seslendirme metni, sahnenin içeriğiyle doğrudan ilgili, doğal ve akıcı Türkçe olmalı
- Video modeli bu metni seslendirecek — net, kısa ve anlaşılır cümleler yaz
- videoPrompt'a MUTLAKA şunu ekle: "person speaking to camera" veya "voiceover narration" — böylece video modeli ses üretecek

SÜRE-KELİME LİMİTİ (KESİNLİKLE UYULMALI):
Türkçe konuşma hızı saniyede yaklaşık 2.5 kelime. Seslendirme metni sahne süresini AŞAMAZ.
Formül: maksimum kelime sayısı = sahne süresi × 2
Örnekler:
- 3 saniyelik sahne → EN FAZLA 6 kelime (örn: "PrepLarge ile hızlı kargo yapın")
- 5 saniyelik sahne → EN FAZLA 10 kelime
- 6 saniyelik sahne → EN FAZLA 12 kelime
- 8 saniyelik sahne → EN FAZLA 16 kelime
Seslendirme metnini yazdıktan sonra KELİME SAY ve süre limitini kontrol et. Uzunsa KISALT.

GÖREV:
Bu istek için bir sahne planı oluştur. Her sahne şunları içermeli:
- label: Sahne adı (Türkçe)
- duration: Saniye cinsinden süre (5-8 saniye arası)
- description: Sahnede ne gösterilecek (Türkçe)
- imagePrompt: Görsel üretimi için İngilizce prompt (${format} format belirtilmeli). MUTLAKA şunları ekle: "photorealistic, real person, professional photography, natural lighting". Asla çizgi film veya illüstrasyon üretme.
- videoPrompt: Video üretimi için İngilizce prompt (kamera hareketi + aksiyon). MUTLAKA "person speaking to camera" veya "voiceover narration" ifadesini ekle.
- narrationTR: Sahnedeki Türkçe seslendirme metni — ZORUNLU, boş bırakılamaz!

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
      "videoPrompt": "English video prompt with camera movement + person speaking to camera",
      "narrationTR": "Türkçe seslendirme metni — ZORUNLU"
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

  const settings = await getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  const refMedia = mediaUrls || [];
  const libMedia = libraryUrls || [];
  const hasRefMedia = refMedia.length > 0;
  const hasLibrary = libMedia.length > 0;

  const targetDuration = Math.min(Math.max(duration || 15, 10), 35);
  const systemPrompt = SCENE_PLAN_PROMPT(prompt, format || '9:16', targetDuration, avatarUrl || null, hasRefMedia, refMedia, hasLibrary, libMedia);

  const userContent: any[] = [];
  if (avatarUrl) {
    userContent.push({
      type: 'image',
      source: { type: 'url', url: avatarUrl },
    });
  }
  // Send brand library images (logos, banners) first so Claude sees them prominently
  for (const url of libMedia) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i)) {
      userContent.push({
        type: 'image',
        source: { type: 'url', url },
      });
    }
  }
  // Then send reference media
  for (const url of refMedia) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i)) {
      userContent.push({
        type: 'image',
        source: { type: 'url', url },
      });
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

    await logUsage('claude', 'preplarge-scene-plan', {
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
