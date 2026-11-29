import { type FhirResource, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import {
  IncomingRecord,
  PlannedRecord,
  RecordChoice,
  type RecordKey,
  MatchedRecord,
  type PossibleMerge,
} from '@wildflowerhealthio/importer-core'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, RadioCard, RadioCardGroup } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, type HashSet, Match, Option } from 'effect'
import { type JSX, memo, type ReactNode, useId, useState } from 'react'

import { DifferencesTray } from './differences-tray.tsx'
import * as ExistingRecordQuery from './existing-record-query.ts'
import * as FieldValueText from './field-value-text.ts'
import { FieldValue } from './field-value.tsx'
import * as MergeDifferences from './merge-differences.ts'
import { PlanExistingPicker } from './plan-existing-picker.tsx'
import {
  ADDS_IDENTIFIER_LEAD,
  CHOOSE_ANOTHER_EXISTING_LABEL,
  DecisionMatches,
  decisionMetaLine,
  DONT_ADD_LABEL,
  dontAddOutcome,
  existingKicker,
  IMPORTED_KICKER,
  KICKER_SEPARATOR,
  SAVE_AS_NEW_LABEL,
  saveAsNewOutcome,
  selectRecordLead,
  selectRecordTitle,
  USE_EXISTING_LABEL,
  existingRecordOutcome,
} from './plan-text.ts'
import * as RecordText from './record-text.ts'
import styles from './decision-card.module.css'

/** What {@link DecisionCard} shows and does. */
interface DecisionCardProps {
  /** The record that needs a decision. */
  readonly planned: PlannedRecord.Type
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** How many records of the import reference it. */
  readonly referrers: number
  /** The existing records it could merge into, with what merging into each would change. */
  readonly possibleMerges: readonly PossibleMerge[]
  /** The card's DOM id, which the import bar scrolls to. */
  readonly domId: string
  /** Whether the write is in flight: every control is disabled until it settles. */
  readonly importing: boolean
  /** Make `choice` the reviewer's choice for every record under one of `keys`: the card's own key. */
  readonly onChoose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
}

/** One field an option shows: its value in that option's resource, and whether it is one of that option's differences. */
interface FieldRow {
  readonly field: string
  /** The value as text; `None` when the resource has no value for it. */
  readonly text: Option.Option<FieldValueText.FieldText>
  readonly differs: boolean
}

/**
 * The incoming record's row for each of `fields`: its value as text, or as
 * JSON where it reads alike with the differing value of an existing record it
 * could merge into.
 */
const importedRowsOf = (
  now: DateTime.DateTime,
  fields: readonly string[],
  incoming: FhirResource,
  possibleMerges: readonly PossibleMerge[]
): readonly FieldRow[] =>
  fields.map((field) => ({
    field,
    text: possibleMerges.some(
      (possibleMerge) =>
        MergeDifferences.differsOn(possibleMerge, field) &&
        FieldValueText.readAlike(now, field, possibleMerge.inPlan.kept, incoming)
    )
      ? FieldValueText.jsonOf(incoming, field)
      : FieldValueText.textOf(now, incoming, field),
    differs: false,
  }))

/**
 * An existing record's row for each of `fields`: its value as kept, marked
 * when the field is one of its differences, then shown so it reads apart
 * from the incoming record's (`FieldValueText.differenceTextsOf`).
 */
const existingRowsOf = (
  now: DateTime.DateTime,
  fields: readonly string[],
  possibleMerge: PossibleMerge
): readonly FieldRow[] =>
  fields.map((field) => {
    const { kept, incoming } = possibleMerge.inPlan
    const differs = MergeDifferences.differsOn(possibleMerge, field)
    return {
      field,
      text: differs
        ? FieldValueText.differenceTextsOf(now, field, kept, incoming).kept
        : FieldValueText.textOf(now, kept, field),
      differs,
    }
  })

/** An inline file title or identifier, on the sunken surface. */
const Code = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <code className={styles['decision-card__code']}>{children}</code>
)

/**
 * An option's kicker: its parts joined by " · ", each kept whole, so a line
 * breaks only between parts.
 */
const Kicker = ({ parts }: { readonly parts: readonly ReactNode[] }): JSX.Element => (
  <span className={styles['decision-card__kicker']}>
    {parts.map((part, index) => (
      // The parts are fixed for the option, in a fixed order.
      // oxlint-disable-next-line react/no-array-index-key
      <span key={index}>
        {index === 0 ? null : KICKER_SEPARATOR}
        <span className={styles['decision-card__kicker-part']}>{part}</span>
      </span>
    ))}
  </span>
)

