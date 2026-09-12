import type { NextRequest } from 'next/server';
import { execute, getSetting } from '@/lib/db';

// Resolves the Meta ad-account credentials for the current request.
// If the request includes `?account_id=<id>`, look it up in meta_accounts and
// use that row's token. Otherwise fall back to the legacy single-account
// settings (meta_account_id + meta_system_user_token) so existing flows still
// work when the switcher hasn't been touched.
export async function resolveMetaCreds(
  req: NextRequest,
): Promise<{ accountId: string; token: string }> {
  const override = req.nextUrl.searchParams.get('account_id')?.trim();
  if (override) {
    const cleanId = override.replace(/^act_/i, '');
    const row = (await execute(
      'SELECT account_id, token FROM meta_accounts WHERE account_id = ?',
      [cleanId],
    )).rows[0] as unknown as { account_id: string; token: string } | undefined;
    if (row?.account_id && row?.token) {
      // Silent-bump last_used_at so the switcher preselects this account next visit.
      await execute(
        "UPDATE meta_accounts SET last_used_at = datetime('now') WHERE account_id = ?",
        [row.account_id],
      );
      return { accountId: row.account_id, token: row.token };
    }
  }
  const accountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  return { accountId, token };
}
