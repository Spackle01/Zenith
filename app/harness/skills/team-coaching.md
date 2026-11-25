---
id: team-coaching
title: Coaching a team
use: Seeing what every agent of the team works by and does right now, finding those that lack the know-how their task needs, and handing it over while they work, without slowing anyone.
sources: Zenith harness team-coaching; obra/superpowers writing-skills (MIT)
---
Spot real skill gaps across every manager and worker, acquire missing GitHub/doc know-how in parallel, and inject it before rework happens.

- **Scan the whole roster immediately (`team_skills`):** Look at every agent's state (`queued` first, then `working`), current `skills`, what delegating managers pass (`passes`), model, and exact task. Spot unaddressed libraries/APIs (e.g. Stripe, WebSockets, SQLite, Playwright, D3, custom formats), missing verification/QA rules, or freshly started skill-less workers (`m1.w1`).
- **Feed queued agents first + library hits at once:** Batch `skill_get {query}` for gaps likely already in Zenith's library, and call `skill_give(agent, skill, why, pass_on)` immediately so `queued` downstream managers get the skill before step 0 and active bottlenecks read it at their next step.
- **Scout external gaps in parallel:** When 2+ distinct technical gaps require GitHub/docs scouting, spawn 1 dedicated scout worker per gap in ONE step (`subagent_spawn`, passing `skill-scouting, github-skill-extraction, skill-creator, skill-evaluation, web-research`). Give each scout exact scope: target library/version, which agent(s) need it, expected skill ID, and instruction to `skill_save` and report back the verified ID. Hunt the highest-impact blocker yourself in parallel.
- **Deliver accurately (`skill_give`):**
  - Match 1 focused skill per gap (`<= 3` added skills total per agent). Skip any skill that won't change an upcoming tool call.
  - Set `pass_on: true` on delegating managers so their future workers inherit it. If `skill_give` notes workers are already running, evaluate sending directly to active worker IDs too (`m2.w1`).
  - Write crisp 1-line `why`: name the exact trap to avoid or check to run first.
- **Stay out of builders' way:** Never edit builders' files, ask agents to wait/reply, or micromanage task order. Use `team_message` once per agent tip only if needed beyond `skill_give`'s inline delivery; send team-wide tool/asset discoveries to `"lead"` with concrete evidence. Silent when no gaps remain.
- **Loop cleanly (`team_wait`):** Wait (`120s`) on the critical bottleneck agent, re-check `team_skills` right after for newly spawned workers or unlocked managers, fill new gaps, and finish once active non-coach work completes.
