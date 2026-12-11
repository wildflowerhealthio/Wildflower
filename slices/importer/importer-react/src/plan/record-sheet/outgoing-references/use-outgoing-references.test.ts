import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  RecordWithCandidates,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
  tyraWire,
} from '../../plan.test-helpers.ts'
import { DONT_ADD_LABEL, SAVE_AS_NEW_LABEL } from '../../wording/plan-text.ts'
import { referencedRecordsOf } from '../../wording/row-text.ts'
import {
  asRead,
  resolvedOf,
  reviewOfReferenced,
  reviewOfSharedIdentifier,
} from '../record-sheet.test-helpers.ts'
import { outgoingReferencesOf } from './use-outgoing-references.ts'

/**
 * Covers what **References** reads of a record: each reference it makes
 * with something to show, by its field, the type it names, what it shows,
 * what the import does with the record of the import it names, and which
 * record that is; and that it is none for a record that makes none.
 */

/** What **References** reads of `review`'s record titled `title`: each reference as it reads, or `null` for none. */
const referencesShownOf = (review: Review, title: string): readonly unknown[] | null =>
  Option.getOrNull(
    Option.map(
      outgoingReferencesOf(
        referencedRecordsOf(READ_AT, review.resolution),
        resolvedOf(review, title)
      ),
      (references) =>
        references.map(({ path, field, referencedType, display, state, record }) => ({
          path,
          field,
          referencedType: Option.getOrNull(referencedType),
          display,
          state: Option.getOrNull(state),
          record: Option.getOrNull(
            Option.map(record, ({ title: named, label }) => ({ title: named, label }))
          ),
        }))
    )
  )

describe('outgoingReferencesOf', () => {
  it('lists each reference to a record of the import by its field, that record’s type, title and label', () => {
    expect(referencesShownOf(asRead(), 'Rx 1')).toEqual([
      {
        path: 'subject',
        field: 'subject',
        referencedType: 'Patient',
        display: 'Tyra Banks',
        state: 'Use existing, updated',
        record: { title: 'Tyra Banks', label: 'Update' },
      },
      {
        path: 'requester',
        field: 'requester',
        referencedType: 'Practitioner',
        display: 'Bo Bell',
        state: 'Save as a new record',
        record: { title: 'Bo Bell', label: 'Create' },
      },
    ])
  })

  it('lists a reference that names no record of the import by what it shows, with the R4 type it states when it states one, and leaves out one with nothing to show', () => {
    // Arrange — a display alone, a literal to a record outside the import, a typed display, a URL of no resource, a versioned literal, and an empty reference
    const weight = incomingRecordOf(
      {
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        subject: { display: 'Somebody' },
        performer: [
          { reference: 'Practitioner/elsewhere' },
          { type: 'Organization', display: 'A clinic' },
          { reference: 'https://files.example/scans/report' },
          { reference: 'Practitioner/elsewhere/_history/3' },
        ],
        encounter: {},
      },
      'Weight'
    )
    const review = reviewedPlanOf(
      planOfEntries([
        PlanEntry.make(
          RecordWithCandidates.make(countingMinter(), {
            record: weight,
            searchResult: ResourceMatch.NothingFound(),
            serverRecordUnderDerivedId: Option.none(),
          }),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        ),
      ])
    )

    expect(referencesShownOf(review, 'Weight')).toEqual([
      {
        path: 'performer[0]',
        field: 'performer',
        referencedType: 'Practitioner',
        display: 'Practitioner/elsewhere',
        state: null,
        record: null,
      },
      {
        path: 'performer[1]',
        field: 'performer',
        referencedType: 'Organization',
        display: 'A clinic',
        state: 'Display only',
        record: null,
      },
      {
        path: 'performer[2]',
        field: 'performer',
        referencedType: null,
        display: 'https://files.example/scans/report',
        state: null,
        record: null,
      },
      {
        path: 'performer[3]',
        field: 'performer',
        referencedType: 'Practitioner',
        display: 'Practitioner/elsewhere/_history/3',
        state: null,
        record: null,
      },
      {
        path: 'subject',
        field: 'subject',
        referencedType: null,
        display: 'Somebody',
        state: 'Display only',
        record: null,
      },
    ])
  })

  it('reads a reference by an identifier two records carry as naming neither, though one is keyed by it, and one by an identifier one record carries as naming it', () => {
    // Arrange — Ann carries `bea`, Bea's key identifier, as her second; only Bea carries `bea-chart`
    const review = reviewOfSharedIdentifier()

    expect(referencesShownOf(review, 'Weight')).toMatchObject([
      { path: 'focus[0]', display: 'bea', state: null, record: null },
      { path: 'performer[0]', record: { title: 'Bea Bell' } },
      { path: 'performer[1]', record: { title: 'Bea Bell' } },
      { path: 'subject', record: { title: 'Bea Bell' } },
    ])
  })

  it('says what the import does with the record a reference names, whatever its choice, and is none for a record that makes no reference', () => {
    const added = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.SaveAsNewRecord(),
      1
    )
    const notAdded = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 1)

    expect({
      added: referencesShownOf(added, 'Weight 0'),
      notAdded: referencesShownOf(notAdded, 'Weight 0'),
      makesNone: referencesShownOf(added, 'Tyra'),
    }).toMatchObject({
      added: [{ field: 'subject', display: 'Tyra Banks', state: SAVE_AS_NEW_LABEL }],
      notAdded: [{ field: 'subject', display: 'Tyra Banks', state: DONT_ADD_LABEL }],
      makesNone: null,
    })
  })
})
