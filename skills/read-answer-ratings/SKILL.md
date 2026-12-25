---
name: read-answer-ratings
version: 1
description: Explain what GeckIt stores when people rate assistant answers with 👍 or 👎, and answer questions about the ratings from `geckit ratings` - which models, skills or modes get good or bad answers, why answers were marked bad, and how many were rated.
---

# Read answer ratings

## Purpose

People rate a final answer in GeckIt with 👍 or 👎. GeckIt saves how every final answer was made, so ratings can be compared across models, skills, versions and modes. Use this skill to say what is stored and to answer questions from the stored data. Changing or deleting ratings is left to the people who gave them.

## Inputs

- The question: what is stored, or what the ratings say about a model, skill, mode, project, person or period.
- `{{said}} ratings` prints, for the last 30 days, totals and up/down counts per model and per skill, and the reasons for 👎.
- `{{said}} ratings --json` prints one JSON line per answer. `--rated` keeps only rated answers, `--since 2026-12-01` or `--since 7d` sets the period.
- The data stays on the computer that ran the conversations, in `ratings.jsonl` in GeckIt's data folder. Read it through the command, not the file.

## What is stored

For every final answer when it finishes, rated or not (progress updates are not answers):
- `at`, `session` (the conversation), `answer` (the answer's id), `root` (the project folder, `ssh://<host>` for a host);
- `provider`, `model`, `reasoning` (effort), `mode` (manual, auto or plan), `tool` (the assistant program's version, where known);
- `app.version` and `app.channel` (GeckIt's version and update channel);
- `skills`: each skill used, with `version` and `kind` (`skill` declared version, `plugin` version, `sha256` of SKILL.md, or `unknown`), and `inferred` when its use was not confirmed;
- `employee` (the assigned employee's ID), `manager` (a Manager answer), `asker` (who sent the message: `client` device ID and `user` account ID);
- `turn.ms` (how long the turn took), `turn.tools` (tool calls), `turn.cards` (questions and permission cards), `cost.amount` and `cost.currency` for the turn, `context.used` and `context.window` (tokens).

For every rating: the answer, `kind` (`up` or `down`, or `null` when taken back), `reason` for a 👎 (`wrong`, `incomplete`, `ignored` instructions, `long`, `unsafe` action), `by` (device and account IDs), `role` (`asker`, `assignee` or `other`) and `at`. Each account, or each device with nobody signed in, has one rating per answer. The last one counts.

No answer text, prompt or file content is stored. Names are not stored either: IDs are matched to people by GeckIt.

## Work

1. For "what is stored", answer from the section above. Do not run anything.
2. For a question about the ratings, run `{{said}} ratings` with the period asked for. When the summary does not answer it, run `--json` and count from the lines, for example with `jq`. Answers recorded before ratings existed show as model `unknown`.
3. Compare as a share of rated answers, and say how many there are. Ten ratings say little.

## Unknowns

- No `ratings.jsonl` or no answers in the period: say nothing was recorded in that period.
- A conversation on another computer has its ratings there. Say which computer to ask.
- Do not guess a rater's name from an ID. Say the ID, or that GeckIt shows names in the conversation.

## Output

In the person's language: the answer first, with the counts it rests on and the period. Name models and skills as the command prints them. Point out a small sample.

## Verification

The counts you give match the command's output for the same period. Every field you describe is listed in "What is stored".
