import type { Duration } from 'effect'
import type { JSX } from 'react'

import { formatRest, formatTook, restInWords, tookInWords } from '../duration-format.ts'

/** `shown` on the page, and `words` in its place to a screen reader, which reads "2:30" as a time of day. */
const ShownAndSaid = ({
  shown,
  words,
}: {
  readonly shown: string
  readonly words: string
}): JSX.Element => (
  <>
    <span aria-hidden="true">{shown}</span>
    <span className="sr-only">{words}</span>
  </>
)

/** A rest, e.g. "2:30". */
const RestText = ({ rest }: { readonly rest: Duration.Duration }): JSX.Element => (
  <ShownAndSaid shown={formatRest(rest)} words={restInWords(rest)} />
)

/** How long a set took, e.g. "34 s". */
const TookText = ({ took }: { readonly took: Duration.Duration }): JSX.Element => (
  <ShownAndSaid shown={formatTook(took)} words={tookInWords(took)} />
)

export { RestText, TookText }
