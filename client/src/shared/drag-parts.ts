/** What the styles make a handle for moving the window, or a hole in one, by the classes they are named by. */
export const DRAG_PARTS = [
  '.drag', '.no-drag', '.welcome-drag', '.side-grip', '.dock-grip', '.panel-grip', '.board-search-away', '.talk-scrim', '.nav-toggle-hole', '.manager-title-edit', '.shortcut-history-link', '.shortcut-history', '.shortcut-crumb',
  ...['.place-head', '.team-bar', '.shortcut-list-head', '.shortcut-editor-head', '.manager-toolbar', '.manager-work-head', '.manager-side-head'].flatMap((bar) => [bar, `${bar} :is(button, input, label)`]),
]
