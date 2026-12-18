import { useState } from 'react'
import { InlineSpinner, LinkButton, WidestLabel } from '@wildflowerhealthio/react-tundraish'

/** An Import button beside its line, as wide while it imports as before. */
export const BusyButton = () => {
  const [isImporting, setImporting] = useState(false)
  const importing = (
    <>
      <InlineSpinner />
      Importing…
    </>
  )
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, maxWidth: 480 }}>
      <span className="text-body-3" style={{ flex: 1 }}>
        12 records to add
      </span>
      <button
        type="button"
        className="button-2 filled"
        aria-busy={isImporting}
        onClick={() => setImporting((previous) => !previous)}
      >
        <WidestLabel alternates={['Import', importing]}>
          {isImporting ? importing : 'Import'}
        </WidestLabel>
      </button>
    </div>
  )
}

/** A link toggling between two words, the text after it staying put. */
export const Toggle = () => {
  const [isShown, setShown] = useState(false)
  return (
    <p className="text-body-3">
      12 same as existing ·{' '}
      <LinkButton onClick={() => setShown((previous) => !previous)}>
        <WidestLabel alternates={['Show', 'Hide']}>{isShown ? 'Hide' : 'Show'}</WidestLabel>
      </LinkButton>{' '}
      · then the next line
    </p>
  )
}

/** A count, reserving for the label at 1 and at the most the page can show. */
export const Count = () => {
  const [count, setCount] = useState(12)
  const labelOf = (n: number) => `${n} ${n === 1 ? 'record needs' : 'records need'} a decision`
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <LinkButton onClick={() => setCount((previous) => (previous > 1 ? previous - 1 : 12))}>
        <WidestLabel alternates={[labelOf(1), labelOf(12)]}>{labelOf(count)}</WidestLabel>
      </LinkButton>
      <button type="button" className="button-2 filled" disabled>
        Import
      </button>
    </div>
  )
}
