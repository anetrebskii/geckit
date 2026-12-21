# Repeating job versions

Use `geckit shortcuts list` to find a job ID. Run `geckit shortcuts history --id <id>` to read locally recorded definitions from oldest to current. Each entry contains the version, when GeckIt first recorded it, and the saved definition. An existing job starts at v1 when first recorded. Unknown IDs report “Unknown shortcut ID.” A manual-only shortcut or one-time prompt returns an empty list. Deleting the job removes its definition history.

A saved change, including pause or resume, advances the version. Running the job, cancelling an edit or saving unchanged settings keeps the number. A run started under v2 keeps v2 after an edit or restart.

Slack announcements and Discord thread titles start with `[v2] Review` for a job named Review. The first result starts with `[v2] ` followed by the answer. Replies and stored answers stay unchanged. Existing delivery errors and retry behavior apply. No new controls, dialogs or loading states on desktop or phone.
