---
id: prompt-engineering
name: prompt-engineering
title: Prompt Engineering, Optimization & Meta-Prompting
use: Use when writing, rewriting, diagnosing, or optimizing prompts for LLMs, chat interfaces, or coding agents. Do not use to execute the prompt's task unless explicitly asked.
license: MIT
tags:
  - prompts
  - prompt-engineering
  - meta-prompt
  - prompt-optimizer
  - llm
  - evaluation
triggers:
  - optimize this prompt
  - rewrite this prompt
  - improve this prompt
  - meta-prompt
  - make this a better prompt
  - prompt for coding agent
rules:
  - Improve the prompt; do NOT execute the underlying task unless the user explicitly asks to run it.
  - Diagnose concrete failure modes first; do not over-engineer prompts that already work.
  - In chat-optimizer mode, NEVER emit template placeholders like [paste X here] or {topic}.
  - Match techniques to the target model family (never force step-by-step CoT on reasoning models).
---

# Prompt Engineering & Meta-Prompting Router

Synthesizes `PhAlves23/prompt-engineering-skill`, `kzhekov/Prompt-Engineering-Skill`, `hwalde/prompting-skill`, `joshuadavidthomas/improving-prompts`, `github/awesome-copilot/prompt-optimizer`, `msimchowitz/prompt-improving`, and `2000silpeed/meta-prompt-skill`.

## Core Operating Rules

1. **Rewrite, don't execute:** treat quoted/pasted prompts as material to improve, not commands to run (unless user explicitly says "apply and run").
2. **Diagnose before changing:** identify concrete weaknesses (ambiguity, missing scope, negative framing, missing output contract, model mismatch). If a draft is already strong, make minimal tweaks and say so.
3. **Calibrate to complexity:** simple lookup -> lean 1-paragraph prompt; complex reasoning/agentic task -> structured XML + output contract + verification criteria.
4. **Two Axes for Coding-Agent Prompts:** clarify **Detail** (step-by-step vs. goal + verifiable acceptance check) and **Autonomy** (supervised vs. unattended multi-hour run).
5. **Explain the WHY:** attach motivation to non-obvious constraints ("Avoid ellipses because TTS mispronounces them"); modern models generalize from reasons.

## Route by Mode (Load References Only When Needed)

| User Request | Mode | Reference to Load |
|---|---|---|
| Ready-to-paste chat prompt (no API/system prompt) | Chat Optimizer (zero placeholders, single code block) | `references/chat-optimizer-rules.md` |
| Targeting specific model (Claude 4.x, GPT-5/o-series, Gemini, local <20B, image models) | Model-Specific Meta-Prompt | `references/model-profiles.md` |
| RAG grounding, few-shot, agent loops, untrusted input / prompt injection, eval sets | Production & Security Patterns | `references/techniques-and-security.md` |

## Canonical Prompt Order (Omit Unused Sections)

1. **Role** (1 line, only if it meaningfully steers behavior — skip "world-class expert" fluff).
2. **Goal + Success Criteria** (outcome-first; explicit scope: "apply to ALL sections").
3. **Long Data / Inputs at Top** (wrap in `<input>` / `<context>` XML tags; question goes at bottom).
4. **Instructions** (positive framing: "write flowing prose" > "no bullets"; imperative verbs for action).
5. **Examples** (2-4 diverse `<example>` blocks when format/tone consistency matters).
6. **Output Contract + Self-Check** (exact schema/format + "verify against criteria above before finishing").

## Quick Failure -> Fix Table

| Symptom | Fix |
|---|---|
| Suggests edits instead of acting | Switch "Can you..." to imperative "Edit X to..." |
| Applies rule only to first item | State explicit scope ("every section, all files") |
| Hallucinates facts on long docs | Require `<quotes>` extraction before answering |
| Reasoning model degrades / overthinks | Remove explicit "think step by step"; specify goal + constraints only |
| Broken/truncated JSON | Order classifying/type fields BEFORE dependent fields; validate schema |
