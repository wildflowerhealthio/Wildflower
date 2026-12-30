import { Fragment, type JSX } from 'react'

import { Code } from '../code.tsx'

/** How file titles are joined in a sentence: "a.pdf and b.har", "a.pdf, b.har, and c.har". */
const sentenceList = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

/** `fileTitles` in a sentence, each set in its own `Code`: "`a.pdf` and `b.har`". */
const FileTitles = ({ fileTitles }: { readonly fileTitles: readonly string[] }): JSX.Element => (
  <>
    {sentenceList.formatToParts(fileTitles).map(({ type, value }, index) => (
      // The parts have no identity but their place: the text between two titles repeats.
      // oxlint-disable-next-line react/no-array-index-key
      <Fragment key={index}>{type === 'element' ? <Code>{value}</Code> : value}</Fragment>
    ))}
  </>
)

export { FileTitles }
