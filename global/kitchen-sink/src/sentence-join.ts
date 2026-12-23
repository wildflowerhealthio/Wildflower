/**
 * Join parts into an English sentence list via `Intl.ListFormat` — `"a"`,
 * `"a and b"`, `"a, b, and c"` (long conjunction style, Oxford comma).
 *
 * English-only by design (the formatter is fixed to `en`) — a label helper for
 * UIs whose copy is English, not a localization seam.
 */
const formatter = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

const sentenceJoin = (parts: readonly string[]): string => formatter.format(parts)

/** A piece of a sentence list: one of its parts (`element`), or the text between two (`literal`), such as `" and "`. */
type SentencePiece = ReturnType<typeof formatter.formatToParts>[number]

/**
 * {@link sentenceJoin}'s list in its pieces, in order, for a caller that sets
 * its parts apart from the text between them. Their values joined are what
 * `sentenceJoin` gives.
 */
const sentencePiecesOf = (parts: readonly string[]): readonly SentencePiece[] =>
  formatter.formatToParts(parts)

export { sentenceJoin, sentencePiecesOf }
export type { SentencePiece }
