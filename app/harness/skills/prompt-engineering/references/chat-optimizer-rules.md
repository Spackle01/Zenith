# Chat Prompt Optimizer Rules (Zero-Placeholder Mode)

Adapted from `github/awesome-copilot/skills/prompt-optimizer` and `msimchowitz/writing-skills/prompt-improving`.

## Two Hard Rules

1. **NO PLACEHOLDERS. EVER.**
   - Never output `[paste X here]`, `[your content]`, `{topic}`, `<your_input_here>`, `[INSERT Y]`, or `___`.
   - The user must be able to copy, paste, and hit send immediately.
2. **Ship a Finished Prompt in Both Cases:**
   - **Case A (user gave real content):** bake the content directly into the optimized prompt inside the code block.
   - **Case B (user described a task class without content):** write a self-contained prompt that either (a) asks the LLM to request the specific inputs first ("Before drafting, ask me for X, Y, Z"), or (b) sets up the next turn ("I will paste a batch of emails next; for each one...").

## Style Preservation & Output Format

- Preserve the user's natural voice and intent; avoid robotic corporate preambles or prompt-engineering jargon.
- Match prompt register to desired output style (prose prompt -> prose output; minimal markdown prompt -> minimal markdown output).
- Deliver the optimized prompt in a single copyable block; only include a short changelog if the user asked for explanation or trade-offs.
- Before delivering, scan the entire output for `[`, `{`, or `<...your...>` placeholders and eliminate every one.
