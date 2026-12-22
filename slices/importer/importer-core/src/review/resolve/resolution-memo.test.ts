import { type FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option, pipe } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  type FileSetRecord,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
  OnePerRecord,
} from '../../domain/index.ts'
import {
  fileSetRecordOf,
  detached,
  drBrown,
  NAMES,
  OTHER_SOURCE,
  prescription,
  prescriptionWire,
  SOURCE,
  stored,
  tyraA as tyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { NOW, planWith, resolutionOf, resolvedOf } from '../../testing/resolve-plan.test-helpers.ts'
import {
  afterPlanStep,
  BINARY_URL,
  generatedImportArbitrary,
  generatedPlanOf,
  planStepArbitrary,
} from './generated-import.test-helpers.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ResolutionMemo from './resolution-memo.ts'
import { resolvePlanThrough } from './resolve-plan.ts'

/**
 * Covers resolving plans of one read through one resolution memo: each
 * resolution is the one a new memo gives, whatever the memo resolved
 * before, and a record nothing it is resolved from changed for is the same
 * object it was, an implied record left out as unneeded included. Each part of
 * what a record is held by has a test that fails when that part is left
 * out, and each record it can reach a twin: a change of that record's entry
 * that leaves where it lands leaves the record the same object.
 */

const keyOf = RecordKeyed.keyOf

/** What a resolution says, as JSON: each record's outcome and resolved references. */
const jsonOf = (resolution: PlanResolution.Type): string =>
  JSON.stringify(
    OnePerRecord.inOrder(resolution).map(({ outcome, resolvedReferences }) => ({
      outcome,
      resolvedReferences,
    }))
  )

/** `after` resolved through a memo that resolved `before` first; `after` is `before` with other choices or edits. */
const resolvedAfter = (before: ImportPlan.Type, after: ImportPlan.Type): PlanResolution.Type => {
  const memo = ResolutionMemo.of(NOW, before)
  resolvePlanThrough(memo, before)
  return resolvePlanThrough(memo, after)
}

/** `after` resolved after `before` through one memo ({@link resolvedAfter}), and through a memo of its own, each deeply and as JSON. */
const bothWaysOf = (
  before: ImportPlan.Type,
  after: ImportPlan.Type
): { readonly throughOne: unknown; readonly throughNew: unknown } => {
  const [throughOne, throughNew] = [resolvedAfter(before, after), resolutionOf(after)]
  return {
    throughOne: { resolution: throughOne, json: jsonOf(throughOne) },
    throughNew: { resolution: throughNew, json: jsonOf(throughNew) },
  }
}

/** A Binary a source served at {@link BINARY_URL}. */
const binary = fileSetRecordOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'b-1',
  'a.har',
  {
    sourceUrl: Option.some(new URL(BINARY_URL)),
  }
)

/** A source file Place filed under a derived id. */
const sourceFile = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    status: 'current',
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  'source-file',
  'a.har',
  { provisionalId: { _tag: 'Derived', id: 'source-file-id' } }
)

/** `plan` with `fileSetRecord`'s record not added. */
const notAdding = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): ImportPlan.Type =>
  ImportPlan.choose(plan, [keyOf(fileSetRecord)], RecordChoice.DontAdd())

/**
 * `plan` with `fileSetRecord`'s record edited to its own resource: a new
 * entry, its choice, and so where a reference to it lands, as they were.
 */
const editedAsItIs = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): ImportPlan.Type =>
  ImportPlan.setEdit(plan, keyOf(fileSetRecord), Option.some(fileSetRecord.resource))

/**
 * Through one memo, whether the entry of `changed`'s record is another
 * object in `after` than in `before`, and whether `referrer`'s record is
 * resolved as the same object in both.
 */
