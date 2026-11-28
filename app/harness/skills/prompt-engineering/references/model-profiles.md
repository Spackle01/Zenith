# Target Model Profiles & Meta-Prompting Rules

Distilled from `PhAlves23/prompt-engineering-skill`, `kzhekov/Prompt-Engineering-Skill`, `joshuadavidthomas/improving-prompts`, and `2000silpeed/meta-prompt-skill`.

## Frontier Models (Claude 4.x, GPT-5, Gemini 2.5/3 Pro)

- **Claude 4.x:**
  - Follows instructions literally — state scope explicitly ("apply to every section").
  - Dial back aggressive trigger words ("CRITICAL: YOU MUST") — causes over-triggering and over-exploration; prefer calm imperative phrasing + rationale ("WHY").
  - No assistant-message prefill on 4.6+; enforce format via output contract or structured schema.
  - Scales verbosity to perceived complexity; specify exact length/format when needed.
- **OpenAI Reasoning / GPT-5 / o-series:**
  - Outcome + constraints + output contract beat micromanaged intermediate steps.
  - **NEVER** inject "think step by step" or fake `<thinking>` CoT blocks on native reasoning models.
- **Gemini:**
  - Responds well to Persona + Task + Context + Format (PTCF), explicit grounding instructions, and structured schemas (`responseSchema`).
  - Place multimodal inputs (images/video/PDF) BEFORE the text query with explicit extraction instructions.

## Mid-Tier Models (Haiku, GPT-4o-mini, Gemini Flash)

- Keep system prompts < 1,500-2,000 words; instruction-following degrades past that.
- Cap active tools at <= 10; use classify-then-route for larger toolsets.
- Few-shot examples (2-4) and explicit XML tags matter significantly more than on frontier models.
- Place critical constraints at both the top and bottom to counter lost-in-the-middle.

## Small / Local Models (< 20B)

- One task per prompt; short, flat JSON schemas (avoid deep nesting).
- Few-shot examples are mandatory, not optional.
- Cap tool count at 3-5; prefer deterministic code routing over LLM routing.

## Image / Media Generation Meta-Prompts

- Route by target generator (GPT Image, FLUX, Ideogram, Nano Banana, Seedream) rather than chat model.
- Separate: **subject/scene**, **composition/lighting/camera**, **style/medium**, **text rendering** (exact quoted strings), and **reference image role** (style vs. layout vs. character lock).
- Never copy raw API parameters into the visual prompt text.
