---
id: typesafe-ai
title: TypeSafe / Jev decision models
use: Build with a decision model (TypeSafe Jev): typed judgements, the decision in code
sources: TypeSafe skill https://github.com/typesafe-ai/skills/blob/main/skills/typesafe-ai/SKILL.md (MIT); docs.typesafe.ai
---
Jev returns typed probabilities, no text: `choice`, `noul`, `score`, `box` (image).

- Decisions in code: map actions to judgments via truth table. Ask observable facts ("Refund asked?"), not actions ("Escalate?") or risks; keep math, dates, lookups, policy in code.
- State: human-answerable at a glance with question. Include item, thread, speaker names (not ids), facts; drop empty lists/noise, keep needed context if truncated. JSON, descriptive keys, backtick paths.
- Questions: 1 rule each (split "and"/"or"); name subject directly, not by id; blind to other questions (shared context in state, local in question). No preambles, checklists, format rules, double negatives, presuppositions; name separating case if outcomes blur.
- Types: concrete option names (`refund_request`, not `A`/`option_1`); split mixed options. Score levels: stand-alone situations. Noul false: positive ("arrived on time"). Companion Noul for null (not "none of the above"); 1 Noul/concurrent truth, not Choice.
- Batching: bundle questions on one state (parallel, state paid once); filter speculative ones in code. Split only for dependent state, isolating misleading fields or versioning.
- Outputs: confidence ≠ correctness (rarely gate); probability estimates correctness. Take top Choice/Score (check Score bimodal peaks). Noul: 0.7/0.3 + unsettled truth-table row (~0.5 = inconclusive); probability math in code.
- Live test (permission, cent budget): typical, hard, negative cases; A/B wordings in one call, save payloads, retest unseen. Debug order: payload → human state → options → breadth → wording.
- Brittle flags: test-item criteria, patch clauses, quirk caveats, tuned thresholds, exact-probability tests, silent overrides. Fix state, split questions or move to code.

Docs: https://docs.typesafe.ai (/llms.txt) · `POST https://api.typesafe.ai/v1/systemone`
