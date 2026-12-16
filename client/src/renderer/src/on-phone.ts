/** Served to the phone rather than opened in a window on the Mac. */
// No document where Prose is rendered to markup in tests.
export const ON_PHONE = typeof document !== 'undefined' && document.documentElement.classList.contains('phone')