const keptBy = ({
  before,
  after,
  changed,
  referrer,
}: {
  readonly before: ImportPlan.Type
  readonly after: ImportPlan.Type
  readonly changed: FileSetRecord.Type
  readonly referrer: FileSetRecord.Type
}): { readonly isChangedEntryNew: boolean; readonly isReferrerSame: boolean } => {
  const memo = ResolutionMemo.of(NOW, before)
  const referrerBefore = resolvedOf(resolvePlanThrough(memo, before), referrer)
  const referrerAfter = resolvedOf(resolvePlanThrough(memo, after), referrer)
  return {
    isChangedEntryNew:
      Option.getOrNull(ImportPlan.get(before, keyOf(changed))) !==
      Option.getOrNull(ImportPlan.get(after, keyOf(changed))),
    isReferrerSame: referrerAfter === referrerBefore,
  }
}

/** What {@link keptBy} gives when a reachable record's entry changes and its target does not. */
const KEPT = { isChangedEntryNew: true, isReferrerSame: true }

/** A server record of Tyra. */
const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** A merge into {@link storedTyra}, taking `fieldsTaken`. */
const mergeIntoStoredTyraTaking = (fieldsTaken: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.fromIterable(fieldsTaken),
  })

/** A document filed under Tyra by her provisional literal. */
const filedUnderTyra = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    identifier: [{ system: SOURCE, value: 'doc-1' }],
    status: 'current',
    subject: { reference: `Patient/${tyra.provisionalId.id}` },
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  'doc-1'
)

/** A Practitioner keyed by Tyra's key identifier. */
const practitionerKeyedLikeTyra = fileSetRecordOf(
  detached({
    resourceType: 'Practitioner',
    identifier: [{ system: SOURCE, value: 'tyra' }],
    name: [{ text: 'Dr. Tyra' }],
  }),
  'pr-tyra'
)

/** A document naming Tyra by her provisional literal, typed as a Practitioner. */
const mistyped = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    identifier: [{ system: SOURCE, value: 'doc-1' }],
    status: 'current',
    subject: { reference: `Patient/${tyra.provisionalId.id}`, type: 'Practitioner' },
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  'doc-1'
)

/** Tyra not added and the Practitioner keyed like her saved as new, beside {@link mistyped}. */
const mistypedPlan = (): ImportPlan.Type =>
  planWith(
    [tyra, practitionerKeyedLikeTyra, mistyped],
    [
      [tyra, RecordChoice.DontAdd()],
      [practitionerKeyedLikeTyra, RecordChoice.SaveAsNewRecord()],
    ]
  )

/** A document whose attachment names {@link binary} by its source URL. */
const attaching = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    identifier: [{ system: SOURCE, value: 'doc-1' }],
    status: 'current',
    content: [{ attachment: { contentType: 'text/plain', url: BINARY_URL } }],
  }),
  'doc-1'
)

/** A prescription a literal reference of which names {@link binary} by its source URL. */
const namingBinary = fileSetRecordOf(
  detached({
    ...prescriptionWire('rx-2', { system: NAMES, value: 'Dr. Brown' }),
    supportingInformation: [{ reference: BINARY_URL }],
  }),
  'rx-2'
)

/** Tyra, her `meta.source` naming {@link sourceFile}. */
const stamped = fileSetRecordOf(
  detached({ ...tyraWire('tyra'), meta: { source: 'DocumentReference/source-file-id' } }),
  'tyra'
)

