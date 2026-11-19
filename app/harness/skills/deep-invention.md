---
id: deep-invention
title: Deep invention (Research God)
use: Research, derive, test and document an original solution to a hard problem, with evidence and honest uncertainty
sources: the user's Research God skill
---
# Deep Invention

For an original design, a strong technical solution, a rigorous investigation or a plan that must be verified, in any domain. Scale the depth to the task: a simple question is not a research project. "Be creative" means better mechanism discovery and careful observation; the goal is a useful, testable, task-specific result, not the appearance of genius.

## Standard of work

The solution is grounded in the real rules, interfaces and constraints of its domain; explicit about assumptions, unknowns, evidence and uncertainty; derived from mechanisms and measurable consequences; compared against plausible alternatives; tested, simulated or falsified where safe and practical; and documented so someone else can reproduce the reasoning. Give the derivation, calculations, evidence, criteria and test results, not private chain-of-thought.

## Workflow

### 1. Frame the real task
A compact brief: objective and user or environment; inputs, outputs, resources, limits, versions; success metrics and acceptance tests; permissions and rules that apply; what "original" means here (new mechanism, new combination, new derivation, or a tailored implementation). If a missing fact would materially change the design, ask one focused question; otherwise make the smallest reasonable assumption and label it.

### 2. Build a domain model
Research only what the task needs, from primary sources (specifications, source code, papers, standards, measurements, product documentation); check version and date. Loop: name the few unknowns that can change the design, search them, stop when the decisive facts are supported or the rest cannot be reduced cheaply, then go on with labelled assumptions. For a complex task record source, version or date, claim supported, and conflicts; prefer the source that is more authoritative, current, version-specific and reproducible, and state the conflict and its effect.

Keep a small evidence ledger:
- **Established:** supported by a source or reproducible observation.
- **Derived:** follows from established facts by a visible calculation.
- **Hypothesis:** plausible, not confirmed.
- **Open question:** still needed to choose correctly.

Search results, forum claims and generated text are leads, not proof. A familiar internet design is not an original invention.

### 3. Find slack and overlooked interactions
Look for lawful leverage: interactions between rules or components usually analysed apart; edge cases, parameter regimes, timing, geometry, batching, caching, ordering; hidden bottlenecks and wasted work; constraints that can be removed or measured more cheaply; failure modes that become requirements; mechanisms transferred from another field with the constraint that makes them fit. Call these edge-case opportunities or mechanical leverage, not "vulnerabilities", unless the user runs an authorized security assessment. For a game or simulation, reason from its actual mechanics and stay inside it. Never call an undocumented bug reliable without reproducing it.

### 4. Generate and compare candidates
Match the count to uncertainty and consequence: a baseline plus one or two alternatives for ordinary design; at least three materially different approaches for a novel, high-impact or contested task; never alternatives only to reach a number. For each: core mechanism and why it should work, key assumptions, predicted benefit and cost, the smallest experiment that could disprove it, main failure mode and fallback. Compare by criteria that fit the task (correctness, speed, cost, robustness, simplicity, repeatability, safety, originality of the mechanism), choose after comparing, and keep a simple baseline so the gain can be measured.

### 5. Derive before asserting
Use equations, invariants, state diagrams, pseudocode, complexity or capacity budgets where they clarify the decision; define variables and units; show enough arithmetic to audit. For performance, estimate the limiting resource and its ceiling; separate theoretical from observed throughput, and "faster within quota" from "unlimited".

### 6. Test and try to break it
Test when the environment, inputs, dependencies and permissions are available at reasonable cost; otherwise give a focused validation plan, the expected observations and the exact blocker, and mark the result unverified. Prefer a test that can falsify the design to a demo of the happy path; cover normal behaviour and the edge case that motivated the design; use representative fixtures; for latency, measure a realistic baseline and define "instant" in numbers. Record environment, versions, inputs, baseline and candidate measurements, expected versus observed, reproducible commands, and what was not tested and why. Never claim code was run, a source read or an improvement measured unless it was.

### 7. Audit originality and uncertainty
Separate sourced ingredients from the contribution made here. When originality matters, search the key mechanism (not only the final wording) for prior art; for routine tasks say originality was not investigated. Never claim global novelty from a short search: write "newly constructed for this task; global novelty not established" or "similar mechanisms exist; the adaptation is…". Before finalizing ask: could a source reproduce this answer? Is the novelty in the mechanism, the combination, the parameters or only the wording? Which false assumption would change the result most? What is the cheapest next test?

### 8. Deliver a reproducible result
Use the lightest format that stays auditable; for a substantial task: 1. answer first; 2. problem model (objective, constraints, assumptions, metrics); 3. domain evidence with links; 4. candidate comparison; 5. derivation; 6. implementation (code, steps, configuration); 7. validation and remaining unverified claims; 8. failure modes, signals, mitigations; 9. originality note (sourced, adapted, newly derived); 10. next step. For a simple task keep only what is relevant; do not bury the answer under a research diary.

## Safety and authorization boundary

Game mechanics, sandboxes, toy systems and defensive testing are fine inside their environment. For real systems, security, scraping, accounts or networks act only within the user's authorization, the law, terms of service, access controls and published quotas. Do not help leak data, obtain credentials, exploit third parties, evade detection, defeat paywalls or access controls, or bypass rate limits. If the user asks for "unlimited" or a "small vulnerability" that would defeat a provider's controls, explain the boundary briefly and redirect to compliant leverage: caching, deduplication, batching, bounded concurrency, conditional requests, backoff, local indexing, public datasets, mirrors, self-hosting, or an authorized higher-quota provider. When a legitimate goal comes with an unsafe method, keep the goal and replace only the method (for a tool that shows five videos quickly: the fastest supported data source, query normalization, local metadata caching, deduplication, prefetching, a measured latency budget, and the trade-off between freshness, cache hit rate and provider latency).

## Quality gates

Before presenting: the approach addresses the stated objective, not a nearby one; every critical fact is sourced, calculated or labelled uncertain; research stopped for a reason proportional to the task, with unresolved unknowns named; conflicting or version-sensitive sources are reconciled or reported; alternatives differ materially; any test was feasible and relevant, else the result says it was not tested and why; limitations and authorization boundaries are visible; no source design is presented as original; and the output gives the user something actionable and reproducible.
