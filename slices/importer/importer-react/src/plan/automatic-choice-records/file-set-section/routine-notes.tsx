import type { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { type JSX, useState } from 'react'

import { routineNotesLine } from '../../wording/plan-text.ts'
import { FoldLine } from '../fold-line.tsx'
import styles from './routine-notes.module.css'

/** What {@link RoutineNotes} shows. */
interface RoutineNotesProps {
  /** A file set's routine notes, in the order noted: at least one. */
  readonly notes: readonly FileSetNote.Type[]
}

/**
 * A file set's routine notes, in one card: a fold line saying how many there
 * are, folded by default, and the notes under it, one plain line each, once
 * it is unfolded. Whether it is unfolded is its own state, so it survives a
 * choice, as its section is keyed by its file set.
 */
const RoutineNotes = ({ notes }: RoutineNotesProps): JSX.Element => {
  const [isUnfolded, setUnfolded] = useState(false)
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  return (
    <div className={styles['routine-notes']}>
      <FoldLine
        line={routineNotesLine(notes.length)}
        isUnfolded={isUnfolded}
        onToggle={handleToggleFold}
      />
      {isUnfolded ? (
        <ul className={styles['routine-notes__list']}>
          {notes.map((note, index) => (
            // A decode may note one thing twice, and a note never moves, so its place keys it.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            <li key={index}>{note.text}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export { RoutineNotes }
export type { RoutineNotesProps }
