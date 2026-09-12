# UI localization checkpoint

- Task: Rename visible research sections and localize all static dashboard UI for EN/TR.
- Status: complete and independently verified.
- Repository: `github.com/aposalik/dropshipping-AI`
- Current branch: `backup/pre-phase0-20260909-0010`

## Completed

- Renamed visible `Viral Tracker` labels/titles to `CJ Dropshipping` in EN and TR.
- Renamed visible `Niche Scraper` labels/titles/cross-links to `Ad Library` in EN and `Reklam Kütüphanesi` in TR.
- Preserved route names, API paths, internal identifiers, DB fields, permission keys, URLs, provider names, and API/user/generated data.
- Audited all 17 `app/(dashboard)/**/page.tsx` files, `AutoMode.tsx`, `VideoReference.tsx`, and `Viral2ViralMode.tsx`, plus shared navigation/top bar and login.
- Added exact static-copy localization through `lib/i18n.tsx` (`tx` and `StaticText`) while retaining semantic `t(...)` keys.
- Localized static labels, descriptions, controls, placeholders, status copy, help text, accessibility labels, dynamic static sentence fragments, and date/number formatting.
- Ensured the stored locale also restores `document.documentElement.lang` on page load.

## Verification

- Locale deep-key parity: PASS — 1,480 leaf keys in each locale; 0 EN-only and 0 TR-only.
- Literal `t(...)`, `tx(...)`, and `StaticText` reference audit: PASS — 0 unresolved references.
- TypeScript: PASS — `node node_modules/typescript/lib/tsc.js --noEmit`.
- Production build: PASS — `npm run build`; 95/95 static pages generated.
- ESLint: previously attempted; repository-wide lint remains red because of existing project lint debt. Typecheck and production build pass.

## Git state

A separate process created commit `090454c` (`WIP: snapshot before Ad Manager phase 0 stabilization`) and switched the repository to `backup/pre-phase0-20260909-0010` while localization work was in progress. That snapshot contains the broad localization pass together with earlier unrelated uncommitted work. The final audit fixes listed above remain uncommitted on this backup branch. Nothing was pushed by this task.
