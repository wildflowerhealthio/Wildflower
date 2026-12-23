import { sentencePiecesOf } from '@wildflowerhealthio/kitchen-sink'
import { Fragment, type JSX } from 'react'

import { Code } from './code.tsx'

/** `fileTitles` in a sentence, each set in its own `Code`: "`a.pdf` and `b.har`". */
const FileTitles = ({ fileTitles }: { readonly fileTitles: readonly string[] }): JSX.Element => (
  <>
    {sentencePiecesOf(fileTitles).map(({ type, value }, index) => (
      // The pieces have no identity but their place: the text between two titles repeats.
      // oxlint-disable-next-line react/no-array-index-key
      <Fragment key={index}>{type === 'element' ? <Code>{value}</Code> : value}</Fragment>
    ))}
  </>
)

export { FileTitles }
