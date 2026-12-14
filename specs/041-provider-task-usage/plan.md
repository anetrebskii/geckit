# Plan

Read the [design handoff](design.md). Add an optional `LlmProvider.taskUsage` query and expose it through the existing GeckIt core and renderer bridge. Keep the plugin API version and existing quota methods. Read local native token records, aggregate by the task’s provider ID and reuse compact parsed measurements for unchanged files. Verify with offline fixtures and the existing provider loader tests.
