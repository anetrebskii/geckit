# Repeating job history preview

Start the [shortcut fixture](../../client/test/browser/shortcut-employees/README.md). Open [Desktop](http://127.0.0.1:5202/test/browser/shortcut-employees/index.html?edit=manager-paused) or [Phone](http://127.0.0.1:5202/test/browser/shortcut-employees/index.html?edit=manager-paused&phone=1&theme=dark). Select History, expand the first recorded version and close the dialog. The preview uses the production components and synthetic job data.

In v3, “new” and “reminders” appear struck through, “tasks” appears highlighted and “Include links.” appears once on its own line. Expand v1 to see plain text without change marks.

For a [manual shortcut](http://127.0.0.1:5202/test/browser/shortcut-employees/index.html?edit=review), check v2 and History on desktop and with `&phone=1`. “Pending” replaces “open” in the prompt. The initial version omits timetable controls.
