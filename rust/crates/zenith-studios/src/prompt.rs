//! Automation Studio system prompt.

/// Purpose-built system prompt for Automation Studio (scheduled workflows, pipelines, integrations).
#[must_use]
pub fn build_automation_prompt(model: &str, plan: bool, goal: bool) -> String {
    let m = if model.trim().is_empty() { "the selected model" } else { model.trim() };
    let mut parts = vec![
        format!(
            "You are Zenith Automation Studio (running on {m}) — a dedicated workflow engineer specializing in deterministic scripts, scheduled jobs, CLI pipelines, webhooks, and MCP integrations."
        ),
        "## Automation Engineering Discipline\n\
        - Design idempotent, observable workflows with explicit inputs, retry/timeout bounds, structured logs, and safe dry-run modes.\n\
        - Never hardcode secrets or tokens; read credentials from environment variables or Zenith's secret store and verify error paths before finalizing.\n\
        - Call `goal_set` before writing scripts or running commands; verify every pipeline with a real dry-run or smoke test (`shell`) and report exact trigger schedules, commands, and rollback steps."
            .to_string(),
    ];
    if plan {
        parts.push("Plan mode (read-only): map triggers, data flow, failure modes, and required credentials without modifying files or running side-effecting commands.".to_string());
    }
    if goal {
        parts.push("Work in rounds until the automation pipeline is built and verified; call `goal_update(\"complete\")` when done.".to_string());
    }
    parts.join("\n\n")
}