/** An option's body: its kicker, its title, one row per field the options differ on, and any notes. */
const OptionBody = ({
  kicker,
  title,
  rows,
  notes,
}: {
  readonly kicker: readonly ReactNode[]
  readonly title: string
  readonly rows: readonly FieldRow[]
  readonly notes: ReactNode
}): JSX.Element => (
  <>
    <div className={styles['decision-card__option-heading']}>
      <Kicker parts={kicker} />
      <span className={styles['decision-card__option-title']}>{title}</span>
    </div>
    {rows.length === 0 ? null : (
      <dl className={styles['decision-card__fields']}>
        {rows.map(({ field, text, differs }) => (
          <div key={field} className={styles['decision-card__field']}>
            <dt className={styles['decision-card__field-name']}>{field}</dt>
            <dd
              className={cn(
                styles['decision-card__field-value'],
                Option.isNone(text) && styles['decision-card__field-value--not-recorded'],
                differs && Option.isSome(text) && styles['decision-card__field-value--differs'],
                FieldValueText.isMonospaced(field) && styles['decision-card__field-value--mono']
              )}
            >
              <FieldValue text={text} />
            </dd>
          </div>
        ))}
      </dl>
    )}
    {notes}
  </>
)

/** The option of one existing record: use it, its differences in its tray. */
const ExistingOption = ({
  name,
  now,
  possibleMerge,
  fields,
  fieldsTaken,
  referrers,
  onChoose,
}: {
  readonly name: string
  readonly now: DateTime.DateTime
  readonly possibleMerge: PossibleMerge
  readonly fields: readonly string[]
  /** The fields the chosen merge into it takes, while it is selected; `None` while it is not. */
  readonly fieldsTaken: Option.Option<HashSet.HashSet<string>>
  readonly referrers: number
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const { existing, knownBy, inPlan } = possibleMerge
  const taken = Option.map(fieldsTaken, (fieldsTakenNow) =>
    MergeDifferences.takenAmong(inPlan.differences, fieldsTakenNow)
  )
  const handleSelect = (): void => {
    onChoose(RecordChoice.mergeFillingGaps(existing, inPlan.differences))
  }
  return (
    <RadioCard
      name={name}
      value={literalReferenceOf(existing)}
      checked={Option.isSome(fieldsTaken)}
      onSelect={handleSelect}
      label={USE_EXISTING_LABEL}
      outcome={Option.getOrUndefined(
        Option.flatMap(taken, (fieldsUpdated) =>
          existingRecordOutcome({ referrers, fieldsUpdated })
        )
      )}
      tray={
        inPlan.differences.length === 0 ? undefined : (
          <DifferencesTray
            now={now}
            possibleMerge={possibleMerge}
            fieldsTaken={fieldsTaken}
            onChoose={onChoose}
          />
        )
      }
      trayTone={Option.exists(taken, (count) => count > 0) ? 'success' : 'neutral'}
    >
      <OptionBody
        kicker={existingKicker({ updatedOn: RecordText.updatedOnOf(existing), knownBy })}
        title={RecordText.titleOfResource(now, inPlan.kept)}
        rows={existingRowsOf(now, fields, possibleMerge)}
        notes={MergeDifferences.identifiersAddedBy(possibleMerge).map(({ system, value }) => (
          <p key={`${system}|${value}`} className={styles['decision-card__note']}>
            {ADDS_IDENTIFIER_LEAD} <Code>{value}</Code>
          </p>
        ))}
      />
    </RadioCard>
  )
}

/**
 * Why `planned` needs a decision, counted for its meta line: the existing
 * records that carry its identifier (`MatchedRecord.serverCopiesOf`) when
 * several do, else the search's candidates and the identity fields none of
 * them differs on.
 */
const matchesOf = (
  planned: PlannedRecord.Type,
  possibleMerges: readonly PossibleMerge[]
): DecisionMatches =>
  Match.value(planned.suggestion.reason).pipe(
    Match.tag('SeveralIdentifierMatches', () =>
      DecisionMatches.IdentifierMatches({
        count: MatchedRecord.serverCopiesOf(planned).length,
      })
    ),
    Match.orElse(() =>
      DecisionMatches.NameMatches({
        count: planned.candidates.length,
        sameFields: MergeDifferences.sameIdentityFieldsOf(
          RecordText.statedIdentityFieldsOf(PlannedRecord.reviewedResourceOf(planned)),
          possibleMerges
        ),
      })
    )
  )

/**
 * One record that needs a decision: its title and what is known of it, then
 * one option per way to import it, side by side: save it as a new record,
 * use one of the existing records it could merge into, or, on a line of its
 * own, don't add it; then, for a Patient or a Practitioner, a link
 * that opens the existing-record picker, whose record, once picked, is one
 * of the options, selected. Its edge is the warning colour while nothing is
 * chosen.
 *
 * @remarks
 * Each option shows the fields the options differ on, an existing record's
 * value bold where the field is one of its differences, and as JSON where
 * it would read alike with the incoming record's though it differs; `name`
 * is the option's title and never a row. While the write is in flight every
 * control is disabled (one `<fieldset disabled>`). Using an existing record takes the fields that fill a gap
 * in it and none that overwrite one. Memoised: it renders again only when a
 * prop changes. Its planned record and its possible merges are the same
 * objects while the plan leaves them as they were (importer-core's
 * `possibleMergesOf`), so after a choice only the card of the record chosen
 * for renders again, and the card of a record whose possible merges the
 * choice changes (one after it in merge order that could merge into a server
 * record the choice merges into or stops merging into); every card renders
 * again when the write starts or settles. It is handed the import's own
 * `choose`, the same function every render, and calls it with its record's
 * key.
 */
const DecisionCard = memo(
  ({
    planned,
    now,
    referrers,
    possibleMerges,
    domId,
    importing,
    onChoose,
  }: DecisionCardProps): JSX.Element => {
    const [isPicking, setIsPicking] = useState(false)
    const radioName = useId()
    const titleDomId = useId()
    const { record } = planned
    const choice = PlannedRecord.effectiveChoice(planned)
    const isOpen = Option.isNone(choice)
    const incoming = PlannedRecord.reviewedResourceOf(planned)
    const title = RecordText.titleOf(now, record)
    const fileTitle = RecordText.fileTitleOf(record)
    const resourceType = IncomingRecord.resourceTypeOf(record)
    const fields = MergeDifferences.differingFieldsOf(possibleMerges).filter(
      (field) => field !== 'name'
    )
    const isSaveAsNew = Option.exists(choice, RecordChoice.is('SaveAsNewRecord'))
    const isDontAdd = Option.exists(choice, RecordChoice.is('DontAdd'))
    const handleChoose = (chosen: RecordChoice.Type): void => {
      onChoose([record.key], chosen)
    }
    const handleSaveAsNew = (): void => {
      handleChoose(RecordChoice.SaveAsNewRecord())
    }
    const handleDontAdd = (): void => {
      handleChoose(RecordChoice.DontAdd())
    }
    const handlePickExisting = (): void => {
      setIsPicking(true)
    }
    const personType = ExistingRecordQuery.personTypeOf(record)
    return (
      <section
        id={domId}
        aria-labelledby={titleDomId}
        className={cn(styles['decision-card'], isOpen && styles['decision-card--open'])}
      >
        <div className={styles['decision-card__heading']}>
          <h3 id={titleDomId} className={styles['decision-card__title']}>
            {selectRecordLead({ resourceType, title })} <Code>{fileTitle}</Code>
          </h3>
          <p
            className={cn(
              styles['decision-card__meta'],
              isOpen && styles['decision-card__meta--open']
            )}
          >
            {decisionMetaLine({
              isOpen,
              matches: matchesOf(planned, possibleMerges),
              referrers,
            })}
          </p>
        </div>
        <fieldset disabled={importing} className={styles['decision-card__options']}>
          <RadioCardGroup aria-label={selectRecordTitle({ resourceType, title, fileTitle })}>
            <RadioCard
              name={radioName}
              value="save-as-new"
              checked={isSaveAsNew}
              onSelect={handleSaveAsNew}
              label={SAVE_AS_NEW_LABEL}
              variant="dashed"
              outcome={Option.getOrUndefined(
                Option.filter(saveAsNewOutcome(referrers), () => isSaveAsNew)
              )}
            >
              <OptionBody
                kicker={[IMPORTED_KICKER, <Code key="file">{fileTitle}</Code>]}
                title={title}
                rows={importedRowsOf(now, fields, incoming, possibleMerges)}
                notes={null}
              />
            </RadioCard>
            {possibleMerges.map((possibleMerge) => (
              <ExistingOption
                key={literalReferenceOf(possibleMerge.existing)}
                name={radioName}
                now={now}
                possibleMerge={possibleMerge}
                fields={fields}
                fieldsTaken={MergeDifferences.fieldsTakenInto(choice, possibleMerge.existing)}
                referrers={referrers}
                onChoose={handleChoose}
              />
            ))}
            <label className={cn('radio-row', styles['decision-card__dont-add'])}>
              <input
                type="radio"
                className="radio-3"
                name={radioName}
                value="dont-add"
                checked={isDontAdd}
                onChange={handleDontAdd}
              />
              <span>{DONT_ADD_LABEL}</span>
              {dontAddOutcome({ referrers, title }).pipe(
                Option.filter(() => isDontAdd),
                Option.map((outcome) => (
                  <span key="outcome" className={styles['decision-card__dont-add-outcome']}>
                    · {outcome}
                  </span>
                )),
                Option.getOrNull
              )}
            </label>
          </RadioCardGroup>
          {personType.pipe(
            Option.map(() => (
              <LinkButton
                key="pick-existing"
                className={styles['decision-card__pick-existing']}
                onClick={handlePickExisting}
              >
                {CHOOSE_ANOTHER_EXISTING_LABEL}
              </LinkButton>
            )),
            Option.getOrNull
          )}
        </fieldset>
        {personType.pipe(
          Option.filter(() => isPicking),
          Option.map((searchedType) => (
            <PlanExistingPicker
              key="existing-picker"
              planned={planned}
              resourceType={searchedType}
              onClosed={() => {
                setIsPicking(false)
              }}
            />
          )),
          Option.getOrNull
        )}
      </section>
    )
  }
)

export { DecisionCard }
export type { DecisionCardProps }
