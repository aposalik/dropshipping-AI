# Sellora Ad Manager Automation Workflow v2

**Goal:** Make Sellora handle the hard work of Meta Ads management without becoming a dangerous auto-spending bot.

**Main shift from v1:** Do not build only simple rules like `CTR low = bad` or `ROAS high = scale`. Build a **decision engine** that checks economics, tracking health, funnel data, creative context, and statistical confidence before recommending or taking action.

---

## 1. Final Vision

Sellora Ad Manager should become the daily operating system for Meta ads.

It should help the team answer:

- Which product should we advertise?
- What campaign should we launch?
- What creatives should we test?
- Is tracking working?
- Are we profitable after real costs?
- Do we have enough data to judge?
- What should we pause, keep, fix, or scale today?

The final workflow:

**Product Pool → Economics Engine → Creative Matrix → Advantage+ Campaign Builder → Tracking Health → Funnel Analytics → Confidence Engine → Recommendations → Safe Actions**

The human stays in control of risky spending decisions.

---

## 2. Why v1 Needs Upgrade

The first workflow had the correct safety philosophy:

- Campaigns start paused.
- Scaling needs approval.
- Spend caps exist.
- Actions are logged.
- Automation can be turned off.

That part is strong.

The weak part is the optimizer.

Simple rules are dangerous because real Meta Ads performance is noisy. A campaign can spend money without purchases and still not be dead yet. CTR can be low for one context and acceptable for another. ROAS can look good before enough conversion volume exists. Pixel/CAPI can break and make a good campaign look bad.

So Sellora should not behave like:

> CTR below X → kill.

It should behave like:

> I checked tracking, product economics, funnel drop-off, creative performance, and confidence level. There is enough data to judge this ad. The likely problem is checkout conversion, not the creative.

---

## 3. Core Engines

### Engine 1 — Economics Engine

Purpose: Calculate whether ads can be profitable.

Sellora should calculate:

- Selling price
- Product cost
- Shipping cost
- PrepLarge/fulfillment cost
- Payment fees
- Expected refunds
- Expected discounts
- Other variable costs
- Contribution margin before ads
- Break-even CPA
- Target CPA
- Excellent CPA
- Break-even ROAS
- Contribution profit

Example:

- Selling price: $49.99
- Product cost: $11
- Shipping: $6
- Payment fee: $1.75
- Refund allowance: $2.50
- Fulfillment: $1
- Other cost: $1
- Contribution before ads: $26.74
- Break-even CPA: $26.74
- Target CPA: $19
- Excellent CPA: $15

This is better than asking the user to guess break-even CPA manually.

---

### Engine 2 — Tracking Health Engine

Purpose: Prevent bad decisions caused by broken tracking.

Before judging campaigns, Sellora must check:

- Meta Pixel connected
- Conversions API connected
- Purchase event received
- Purchase value received
- Currency received
- Event deduplication working
- Event match quality
- Last purchase event time
- Shopify orders vs Meta purchase events
- Shopify revenue vs Meta attributed revenue

Example warning:

> Meta shows zero purchases, but Shopify has 8 orders in the same period. Tracking may be broken. Do not pause campaigns until Pixel/CAPI is checked.

This must exist before aggressive auto-pause or auto-scale.

---

### Engine 3 — Meta Performance Engine

Purpose: Pull and normalize Meta metrics.

Track:

- Spend
- Impressions
- Reach
- Frequency
- CPM
- Clicks
- Link clicks
- Outbound clicks
- CTR
- Link CTR
- Outbound CTR
- CPC
- Link CPC
- Landing page views
- Cost per LPV
- Add to cart
- Cost per ATC
- Checkout initiated
- Cost per checkout
- Purchases
- CPA
- Purchase value
- ROAS
- AOV
- Delivery status

This becomes the raw data layer for the decision engine.

---

### Engine 4 — Funnel Diagnosis Engine

Purpose: Find where the campaign is failing.

The funnel:

**Impression → Video engagement → Link click → Landing-page view → Add to cart → Checkout → Purchase → Delivered / non-refunded order**

Diagnosis examples:

**Creative problem**

- CPM normal
- Hook rate poor
- CTR poor
- Few clicks

Recommended action:

- Generate new hooks.
- Test a clearer product demo.
- Change first 3 seconds.

**Traffic quality or site speed problem**

- CTR good
- Many clicks
- Landing-page-view rate low

Recommended action:

- Check page speed.
- Check destination URL.
- Check whether traffic is accidental/low quality.

**Product page / offer problem**

- LPVs high
- Add-to-cart very low

Recommended action:

- Improve price, offer, trust, product page, bundle, shipping promise.

**Checkout problem**

- Add-to-cart high
- Checkout high
- Purchase low

Recommended action:

- Check payment methods, checkout trust, shipping price, taxes, discount code, checkout errors.

**Tracking problem**

- Meta purchases disappear suddenly
- Shopify still has orders

Recommended action:

- Check Pixel/CAPI before pausing anything.

---

### Engine 5 — Creative Intelligence Engine

Purpose: Learn which creative ideas actually work.

