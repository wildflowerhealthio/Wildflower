import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Match } from 'effect'
import type { JSX } from 'react'

import { changedFieldsHeadline, EDIT_DECIDES_LINE } from '../../wording/plan-text.ts'
import type { ChosenContribution } from './use-chosen-contribution.ts'
import styles from './chosen-contribution-headline.module.css'

/**
 * The line at the top of **Changed fields**, by what decides the record's
 * content: for `TakenFields`, how many fields the merge takes of how many
 * differ, muted when it takes none; for a `Rewrite`, "Your edit decides
 * this record's content."
 */
const ChosenContributionHeadline = ({
  contribution,
  fileTitle,
}: {
  readonly contribution: ChosenContribution
  /** The title of the file the record is from (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
}): JSX.Element =>
  Match.value(contribution).pipe(
    Match.tagsExhaustive({
      TakenFields: ({ takenShare, isIntoImported }) => (
        <p
          className={cn(
            styles['chosen-contribution-headline'],
            styles['chosen-contribution-headline--taken-fields'],
            takenShare.share === 'None' ? styles['chosen-contribution-headline--none-taken'] : null
          )}
        >
          {changedFieldsHeadline({ ...takenShare, isIntoImported, fileTitle })}
        </p>
      ),
      Rewrite: () => <p className={styles['chosen-contribution-headline']}>{EDIT_DECIDES_LINE}</p>,
    })
  )

export { ChosenContributionHeadline }
