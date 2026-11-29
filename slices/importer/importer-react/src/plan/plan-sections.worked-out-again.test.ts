import { FhirResourceSchema, type FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  carryChoices,
  Difference,
  ImportPlan,
  IncomingRecord,
  MatchedRecord,
  type PlacedResource,
  PlannedRecord,
  possibleMergesOf,
  RecordChoice,
  resolvePlan,
  Suggestion,
  groupPlacedResources,
} from '@wildflowerhealthio/importer-core'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, HashSet, Option, Schema } from 'effect'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vite-plus/test'

import { recordKeyText } from './decision-card-ids.ts'
import * as PlanSections from './plan-sections.ts'
import { batchCopiesOf, planOfRecords, READ_AT, storedOf, tyraWire } from './plan.test-helpers.ts'
import * as RowOptions from './row-options.ts'

/**
 * Covers working the sections out again as a reviewer changes the plan: the
 * sections of the last plan, after every plan before it was worked out, are
 * the ones a fresh instance of the module gives, every memo empty, so no row
 * a memo gives back shows anything stale.
 */

/** The system the import's people's identifiers are in. */
const SOURCE = 'https://a.example/id'

/** The record of the wire `fields` under the provisional id `provisionalId`, from `fileName`; a placeholder when `isPlaceholder`. */
const recordOf = (
  fields: object,
  provisionalId: string,
  fileName: string,
  isPlaceholder = false
): IncomingRecord.Type => {
  const resource: PlacedResource.Type['resource'] = {
    ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: provisionalId, ...fields }),
    id: null,
  }
  return Option.getOrThrow(
    Arr.head(
      groupPlacedResources([
        {
          origin: {
            format: 'har',
            pickedFiles: [{ id: `0:${fileName}`, fileName, bytes: new Uint8Array() }],
          },
          importerAssignedKey: provisionalId,
          title: `${resource.resourceType}/${provisionalId}`,
          isPlaceholder,
          resource,
          sourceUrl: Option.none(),
          provisionalId: { _tag: 'Minted', id: provisionalId },
        },
      ]).records
    )
  )
}

/** The stored Tyra the import's two Tyras carry the identifiers of, with no gender. */
const storedTyra: FhirResourceWithId = storedOf({
  ...tyraWire({
    identifier: [
      { system: SOURCE, value: 'tyra' },
      { system: SOURCE, value: 'ty' },
    ],
  }),
  id: 's-1',
})

