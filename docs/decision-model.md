# The decision model (TypeSafe Jev): what it is, what it buys, and how Zenith uses it

Jev is TypeSafe's "System One" model. It writes no text: you send a state and typed questions and get
typed answers with probabilities back — a `choice` from options you list, a `score` on a rubric, a `noul`
(probability that a statement is true). One request evaluates every question in parallel, so asking ten
more barely moves the latency. List price is $42 per billion input tokens ($0.042 per million), output is
free, and most calls land in roughly 100–500 ms ([models](https://docs.typesafe.ai/models),
[API](https://docs.typesafe.ai/api/system-one), [fan-out](https://docs.typesafe.ai/patterns/fan-out)).

## What the research says

- **It cannot make an LLM generate faster.** There is no drafter, no verifier, no speculative decoding:
  the speed comes from deleting the generation step and reading probabilities over a closed answer set.
  TypeSafe says so itself: Jev is "not a drop-in replacement for the LLM behind Claude Code, Cursor,
  opencode…" ([coding agents](https://docs.typesafe.ai/introduction/coding-agents)).
- **The headline numbers are workflow-level and generous.** "193.6× faster, 444.6× cheaper" is the widest
  single-task gap in TypeSafe's own four workflow evals, against baselines wrapped in TypeSafe's adapter,
  with reference labels averaged from two frontier models and runs from laptops
  ([evals](https://evals.typesafe.ai/), [claims analysis](https://github.com/gsaini/system-one-models-getting-started/blob/main/docs/claims.md)).
  Independent tests report roughly **5–25× faster**, accuracy on par or slightly worse, and confident
  errors.
- **Calibration is real but not a guarantee.** A pre-registered 799-decision study measured ECE 0.045
  (95% CI 0.031–0.068), inconclusive against a 0.05 line, with accuracy 6.6 points below a frontier
  flash model; a calibration audit found Choice badly overconfident while Noul is roughly honest
  ([Zenodo 23287930](https://zenodo.org/records/23287930), [Zenodo 23175660](https://zenodo.org/records/23175660)).
  TypeSafe's own docs say calibration is measured across groups, not per answer.
- **Where it does pay:** high-volume, narrow, repeated decisions — routing, triage, gating, classification,
  scoring — especially in a cascade where the uncertain tail escalates to an LLM. The docs' own cookbook
  measures 13 questions in one call at 11.8× faster and 12.2× cheaper than 13 calls, and a cascade at a 3%
  escalation rate reaching 94.9% correct for $0.26 per 1,000 tasks against $1.89 for the reasoning model
  alone ([parallel questions](https://docs.typesafe.ai/cookbooks/parallel_questions),
  [cascade](https://docs.typesafe.ai/cookbooks/sde_cascade)).
- **Failure modes are judgement, not format.** Types are guaranteed by construction; the answers are not.
  The trolley-problem test found answers flipping with description order, and 16 of 48 phrasings saved the
  server over 20 people ([zachlandes](https://zachlandes.com/trolley-problem)). Narrow, decomposed
  questions are the documented fix: one study moved accuracy from 62.6% to 95.0% by splitting one question
  into five.

## What Zenith does

| Piece | Where | What it does |
|---|---|---|
| Provider of kind `decision` | `app/providers.cjs` | TypeSafe is a provider with no chat endpoint; its key is verified against `GET /v1/models`, encrypted with the OS keychain, and never reaches a renderer. It never appears in the model catalog. |
| Client | `app/decision.cjs` | `POST /v1/systemone` with `model`, `state`, typed `questions`; validates question shape (2–255 options, 2–10 levels, ≤32 questions), 25 s timeout, maps 401/429 to plain errors. `decision.json` holds `{enabled, model}`. |
| Settings | `settings.html` · `Model Providers > Decision model` | One card: **TypeSafe Jev**, a `Decisions` tag, Connect + key. Connecting switches the model on once; the switch "Agents may ask it" can turn it off again. |
| Tool | `app/harness/decision-tools.cjs` | `decision_ask { state, questions[] }` returns one line per answer with probabilities and the round-trip time. Writes no text, so it cannot summarize or build. |
| Handing it out | `app/swarm.cjs` `toolsOf`, `decisionGrant` | The lead gets `decision_ask` and `decision_grant`; a manager gets both when it has workers; a **worker starts with `decision_ask`** and its manager passes `decision: false` at spawn for a piece that is pure building, writing or exploration. A grant applies from the agent's next step and can be changed with `decision_grant`. |
| Skill | `app/harness/skills/typesafe-ai.md` | TypeSafe's own agent skill, adapted: judgements not decisions, the human test for state, one judgement per question, criteria, speculative fan-out, 0.7 / 0.3 thresholds, live-API testing and the yellow flags. Agents can be given it as a skill; the lead's prompt names it. |
| Prompt | `chat.cjs` `DECISION`, `swarm.cjs` `promptFor` | Leads and managers are told to grant it where work is many small bounded judgements and to withhold it from pure building and writing: "do not hold back, but do not hand it to everyone". |

Nothing is global: `harness.defsFor` only adds the tool when the caller opted in (`opts.decision`,
`opts.grant`), which `swarm.toolsOf` derives per agent. Plan mode never gets it (read-only tools only).

## Deliberately not done

- **No routing of the main model through Jev.** It cannot answer a user turn or emit a tool call; trying to
  use it as a chat model is the one thing TypeSafe says it is not.
- **No automatic "speed" switch that silently replaces LLM steps.** Every use is an explicit tool call made
  by an agent that judged the step bounded, so a wrong decision is visible in the transcript and can be
  corrected by the same agent.
- **No auto-grant to every agent.** A worker that writes or explores all turn would only carry an unused
  tool; a grant costs a tool schema on every step and invites lazy decisions where generation is the work.
- **No answer caching.** The same state and question could be cached, but the caller decides whether a
  repeated question is the same question; caching that silently would hide drift.

## Measured here

Live calls against `jev-latest` with the connected key, from this app:

- one `noul` (settings test): 173 ms, 289 input tokens;
- four questions in one call (two Choice, two Noul) from a real chat turn: **206 ms** end to end, answers
  returned in the reply;
- a team job: the lead started one manager, the manager spawned one worker, and that worker labelled six
  support messages with **one** `decision_ask` call of six Choice questions; the manager reported the
  counts. No extra model turn was spent on the classification.

At $0.042 per million input tokens, a call of that size costs about $0.00002 — the saving is the model
turn it replaces, not the price of the call.

A status question ("are you connected to a decision model?") is answered directly: 2.1 s, no call, where
the first version spent a test call and let the reply report the decision model's own latency. A batch of
four labels takes 4.1 s with one call of four questions. The rule is in the prompt and in the tool
description: no call to answer a question about the system, to test that it works, or for a single
judgement the model can make itself.

## Limits

- Hosted only: no open weights, no self-host. The request leaves the machine, so a grant is also a
  data-sharing decision — states should carry what the questions need, not the whole transcript.
- 64k tokens per request / 32k per question by default (262k with TypeSafe's long-context header).
- Model versions move (`jev-1.13.0`, `jev-1.14.0`, alias `jev-latest`); the settings card stores the alias,
  and `decision.cjs` accepts a different `model` per call.
- Jev is weak at counting, arithmetic and dates, and degrades when the state carries detail the question
  does not need — keep states small and questions narrow.

## Tests

`test/harness.test.cjs` section **O** checks the gating: no agent gets `decision_ask` without a grant, a
granted agent does not get the granting tool, the lead and managers do, plan mode stays read-only, and the
decision provider is listed as its own kind apart from chat providers.
