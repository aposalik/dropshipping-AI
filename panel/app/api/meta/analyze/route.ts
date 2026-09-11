import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { getCampaigns, enrichCampaign } from '@/lib/meta-ads';
import { logUsage } from '@/lib/usage';

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  const claudeKey = ((await getSetting('claude_api_key')) ?? '').trim();

  if (!rawAccountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }
  if (!claudeKey) {
    return NextResponse.json(
      { error: 'Claude API key not configured — add it in Settings → AI API Keys.' },
      { status: 400 },
    );
  }

  try {
    const raw = await getCampaigns(rawAccountId, token, 'last_7d');
    const campaigns = raw.map(enrichCampaign);

    if (campaigns.length === 0) {
      return NextResponse.json({ error: 'No campaigns to analyze.' }, { status: 400 });
    }

    const summary = campaigns.map(c => ({
      name: c.name,
      status: c.status,
      spend: c.spend,
      roas: c.roas,
      ctr: c.ctr,
      cpc: c.cpc,
      frequency: c.frequency,
      purchases: c.purchases,
      impressions: c.impressions,
    }));

    const prompt = `You are a Meta Ads expert for a dropshipping store. Analyze this last-7-days campaign data and return ONLY a JSON object — no markdown, no explanation, raw JSON only.

Campaign data:
${JSON.stringify(summary, null, 2)}

Return exactly this structure:
{
  "account_health": "good" | "warning" | "critical",
  "health_reason": "one sentence",
  "best_performer": { "name": "campaign name", "reason": "why it works" },
  "worst_performer": { "name": "campaign name", "action": "what to do right now" },
  "audience_suggestion": "one specific targeting suggestion",
  "test_idea": "one specific thing to test next week"
}`;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': claudeKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 600,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const aiData = await res.json();
    if (!res.ok) {
      throw new Error(aiData?.error?.message || 'Claude API error');
    }

    await logUsage('claude', 'meta-analyze', {
      tokensIn: aiData?.usage?.input_tokens ?? 0,
      tokensOut: aiData?.usage?.output_tokens ?? 0,
    });

    const text: string = aiData.content?.[0]?.text ?? '{}';
    const cleaned = text
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const analysis = JSON.parse(cleaned);
    return NextResponse.json({ analysis });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Analysis failed' },
      { status: 500 },
    );
  }
}