/** `record` suggested `choice` for `reason`, found as `candidates`. */
const plannedOf = (
  record: IncomingRecord.Type,
  candidates: readonly FhirResourceWithId[],
  choice: Option.Option<RecordChoice.Type>,
  reason: Suggestion.Reason
): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.make({
      record,
      candidates: candidates.map((resource) => ({ resource, grade: 'certain', by: 'identifier' })),
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(choice, reason)
  )

/** A Tyra stating her gender, named `given` and keyed `id`, from `fileName`, found by identifier as the stored Tyra and suggested to fill her gender. */
const tyraOf = (given: string, id: string, fileName: string): PlannedRecord.Type =>
  plannedOf(
    recordOf(
      tyraWire({
        name: [{ family: 'Banks', given: [given] }],
        gender: 'female',
        identifier: [{ system: SOURCE, value: id }],
      }),
      id,
      fileName
    ),
    [storedTyra],
    Option.some(
      RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
    ),
    Suggestion.OneIdentifierMatch()
  )

/** `record`, nothing found for it, suggested to be saved as new. */
const newOf = (record: IncomingRecord.Type): PlannedRecord.Type =>
  plannedOf(record, [], Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())

/**
 * The plan as a read gives it, every object new: two Tyras sharing a stored
 * Tyra, a Practitioner, a Patient only a placeholder brings, two
 * prescriptions naming them, a weight naming the second Tyra, and a Patient
 * that needs a decision.
 */
const freshPlan = (): ImportPlan.Type =>
  planOfRecords([
    tyraOf('Tyra', 'tyra', 'a.har'),
    tyraOf('Ty', 'ty', 'b.har'),
    newOf(
      recordOf(
        {
          resourceType: 'Practitioner',
          name: [{ family: 'Brown', prefix: ['Dr.'] }],
          identifier: [{ system: SOURCE, value: 'brown' }],
        },
        'brown',
        'a.har'
      )
    ),
    newOf(recordOf(tyraWire({ name: [{ family: 'Lee', given: ['Ada'] }] }), 'lee', 'a.har', true)),
    newOf(
      recordOf(
        {
          resourceType: 'MedicationRequest',
          status: 'active',
          intent: 'order',
          subject: { reference: 'Patient/tyra' },
          requester: { reference: 'Practitioner/brown' },
          medicationCodeableConcept: { text: 'Amoxicillin' },
        },
        'rx',
        'a.har'
      )
    ),
    newOf(
      recordOf(
        {
          resourceType: 'MedicationRequest',
          status: 'active',
          intent: 'order',
          subject: { reference: 'Patient/lee' },
          medicationCodeableConcept: { text: 'Ibuprofen' },
        },
        'rx-lee',
        'a.har'
      )
    ),
    newOf(
      recordOf(
        {
          resourceType: 'Observation',
          status: 'final',
          subject: { reference: 'Patient/ty' },
          code: { text: 'Weight' },
        },
        'weight',
        'b.har'
      )
    ),
    plannedOf(
      recordOf(tyraWire({ name: [{ family: 'Banks', given: ['Naomi'] }] }), 'naomi', 'a.har'),
      [storedTyra],
      Option.none(),
      Suggestion.NameMatchReferenced()
    ),
  ])

/** One reviewer step: what changes, for the record at `index` (counted round), picking `option` among what it may change to. */
interface Step {
  readonly index: number
  readonly change: 'choose' | 'reset' | 'rename' | 'readAgain'
  readonly option: number
}

const stepArbitrary: fc.Arbitrary<Step> = fc.record({
  index: fc.nat({ max: 7 }),
  change: fc.constantFrom('choose', 'choose', 'choose', 'reset', 'rename', 'readAgain'),
  option: fc.nat({ max: 5 }),
})

/** Every choice a reviewer can make for a record of `resourceType`: a Patient may merge into the stored Tyra, taking her gender or not. */
const choicesFor = (resourceType: string): readonly RecordChoice.Type[] => [
  RecordChoice.SaveAsNewRecord(),
  RecordChoice.DontAdd(),
  ...(resourceType === 'Patient'
    ? [
        RecordChoice.mergeTakingNoField(storedTyra),
        RecordChoice.MergeIntoExistingRecord({
          existing: storedTyra,
          fieldsTaken: HashSet.make('gender'),
        }),
      ]
    : []),
]

/** The family names a rename gives a person. */
const FAMILIES = ['Ashford', 'Brook', 'Cole']

/** `options`' element at `option`, counted round. */
const pickOf = <A>(options: readonly A[], option: number): Option.Option<A> =>
  Arr.get(options, option % Math.max(options.length, 1))

/** `plan` after `step`. */
const afterStep = (plan: ImportPlan.Type, { index, change, option }: Step): ImportPlan.Type => {
  if (change === 'readAgain') return carryChoices(plan, freshPlan()).plan
  return Option.match(Arr.get(plan.records, index % plan.records.length), {
    onNone: () => plan,
    onSome: (planned) => {
      const { record } = planned
      const resourceType = IncomingRecord.resourceTypeOf(record)
      if (change === 'reset') return ImportPlan.reset(plan, [record.key])
      if (change === 'rename') {
        const resource = PlannedRecord.reviewedResourceOf(planned)
        return resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
          ? ImportPlan.setEdit(
              plan,
              record.key,
              Option.map(pickOf(FAMILIES, option), (family) =>
                Schema.decodeUnknownSync(FhirResourceSchema)({
                  ...Schema.encodeSync(FhirResourceSchema)(resource),
                  name: [{ family, given: ['Tyra'] }],
                })
              )
            )
          : plan
      }
      return Option.match(pickOf(choicesFor(resourceType), option), {
        onNone: () => plan,
        onSome: (choice) => ImportPlan.choose(plan, [record.key], choice),
      })
    },
  })
}

/** `plan` reviewed as an import's state reviews it, read at {@link READ_AT}. */
const reviewOf = (plan: ImportPlan.Type): PlanSections.ReviewedPlan => ({
  batchCopies: batchCopiesOf(plan),
  plan,
  resolution: resolvePlan(plan, READ_AT),
  possibleMerges: possibleMergesOf(plan),
  readAt: READ_AT,
})

/** The modules a page reads its rows through. */
interface RowModules {
  readonly sections: typeof PlanSections
  readonly options: typeof RowOptions
}

/** Everything `sections` show, row by row, read through `modules`: what each row holds, its last line, its options and the one selected, and whether it is changed. */
const shownOf = (modules: RowModules, sections: readonly PlanSections.Section[]): unknown =>
  sections.map((section) => ({
    tag: section._tag,
    groups: section.groups.map((group) => ({
      resourceType: group.resourceType,
      counts: group.counts,
      rows: [group.listed, group.folded].map((rows) =>
        rows.map((row) => ({
          key: recordKeyText(row.resolved.planned.record.key),
          resolved: row.resolved,
          label: row.label,
          reason: row.reason,
          suggestedDifferences: row.suggestedDifferences,
          title: row.title,
          detail: row.detail,
          referrers: row.referrers,
          possibleMerges: row.possibleMerges,
          reasonLine: modules.sections.reasonLineOf(section._tag, row),
          options: modules.options
            .rowOptionsOf(row)
            .map(({ value, label, tone }) => ({ value, label, tone })),
          selected: modules.options.selectedValueOf(
            row.resolved.planned,
            row.possibleMerges.map(({ possibleMerge }) => possibleMerge)
          ),
          isChanged: modules.sections.isChanged(row),
        }))
      ),
    })),
  }))

/** The modules a fresh instance gives, every memo empty: rows worked out with nothing worked out before. */
const freshModules = async (): Promise<RowModules> => {
  vi.resetModules()
  const [sections, options] = await Promise.all([
    import('./plan-sections.ts'),
    import('./row-options.ts'),
  ])
  return { sections, options }
}

/**
 * How long the property may take: each run loads one fresh instance of the
 * modules, about 150 ms, beside working out the sections of up to twenty-one
 * plans.
 */
const SEQUENCES_TIMEOUT_MILLIS = 30_000

describe('PlanSections.sectionsOf, worked out after each reviewer step', () => {
  it(
    'shows for the last plan what a fresh instance, every memo empty, shows',
    { timeout: SEQUENCES_TIMEOUT_MILLIS },
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(stepArbitrary, { minLength: 1, maxLength: 20 }),
          async (steps) => {
            // Arrange
            const plans = Arr.scan(steps, freshPlan(), afterStep)
            const reviews = Arr.map(plans, reviewOf)

            // Act
            const last = Arr.lastNonEmpty(Arr.map(reviews, PlanSections.sectionsOf))

            // Assert
            const fresh = await freshModules()
            const lastReview = Arr.lastNonEmpty(reviews)
            expect(shownOf({ sections: PlanSections, options: RowOptions }, last)).toEqual(
              shownOf(fresh, fresh.sections.sectionsOf(lastReview))
            )
          }
        ),
        { numRuns: numRunsFor({ base: 12 }) }
      )
    }
  )
})
