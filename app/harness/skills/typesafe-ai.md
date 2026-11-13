---
id: typesafe-ai
title: TypeSafe / Jev decision models
use: Build with a System One decision model (TypeSafe Jev): judgments as typed questions, the decision in code, state and criteria that survive audit.
sources: TypeSafe skill https://github.com/typesafe-ai/skills/blob/main/skills/typesafe-ai/SKILL.md (MIT); docs.typesafe.ai
---

Jev answers typed questions about a state: a `choice` from options, a `noul` (probability a statement is true), a `score` on levels, a `box` in an image. It writes no text. Answers come back with probabilities for your code to act on.

**Judgments from Jev, decisions in code.** Write the truth table first: what the app shows, selects, sends or hands off, and which judgments those depend on. Ask for the judgments, not the decision. "Should this be escalated?" is at the wrong layer; ask "Does the customer sound frustrated?", "Is a refund mentioned?", then put the rule in code where it is visible and testable. Arithmetic, dates, lookups and policy belong in code.

**State — the human test.** A smart person shown only this state and this question should answer at a glance. Give what a person would look at: who said what, the full thread, names rather than ids, the item in question rather than the whole catalogue. State facts already known ("all replies came after the refund") instead of making the model re-derive them. Every field must be relevant: irrelevant detail, or an empty list, changes answers to other questions. Structure it as JSON with descriptive keys and refer to paths in backticks. Truncate only where the cut loses nothing.

**Questions — one judgment each.** Ask the concrete observable thing ("Is a SQL query built by string concatenation here?") rather than a risk ("Are there injection risks?"). Beware "or" and "and": split them. One rule per question. Name the subject directly in the question instead of relying on an id defined elsewhere. Questions cannot see each other or each other's answers; shared context goes in the state, context only one question needs goes in that question. Write plainly: no preambles, no "consider X, Y, Z", no output-format instructions, no double negatives, no presuppositions ("the next step"). If two outcomes keep being confused, say in the criteria which specific case separates them.

**Criteria.** Option names are sent to the model and should describe content (`refund_request`, `shipping_delay`), not positions (`A`, `option_1`). Keep options distinct and concrete; split an option that covers several meanings. Describe each Score level as a situation that stands alone ("The customer mentions a minor inconvenience"). Describe a Noul's false criterion as a concrete situation ("the package arrived on time"), not "not late". Ask about the null case with a companion Noul ("Does `message` name any of our products?") rather than a "none of the above" option. When more than one thing can be true, use one Noul per statement instead of one Choice.

**Requests.** Bundle every question that shares a state into one request: questions are cheap, run in parallel, and the state is paid for once. Ask speculatively: include a question whose answer code may ignore, and let code handle the condition. Use a second request only when code needs an answer to build the next state, a field misleads another question, or questions need separate versioning.

**Answers.** Confidence measures how concentrated a distribution is, not how likely the answer is correct: rarely the gate. A probability is the likelihood that answer is correct. The top Choice option, or the Score's position, is a good default. For a Noul, 0.7 and 0.3 are good starting thresholds (yes / not settled / no), with the band given its own outcome in the truth table. A Noul near 0.5 means the state does not settle the question. For a Score, look at the level distribution before reading a value: the position can hide two peaks. Do the probability math in code, never ask Jev for arithmetic.

**Test before integrating.** Send representative, hard and negative cases to the live API with the user's permission and a stated budget (cents). Compare wordings as separate questions in one request over the same state, read individual answers, keep the exact payloads, and check changes against cases not used while tuning. When an answer looks wrong, in order: the payload as sent; the state against the human test; whether the right answer was among the options; whether the question is too broad; the wording.

**Yellow flags.** Criteria naming specific test items or gaining a clause per failure, caveats that explain a model quirk, thresholds fitted to cases, tests asserting an exact probability, code quietly overriding answers: all signs of prompt gymnastics that break on new inputs and the next model version. Fix the state, split the question, or move the logic into code.

Docs: https://docs.typesafe.ai (index: /llms.txt). Endpoint: `POST https://api.typesafe.ai/v1/systemone`.