/** A merge into a server record of {@link sourceFile}, taking nothing. */
const sourceFileMerged = RecordChoice.MergeIntoExistingRecord({
  existing: stored({
    resourceType: 'DocumentReference',
    id: 'd-9',
    status: 'current',
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  fieldsTaken: HashSet.empty(),
})

/** A prescription for another patient, which merges into a server record whose subject is a stub naming Tyra by identifier. */
const forAnotherPatient = fileSetRecordOf(
  detached({
    ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
    subject: { type: 'Patient', identifier: { system: OTHER_SOURCE, value: 'someone-else' } },
  }),
  'rx-1'
)

/** {@link forAnotherPatient} merging into its server record, and Tyra saved as new. */
const mergingIntoStubPlan = (): ImportPlan.Type =>
  planWith(
    [forAnotherPatient, tyra],
    [
      [
        forAnotherPatient,
        RecordChoice.MergeIntoExistingRecord({
          existing: stored({
            ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
            id: 'm-1',
            subject: {
              type: 'Patient',
              identifier: { system: SOURCE, value: 'tyra' },
              display: 'Tyra',
            },
          }),
          fieldsTaken: HashSet.empty(),
        }),
      ],
      [tyra, RecordChoice.SaveAsNewRecord()],
    ]
  )

describe('ResolutionMemo.of', () => {
  it('should hold the record key index its plan’s record references hold, the one made while the import was planned', () => {
    // Arrange
    const plan = planWith([tyra, prescription, drBrown])

    // Act
    const memo = ResolutionMemo.of(NOW, plan)

    // Assert
    expect(memo.recordKeyIndex).toBe(plan.recordReferences.recordKeyIndex)
  })
})

describe('ResolutionMemo.canonicalTargetOf', () => {
  it('should give an entry asked again the target it gave it, another entry saying the same thing that same object, and one saying something else another', () => {
    // Arrange
    const plan = planWith([tyra, prescription])
    const memo = ResolutionMemo.of(NOW, plan)
    const tyraEntry = Option.getOrThrow(ImportPlan.get(plan, keyOf(tyra)))
    const notAdded = PlanEntry.withChoice(tyraEntry, RecordChoice.DontAdd())
    const savedAgain = PlanEntry.withChoice(notAdded, RecordChoice.SaveAsNewRecord())
    const first = ResolutionMemo.canonicalTargetOf(memo, plan, tyraEntry)

    // Act
    const [askedAgain, ofNotAdded, ofSavedAgain] = [tyraEntry, notAdded, savedAgain].map((entry) =>
      ResolutionMemo.canonicalTargetOf(memo, plan, entry)
    )

    // Assert
    expect({
      tags: [first._tag, ofNotAdded._tag, ofSavedAgain._tag],
      isSameAskedAgain: askedAgain === first,
      isSameNotAdded: ofNotAdded === first,
      isSameSavedAgain: ofSavedAgain === first,
    }).toEqual({
      tags: ['Literal', 'Stub', 'Literal'],
      isSameAskedAgain: true,
      isSameNotAdded: false,
      isSameSavedAgain: true,
    })
  })
})

describe('resolvePlanThrough, what a record is held by', () => {
  it('should resolve a record again when its own choice changes', () => {
    // Arrange
    const before = planWith([tyra, prescription])

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, prescription))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should resolve a record again when it is edited', () => {
    // Arrange
    const before = planWith([tyra, prescription])
    const edited = detached({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      status: 'stopped',
    })

    // Act
    const { throughOne, throughNew } = bothWaysOf(
      before,
      ImportPlan.setEdit(before, keyOf(prescription), Option.some(edited))
    )

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should resolve a record again when a record it names by identifier changes its choice', () => {
    // Arrange
    const before = planWith([tyra, prescription])

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, tyra))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when a record it names by identifier merges into the same server record taking other fields', () => {
    // Arrange
    const before = planWith([tyra, prescription], [[tyra, mergeIntoStoredTyraTaking([])]])

    // Act
    const kept = keptBy({
      before,
      after: ImportPlan.choose(before, [keyOf(tyra)], mergeIntoStoredTyraTaking(['gender'])),
      changed: tyra,
      referrer: prescription,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should resolve a record again when a record it names by provisional literal changes its choice', () => {
    // Arrange
    const before = planWith([tyra, filedUnderTyra])

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, tyra))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when a record it names by provisional literal, not added, is edited', () => {
    // Arrange
    const before = planWith([tyra, filedUnderTyra], [[tyra, RecordChoice.DontAdd()]])

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, tyra),
      changed: tyra,
      referrer: filedUnderTyra,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should resolve a record again when a record of another type, named by the key identifier of the record its reference names by provisional literal, changes its choice', () => {
    // Arrange
    const before = mistypedPlan()

    // Act
    const { throughOne, throughNew } = bothWaysOf(
      before,
      notAdding(before, practitionerKeyedLikeTyra)
    )

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when a record of another type, named by the key identifier of the record its reference names by provisional literal, is edited', () => {
    // Arrange
    const before = mistypedPlan()

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, practitionerKeyedLikeTyra),
      changed: practitionerKeyedLikeTyra,
      referrer: mistyped,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should resolve a record again when a Binary its attachment names by source URL changes its choice', () => {
    // Arrange
    const before = planWith([binary, attaching])

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, binary))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when a Binary its attachment names by source URL is edited', () => {
    // Arrange
    const before = planWith([binary, attaching])

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, binary),
      changed: binary,
      referrer: attaching,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should resolve a record again when a Binary a literal reference of it names by source URL changes its choice', () => {
    // Arrange
    const before = planWith([binary, namingBinary])

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, binary))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when a Binary a literal reference of it names by source URL is edited', () => {
    // Arrange
    const before = planWith([binary, namingBinary])

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, binary),
      changed: binary,
      referrer: namingBinary,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should resolve a record again when the source file its `meta.source` names changes its choice', () => {
    // Arrange
    const before = planWith([sourceFile, stamped])

    // Act
    const { throughOne, throughNew } = bothWaysOf(
      before,
      ImportPlan.choose(before, [keyOf(sourceFile)], sourceFileMerged)
    )

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record as the same object when the source file its `meta.source` names is edited', () => {
    // Arrange
    const before = planWith([sourceFile, stamped], [[sourceFile, sourceFileMerged]])

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, sourceFile),
      changed: sourceFile,
      referrer: stamped,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })

  it('should write a server record again, and resolve again each record that merges into it, when a later record takes a field from it', () => {
    // Arrange
    const otherTyra = fileSetRecordOf(
      detached(tyraWire('tyra-2', { gender: 'female' }, OTHER_SOURCE)),
      'tyra-2',
      'b.pdf'
    )
    const before = planWith(
      [tyra, otherTyra],
      [
        [tyra, mergeIntoStoredTyraTaking([])],
        [otherTyra, mergeIntoStoredTyraTaking([])],
      ]
    )

    // Act
    const { throughOne, throughNew } = bothWaysOf(
      before,
      ImportPlan.choose(before, [keyOf(otherTyra)], mergeIntoStoredTyraTaking(['gender']))
    )

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should write a server record again when a record its unlinked reference names changes its choice, though no record merging into it names that record', () => {
    // Arrange
    const before = mergingIntoStubPlan()

    // Act
    const { throughOne, throughNew } = bothWaysOf(before, notAdding(before, tyra))

    // Assert
    expect(throughOne).toEqual(throughNew)
  })

  it('should keep a record merging into a server record as the same object when a record that server record’s unlinked reference names is edited', () => {
    // Arrange
    const before = mergingIntoStubPlan()

    // Act
    const kept = keptBy({
      before,
      after: editedAsItIs(before, tyra),
      changed: tyra,
      referrer: forAnotherPatient,
    })

    // Assert
    expect(kept).toEqual(KEPT)
  })
})

