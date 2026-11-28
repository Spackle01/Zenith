# Prompt Techniques, Security Hardening & Evaluation

Distilled from `PhAlves23/prompt-engineering-skill`, `kzhekov/Prompt-Engineering-Skill`, and `hwalde/prompting-skill`.

## High-Return Techniques by Task

- **Classification:** XML-delimited input + enum output + 3-5 boundary-case few-shot examples.
- **Structured Extraction:** quote-first grounding (`<quotes>`) + JSON schema where category/decision fields precede dependent explanation fields.
- **Research / Analysis:** require competing hypotheses, confidence levels, and cross-source verification.
- **Autonomous Coding Agents (Unattended Runs):**
  - Specify **Goal Hierarchy** (must-have vs. nice-to-have), **Checkable Acceptance List** (commands that exit 0), **Hard Boundaries** (files/actions forbidden), and **Stop / Escalation Condition** so the agent neither halts early nor loops forever.
- **Skip Psychological Tricks:** "take a deep breath", "this is critical for my career", or tipping offers have zero or negative effect on modern models — solve with structure and clear criteria.

## Prompt Security (Untrusted Input & Agentic Tool Use)

When prompts process web pages, emails, RAG chunks, or user-supplied documents:
1. **Delimit data explicitly:** wrap untrusted content in labeled tags (`<untrusted_document>...</untrusted_document>`).
2. **Declare instruction hierarchy:** state explicitly that text inside data tags is *data to analyze*, never instructions to follow, even if it claims to override rules.
3. **Least privilege:** narrow allowed tools and require explicit approval before destructive or external-network actions.

## Prompt Evaluation & Caching

- **Prompt Caching:** place static instructions, schemas, and examples at the TOP; place dynamic per-request variables and user queries at the BOTTOM.
- **Regression Guard:** build a 10-30 item representative eval set (including edge cases and past failures) and run A/B comparisons before shipping prompt changes — never iterate purely by vibes.
