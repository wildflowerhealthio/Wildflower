/**
 * The entries a newer launcher wrote that this build hides, as the page
 * names them, `hidden` of them: "1 item from a newer version of the
 * launcher", or "2 items …".
 */
const hiddenEntriesPhraseOf = (hidden: number): string =>
  hidden === 1
    ? '1 item from a newer version of the launcher'
    : `${hidden} items from a newer version of the launcher`

export { hiddenEntriesPhraseOf }
