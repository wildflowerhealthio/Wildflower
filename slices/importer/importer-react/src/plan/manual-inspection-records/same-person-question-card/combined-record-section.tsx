import { ImportPlan, type PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useId } from 'react'

import { EditRefusalBanner } from '../../record-sheet/resource-editor/edit-refusal-banner.tsx'
import { ResourceJsonField } from '../../record-sheet/resource-editor/resource-json-field.tsx'
import { COMBINED_RECORD_JSON_LABEL } from '../../wording/plan-text.ts'
import { recordFromFileOf } from '../../wording/row-text.ts'
import {
  COMBINED_RECORD_HEADING,
  COMBINED_RECORD_JSON_HELP,
  LAST_GOOD_JSON_LINE,
  notCombinedText,
  SHOW_JSON_LABEL,
} from '../../wording/same-person-question-text.ts'
import * as CombinedRecordDraft from './combined-record-draft.ts'
import { combinedRecordFieldsOf, isFieldEdited } from './combined-record-fields.ts'
import { valuesSetAsideLinesOf } from './values-set-aside-lines.ts'
import { ValuesSetAsideList } from './values-set-aside-list.tsx'
import styles from './combined-record-section.module.css'

/** What {@link CombinedRecordSection} shows and does. */
interface CombinedRecordSectionProps {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan'>
  readonly draft: CombinedRecordDraft.Type
  /** The entries of the records it is made from. */
  readonly ticked: readonly PlanEntry.Type[]
  /** The entries of every record the card lists. */
  readonly entries: readonly PlanEntry.Type[]
  /** Whether the answer is confirmed: a text that does not read then leaves what is imported as it was. */
  readonly isConfirmed: boolean
  /** The JSON was typed in. */
  readonly onDraftChange: (draft: CombinedRecordDraft.Type) => void
  /** The reviewer left the JSON, or answered what it warned of. */
  readonly onDraftDone: (draft: CombinedRecordDraft.Type) => void
}

/**
 * **Combined record**: what the ticked records make together, each field
 * with the files it came from, or "edited" (`combinedRecordFieldsOf`); what
 * they state that it does not use (`ValuesSetAsideList`), but of a field the
 * reviewer changed; and its JSON to
 * edit, in a closed disclosure. Why the text does not read as an edit is
 * said under the disclosure, whether it is open or not.
 */
const CombinedRecordSection = ({
  review,
  draft,
  ticked,
  entries,
  isConfirmed,
  onDraftChange,
  onDraftDone,
}: CombinedRecordSectionProps): JSX.Element => {
  const headingDomId = useId()
  const helpDomId = useId()
  const {
    built: { combination, recordsToCombine },
    refusal,
    text,
  } = draft
  // A line says which value is used, which an edit of that field makes untrue.
  const valuesSetAsideLines = valuesSetAsideLinesOf(
    review,
    combination.valuesSetAside.filter(
      ({ field, reason }) =>
        !isFieldEdited(draft, field) &&
        !(reason._tag === 'AnotherVariantStands' && isFieldEdited(draft, reason.standingVariant))
    )
  )
  const keptEntry = ImportPlan.get(review.plan, recordsToCombine.terminal)
  return (
    <section aria-labelledby={headingDomId} className={styles['combined-record-section']}>
      <h4 id={headingDomId} className={styles['combined-record-section__title']}>
        {COMBINED_RECORD_HEADING}
      </h4>
      <dl className={styles['combined-record-section__fields']}>
        {combinedRecordFieldsOf(review, draft, ticked, entries).map(
          ({ field, term, value, from }) => (
            <div key={field} className={styles['combined-record-section__field']}>
              <dt className={styles['combined-record-section__term']}>{term}</dt>
              <dd className={styles['combined-record-section__value']}>
                {value}
                {from === '' ? null : (
                  <span className={styles['combined-record-section__from']}> · {from}</span>
                )}
              </dd>
            </div>
          )
        )}
      </dl>
      <ValuesSetAsideList lines={valuesSetAsideLines} />
      {(combination.isCombined ? Option.none() : keptEntry).pipe(
        Option.map((kept) => (
          <Notice key="not-combined" tone="warning">
            {notCombinedText(recordFromFileOf(review.readAt, review, kept))}
          </Notice>
        )),
        Option.getOrNull
      )}
      <details className={styles['combined-record-section__json']}>
        <summary>{SHOW_JSON_LABEL}</summary>
        <p id={helpDomId} className={styles['combined-record-section__help']}>
          {COMBINED_RECORD_JSON_HELP}
        </p>
        <ResourceJsonField
          aria-label={COMBINED_RECORD_JSON_LABEL}
          aria-describedby={helpDomId}
          value={text}
          onChange={(event) => {
            onDraftChange(CombinedRecordDraft.withText(draft, event.target.value))
          }}
          onBlur={() => {
            onDraftDone(draft)
          }}
          rows={18}
        />
      </details>
      {refusal.pipe(
        Option.map((shown) => (
          <div key="refusal" className={styles['combined-record-section__refusal']}>
            <EditRefusalBanner
              refusal={shown}
              onGoBack={() => {
                onDraftDone(CombinedRecordDraft.withLastRead(draft))
              }}
              onKeepAnyway={() => {
                onDraftDone(CombinedRecordDraft.withEditedShortenedValuesKept(draft))
              }}
            />
            {isConfirmed ? (
              <p className={styles['combined-record-section__help']}>{LAST_GOOD_JSON_LINE}</p>
            ) : null}
          </div>
        )),
        Option.getOrNull
      )}
    </section>
  )
}

export { CombinedRecordSection }
