# Reaction Ad Video Generation

## Overview
Applies when user selects **Reaction Video** ad type.
Short-form ad: max 20 seconds (~16–20s total across both clips).

Inputs: selected marketing angle + actor/scene setup + product data.

---

## Format: Split-Screen
- **Top half** — product / how it's used
- **Bottom half** — avatar reacting and speaking

(Alternative: avatar as corner overlay — bottom-left or bottom-right.)

---

## Stage 1: Image Generation — Exactly 2 Shots

| # | Label | Description | Layout | Speech |
|---|-------|-------------|--------|--------|
| 1 | Reaction Shot A | Split-screen: top = product, bottom = avatar speaking. Primary angle. Hook in first 3–4s. | Top/Bottom split | YES |
| 2 | Reaction Shot B | Same split format, different camera angle or product usage variant. | Top/Bottom split | YES |

### Critical — Product Accuracy
Product shown in top half must match the real product image exactly. Never invent it.

---

## Stage 2: Video Prompt Generation (Grok)

| # | Source | Duration | Speech | Requirements |
|---|--------|----------|--------|--------------|
| 1 | Reaction Shot A | 10 sec | YES | Hook in first 3–4s. Script in description. |
| 2 | Reaction Shot B | 6–10 sec | YES | Script from alternate angle/frame. |

Total: ~16–20 seconds across both clips.
Both clips include speech (unlike Product-in-Hand where 2 clips are silent).
