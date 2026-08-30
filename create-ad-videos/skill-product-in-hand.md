# Product Ad Video Generation — Product in Hand

## Overview
Applies when user selects **UGC / Product in Hand** ad type.
Short-form ad: max 20 seconds (~16–28s total across all clips).

Inputs: selected marketing angle + actor/scene setup + product data.

---

## Stage 1: Image Generation — Exactly 4 Shots

| # | Label | Description | Aspect Ratio | Speech |
|---|-------|-------------|--------------|--------|
| 1 | Avatar Shot A | Avatar holds/uses the product from primary angle. Hook in first 3–4 seconds. | 9:16 | YES — speaks to camera |
| 2 | Avatar Shot B | Same avatar + product, different camera angle or usage moment. Active product demonstration. | 9:16 | YES — speaks while using product |
| 3 | Product Shot | Product ONLY — on desk, table, or fitting surface. No avatar. | 9:16 | NO |
| 4 | Problem Shot | Depicts the pain point WITHOUT the product and without avatar interaction. Pure problem visual. | 9:16 | NO |

### Critical — Product Accuracy
Never generate the product from scratch. Use the exact product image and details provided.
The product's real appearance must be preserved exactly.

---

## Stage 2: Video Prompt Generation (Grok)

| # | Source | Duration | Speech | Requirements |
|---|--------|----------|--------|--------------|
| 1 | Avatar Shot A | 10 sec | YES | Hook in first 3–4s. Script in description. |
| 2 | Avatar Shot B | 6–10 sec | YES | Active product use. Script in description. |
| 3 | Product Shot | 6 sec | NO | Pure product showcase, motion follows image. |
| 4 | Problem Shot | 5–6 sec | NO | Problem/struggle before product. |

Total: ~28 seconds max across all 4 clips.