/**
 * Where a reference to `entry`'s record lands in `plan`, as text: the literal it
 * lands on when its choice adds it, `stub` when it is not added, and
 * `as it is` when it has no choice. A record's stub is made from the
 * record and the read's instant alone, so within one read it says one
 * thing.
 */
const targetTextOf = (plan: ImportPlan.Type, entry: PlanEntry.Type): string =>
  pipe(
    ImportPlan.choiceInForceOf(plan, entry),
    Option.map((choice) =>
      choice._tag === 'DontAdd'
        ? 'stub'
        : IncomingResource.literalReferenceUnder(
            entry,
            Option.getOrThrow(ImportPlan.idIfAdded(plan, entry))
          )
    ),
    Option.getOrElse(() => 'as it is')
  )

/**
 * Where a reference to each record `resource` can reach lands in `plan`
 * (`ResolutionMemo.reachableRecordKeysOf`, {@link targetTextOf}).
 */
const reachableTargetsIn = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type,
  resource: FhirResource
): readonly string[] =>
  ResolutionMemo.reachableRecordKeysOf(memo, resource).map((key) =>
    targetTextOf(plan, Option.getOrThrow(ImportPlan.get(plan, key)))
  )

/** The literal the write that `entry`'s record is part of goes under, for a record merged into another or saved as new; `None` for any other choice. */
const writeLiteralOf = (plan: ImportPlan.Type, entry: PlanEntry.Type): Option.Option<string> =>
  Option.map(ImportPlan.idIfAdded(plan, entry), (id) =>
    IncomingResource.literalReferenceUnder(entry, id)
  )