Do not generate 5 random videos. Generate and track a structured creative matrix.

Each creative should store:

- Product
- Angle
- Hook
- Concept
- Format
- Creator type
- Length
- Opening scene
- CTA
- Offer
- Creative asset URL
- Campaign/ad/adset IDs
- Performance metrics

Example matrix:

Product: Portable Neck Fan

Angle 1: Heat problem

- Hook A: Summer heat is about to get worse.
- Hook B: If you sweat walking outside, watch this.

Angle 2: Commuting

- Hook A: Your commute does not need to feel like a sauna.

Angle 3: Convenience

- Hook A: I stopped carrying a handheld fan.

Then Sellora can learn:

> Heat angle outperformed convenience angle by 31% across similar products.

This is where Sellora becomes smarter than a normal dashboard.

---

### Engine 6 — Confidence / Data Sufficiency Engine

Purpose: Prevent premature kills and false winners.

Before any recommendation, Sellora should classify the data state:

- NOT_ENOUGH_DATA
- WATCH
- LIKELY_LOSER
- CONFIRMED_LOSER
- POTENTIAL_WINNER
- CONFIRMED_WINNER

Rules should not trigger only because spend crossed a number.

They should also ask:

- How many impressions?
- How many link clicks?
- How many LPVs?
- How many add-to-carts?
- How many purchases?
- Is conversion volume enough?
- Is tracking healthy?
- Is this campaign new?
- Is the result statistically meaningful enough?

Example:

Bad old rule:

> Spend > 1.5x break-even CPA and zero purchases → pause.

Better v2 rule:

> Spend is above 1.5x break-even CPA, tracking is healthy, LPV volume is enough, ATC rate is below benchmark, and there are zero purchases → likely loser. Recommend pausing or changing offer.

---

### Engine 7 — Recommendation Engine

Purpose: Turn diagnosis into simple daily actions.

Recommendation types:

- Keep watching
- Pause ad
- Pause ad set
- Replace creative
- Generate new hooks
- Check landing page
- Check checkout
- Check tracking
- Increase budget
- Duplicate only if strategically justified
- Expand audience/country
- Create winner variations

Every recommendation should include:

- What happened
- Why it matters
- Confidence level
- Expected risk
- Suggested action
- Whether approval is needed

---

### Engine 8 — Safe Action Engine

Purpose: Execute safe actions only when allowed.

Safe actions:

- Create alert
- Pause clearly bad ad
- Pause clearly bad ad set
- Resolve recommendation
- Generate replacement creative brief

Approval-required actions:

- Publish live campaign
- Increase budget
- Duplicate campaign
- Expand country
- Create many ads
- Change campaign objective
- Spend above test budget

Global safety controls:

- Automation on/off switch
- Daily account spend cap
- Product-level test budget
- Maximum scale percentage
- Conservative/Normal/Aggressive scaling policy
- Action log
- Undo/resume where possible

---

## 4. Advantage+ First Campaign Builder

Sellora should not automate old 2020 Meta strategy.

Default should be:

- Sales objective
- Purchase optimization
- Advantage+ Audience
- Advantage+ Placements
- Broad targeting
- Minimal fragmentation

Advanced/manual mode can still exist for:

- Custom audiences
- Lookalikes
- Interest testing
- Manual placements
- Exclusions
- Special testing structures

The default should respect how Meta works now: broader automation, less fragmentation, more creative testing.

---

## 5. Historical Learning / Benchmarks

Sellora should build its own benchmark database.

Benchmarks should be grouped by:

- Product category
- Country
- Placement
- Creative format
- Angle
- Hook type
- Price band
- Offer type
- Funnel stage

Then Sellora can say:

> Similar US beauty UGC campaigns average 1.48% link CTR. This ad is at 0.71%, bottom 18% of comparable Sellora creatives.

This is much better than universal rules like `CTR < 1% = bad`.

---

## 6. Updated Implementation Phases

### Phase 0 — Stabilize Current Code First

Goal: Make sure we are building on a clean base.

Steps:

1. Sync local branch with production branch.
2. Fix current TypeScript/build errors.
3. Fix lint errors that block production.
4. Confirm existing Ad Manager can still load campaigns.
5. Confirm Meta credentials work.

Done when:

- `next build` passes.
- Ad Manager page opens.
- Existing campaign list works.

---

### Phase 1 — Meta Insights Foundation

Goal: Pull reliable Meta data.

Steps:

1. Pull campaigns.
2. Pull ad sets.
3. Pull ads.
4. Pull creatives.
5. Pull insights for today, 7 days, and 30 days.
6. Add missing metrics: CPM, link clicks, outbound clicks, LPV, ATC, checkout, purchase value, AOV.
7. Store snapshots in database.
8. Show campaign/adset/ad level metrics in the UI.

Done when:

- Sellora dashboard numbers match Meta Ads Manager closely.
- Each campaign can be expanded down to ad sets and ads.
- Metrics are stored historically.

---

### Phase 2 — Shopify Reconciliation + Economics Engine

Goal: Know real profit, not just Meta ROAS.

Steps:

1. Connect campaign/product to Shopify product or product pool item.
2. Store selling price, COGS, shipping, fulfillment, refunds, discounts, payment fees.
3. Calculate contribution margin.
4. Calculate break-even CPA.
5. Calculate target CPA and excellent CPA.
6. Calculate break-even ROAS.
7. Reconcile Shopify orders with Meta purchases.
8. Show contribution profit and actual profit-aware ROAS.

Done when:

- Sellora can say whether a campaign is profitable after real variable costs.
- Break-even CPA is calculated automatically.

---

### Phase 3 — Pixel + CAPI Tracking Health

Goal: Prevent wrong decisions from broken tracking.

Steps:

1. Add Tracking Health card.
2. Check Pixel status.
3. Check CAPI status if available.
4. Check recent Purchase events.
5. Check purchase value and currency.
6. Compare Shopify orders vs Meta purchase events.
7. Flag tracking discrepancy.
8. Block kill/scale recommendations when tracking is unhealthy.

Done when:

- Sellora warns before judging campaigns with broken or suspicious tracking.

---

### Phase 4 — Funnel Analytics + Diagnosis

Goal: Explain where performance is breaking.

Steps:

1. Build funnel metric calculations.
2. Calculate LPV/link-click rate.
3. Calculate ATC/LPV rate.
4. Calculate checkout/ATC rate.
5. Calculate purchase/LPV rate.
6. Detect creative problems.
7. Detect traffic quality/site speed problems.
8. Detect product page/offer problems.
9. Detect checkout/payment/trust problems.
10. Display diagnosis in human language.

Done when:

- Sellora can say why a campaign is failing, not only that it is failing.

---

### Phase 5 — Creative Testing Matrix

Goal: Make creative testing structured and learnable.

Steps:

1. Add creative metadata: angle, hook, concept, format, creator type, length, CTA, offer.
2. Connect generated UGC creatives to campaigns/ads.
3. Show creative performance by angle and hook.
4. Generate new creative briefs based on funnel diagnosis.
5. Store historical creative performance.

Done when:

- Sellora can identify winning angles/hooks, not only winning ads.

---

### Phase 6 — Confidence Engine + Recommendation System

Goal: Make recommendations only when there is enough evidence.

Steps:

1. Add data sufficiency states.
2. Define minimum data thresholds per rule.
3. Add confidence score to every recommendation.
4. Prevent premature kill/scale decisions.
5. Generate daily action list.
6. Store recommendations in database.

Done when:

- Sellora classifies campaigns as NOT_ENOUGH_DATA, WATCH, LIKELY_LOSER, CONFIRMED_LOSER, POTENTIAL_WINNER, or CONFIRMED_WINNER.

---

### Phase 7 — Advantage+ Campaign Builder

Goal: Launch better campaign drafts using modern Meta defaults.

Steps:

1. Product selection from Product Pool or Shopify.
2. Creative selection from UGC/ad library.
3. Economics preview.
4. Tracking readiness check.
5. Advantage+ Audience default.
6. Advantage+ Placements default.
7. Manual advanced mode.
8. Create campaign/adset/ad as PAUSED.
9. Show final review before any live publishing.

Done when:

- User can create a modern Meta campaign draft from Sellora safely.

---

### Phase 8 — Safe Action Buttons

Goal: Let the team act from Sellora.

Steps:

1. Pause ad.
2. Pause ad set.
3. Pause campaign.
4. Resume object.
5. Resolve recommendation.
6. Generate replacement creative brief.
7. Log every action.
8. Require confirmation for risky actions.

Done when:

- The team can handle daily media-buying actions without opening Meta Ads Manager constantly.

---

### Phase 9 — Controlled Auto-Optimizer

Goal: Let Sellora execute low-risk actions automatically.

Steps:

1. Start recommendation-only.
2. Enable auto-alerts.
3. Enable approved auto-pause for confirmed losers.
4. Enable automatic creative brief generation.
5. Add conservative/normal/aggressive scaling policies.
6. Keep budget scaling approval-based at first.
7. Add global kill switch.
8. Add product-level and account-level spend caps.

Done when:

- Sellora protects budget and reduces manual work without uncontrolled spending.

---

## 7. Recommended Build Order for Tonight

Tonight should not start with auto-scaling.

The safest and most valuable build order is:

1. Phase 0 — stabilize current branch/build.
2. Phase 1 — Meta insights foundation.
3. Start Phase 2 — economics fields and break-even CPA calculation.
4. Start Phase 3 — tracking health card.
5. Add Phase 6 basics — recommendation states, but recommendation-only.

Do not enable automatic budget increases tonight.

If we finish early, add pause buttons and action logs. Scaling can wait until the decision engine has enough protection.

---

## 8. Final Rule

Sellora should not be a simple Meta rule bot.

It should be a profit-aware advertising decision engine.

The correct behavior is:

> I have enough evidence to judge this ad. Tracking is healthy. The creative attracts clicks, traffic quality is normal, but checkout conversion is far below benchmark. Keep the creative active, stop increasing spend, and investigate checkout/offer before spending another $35.

That is the version that can remove the hard work from the team.
