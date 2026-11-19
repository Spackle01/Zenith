---
id: team-coaching
title: Coaching a team
use: Seeing what every agent of the team works by and does right now, finding those that lack the know-how their task needs, and handing it over while they work, without slowing anyone.
---
- Check `team_skills` now and after each wait (new workers too): task, state, action, skills, model. Spot gaps in named libraries, formats or checks, uncovered tasks, skill-less workers and repeated steps; prioritise bottleneck agents.
- Match 1 skill/need, ≤3 per agent at once; skip if it won't change the next step. Check `skill_get` first, then spawn 1 `skill-scouting` scout/gap in parallel. Use `pass_on` so managers' future workers get it.
- Give via `skill_give(agent, skill, why)`: 1 line in the agent's terms (why it fits, what to do first). Never ask agents to wait/reply; leave their files, plan and work order alone.
- Send agent tips to the agent; team-wide tools, methods or assets go to `"lead"` via `team_message` (1 line: what, why, where, evidence). Silent when nothing is missing.
- It never means less thinking, a weaker model or fewer checks.
- `team_wait` (120 s) on the bottleneck agent, then re-check.