/** Where one list of a record's inputs ends and the next starts. */
const LIST_END = {}

/**
 * What the record at `index` of `resolution`, `plan` resolved, is resolved
 * from, as the guarantee of resolving through one memo states it: its
 * entry, and where each record its resource as reviewed can reach lands.
 * When it merges into another incoming record, beside them the same of that
 * record. When something is written for it, the same of each other record
 * that is part of the write, and, for a merge into a server record, where
 * each record that one can reach lands. First of
 * all, whether it is left out as unneeded: that is read from the whole
 * plan's writes, and an unneeded record is never the object the same
 * record is when something names it.
 */
const resolvedFromOf = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type,
  resolvedInPlanOrder: readonly PlanResolution.ResolvedRecord[],
  index: number
): readonly unknown[] => {
  const resolved = resolvedInPlanOrder[index]
  const { entry } = resolved
  const isUnneeded = PlanResolution.labelOf(resolved) === 'Unneeded'
  const fromEntry = (merging: PlanEntry.Type): readonly unknown[] => [
    merging,
    ...reachableTargetsIn(memo, plan, RecordReviewed.reviewedResourceOf(merging)),
    LIST_END,
  ]
  return Option.match(
    Option.filter(writeLiteralOf(plan, entry), () =>
      Option.isSome(PlanResolution.writtenOf(resolved))
    ),
    {
      onNone: () => [
        isUnneeded,
        ...fromEntry(entry),
        ...Option.toArray(ImportPlan.entryMergedIntoOf(plan, entry)).flatMap(fromEntry),
      ],
      onSome: (writeLiteral) => [
        isUnneeded,
        ...fromEntry(entry),
        ...resolvedInPlanOrder
          .filter(
            (other) =>
              Option.contains(writeLiteralOf(plan, other.entry), writeLiteral) &&
              PlanResolution.labelOf(other) !== 'Unneeded'
          )
          .flatMap(({ entry: merging }) => fromEntry(merging)),
        ...Option.match(RecordReviewed.effectiveChoiceOf(entry), {
          onNone: () => [],
          onSome: (choice) =>
            choice._tag === 'MergeIntoExistingRecord'
              ? reachableTargetsIn(memo, plan, choice.existing)
              : [],
        }),
      ],
    }
  )
}

/** Whether `left` and `right` hold the same objects in the same order. */
const isSameObjects = (left: readonly unknown[], right: readonly unknown[]): boolean =>
  left.length === right.length && left.every((part, index) => part === right[index])

