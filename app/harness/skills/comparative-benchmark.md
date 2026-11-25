---
id: comparative-benchmark
title: Comparative benchmark
use: Compare tools, libraries, vendors, architectures, or designs systematically with shared rubrics and reproducible trade-offs
sources: affaan-m/everything-claude-code benchmark-methodology & competitive-platform-analysis (MIT)
---
Evaluate options against shared, transparent criteria rather than cherry-picking features or repeating marketing claims.

- **Lock candidates cleanly:** Define the comparison set (the incumbent/baseline plus 2–4 credible alternatives) and state why each belongs.
- **Shared scoring criteria:** Choose 5–7 criteria tied directly to the user's goal (e.g., correctness, latency, bundle size, maintenance, licensing, cost, ecosystem fit) and assign explicit evidence anchors before scoring.
- **Apples-to-apples conditions:** Compare metrics measured under matching hardware, dataset sizes, pricing tiers, or versions; convert units so every column shares one baseline.
- **Check failure modes and switching cost:** Record real limits alongside strengths: hidden quotas, license restrictions, cold starts, breaking upgrade paths, or vendor lock-in.
- **Test locally when feasible:** For algorithms, libraries, or queries that run in this workspace, run a tiny reproducible benchmark on representative fixtures and report baseline vs. candidate numbers.
- **Decision output:** Lead with a concise summary matrix and clear conditional recommendation ("Pick A when X; pick B when Y"), plus what new fact would flip the choice.