describe('resolvePlanThrough, a plan resolved after each reviewer step', () => {
  // Up to 12 steps: the longest sequence fast-check makes at its default
  // size, whatever higher maximum is asked for. With 8, a memo that leaves
  // attachments' URLs out of what a resource can reach passed two seeds of
  // three; with 12, none. 40 runs take 1.3 s alone and 2 to 3 s beside the
  // package's other tests, which run in the CPU-bound group
  // (`cpuBoundTest`).
  it('should resolve each plan as a new memo resolves it, and keep as the same object every record resolved from the same objects as at any earlier step', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { minLength: 1, maxLength: 12 }),
        (generated, steps) => {
          // Arrange
          const plans = Arr.scan(steps, generatedPlanOf(generated), afterPlanStep)
          const memo = ResolutionMemo.of(NOW, Arr.headNonEmpty(plans))

          // Act
          const resolutions = plans.map((plan) => resolvePlanThrough(memo, plan))

          // Assert
          const throughNew = plans.map(resolutionOf)
          expect({ resolutions, json: resolutions.map(jsonOf) }).toEqual({
            resolutions: throughNew,
            json: throughNew.map(jsonOf),
          })
          const resolvedAtEachStep = resolutions.map(OnePerRecord.inOrder)
          const resolvedFrom = Arr.zip(plans, resolvedAtEachStep).map(
            ([plan, resolvedInPlanOrder]) =>
              resolvedInPlanOrder.map((_, index) =>
                resolvedFromOf(memo, plan, resolvedInPlanOrder, index)
              )
          )
          const changedIdentity = resolvedAtEachStep.flatMap((later, laterStep) =>
            resolvedAtEachStep
              .slice(0, laterStep)
              .flatMap((earlier, earlierStep) =>
                later.filter(
                  (resolved, index) =>
                    isSameObjects(
                      resolvedFrom[earlierStep][index],
                      resolvedFrom[laterStep][index]
                    ) && resolved !== earlier[index]
                )
              )
          )
          expect(changedIdentity.map(({ entry }) => entry.record.designation)).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
    )
  })

  it('should resolve an implied record left out as unneeded as the same object while its landed record is the same, and as a new one when its entry changes', () => {
    // Arrange — nothing names Dr. Brown once the prescription is not added, and he is saved as new
    const plan = planWith(
      [tyra, prescription, drBrown],
      [
        [prescription, RecordChoice.DontAdd()],
        [drBrown, RecordChoice.SaveAsNewRecord()],
      ]
    )
    const memo = ResolutionMemo.of(NOW, plan)
    const unneededIn = (resolved: ImportPlan.Type): PlanResolution.ResolvedRecord =>
      resolvedOf(resolvePlanThrough(memo, resolved), drBrown)
    const first = unneededIn(plan)

    // Act
    const afterAnotherRecordsChoice = unneededIn(notAdding(plan, tyra))
    const afterItsOwnChoiceChangedAndBack = unneededIn(
      ImportPlan.choose(notAdding(plan, drBrown), [keyOf(drBrown)], RecordChoice.SaveAsNewRecord())
    )

    // Assert
    expect({
      labels: [first, afterAnotherRecordsChoice, afterItsOwnChoiceChangedAndBack].map(
        PlanResolution.labelOf
      ),
      isSameAfterAnotherRecordsChoice: afterAnotherRecordsChoice === first,
      isSameAfterItsOwnChoiceChangedAndBack: afterItsOwnChoiceChangedAndBack === first,
    }).toEqual({
      labels: ['Unneeded', 'Unneeded', 'Unneeded'],
      isSameAfterAnotherRecordsChoice: true,
      isSameAfterItsOwnChoiceChangedAndBack: false,
    })
  })

  it('should resolve a plan, once resolved, as the same objects each time', () => {
    // Arrange
    const plan = planWith([tyra, prescription])
    const memo = ResolutionMemo.of(NOW, plan)
    const first = OnePerRecord.inOrder(resolvePlanThrough(memo, plan))

    // Act
    const again = OnePerRecord.inOrder(resolvePlanThrough(memo, plan))

    // Assert
    expect(again.map((resolved, index) => resolved === first[index])).toEqual([true, true])
  })
})
