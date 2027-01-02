import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { Either, Array as Arr, FastCheck as fc, HashSet, Option, pipe, type Record } from 'effect'

import {
  LogicalReferenceMap,
  ImportPlan,
  PlanEntry,
  type IncomingRecord,
  IncomingResource,
  type FileSetRecord,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '../../domain/index.ts'
import {
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  detached,
  drBrownWire,
  type CandidatesBy,
  type ExternalReferenceTargetsBy,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  stored,
  storedBrown,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planAsSuggestedOf, planOf } from '../../testing/resolve-plan.test-helpers.ts'
import { answerSamePersonQuestion } from '../answer-same-person-question.ts'
import { otherRecordCollidingWith } from '../choose-existing.ts'
import { combineIncomingRecords, recordsToCombineOf } from '../combine-incoming-records.ts'

/**
 * A generated import for the properties of resolving a plan again and
 * again through one resolution memo: file-set records that exercise every rule of a
 * resolution (implied records, records merging into one server record, a
 * record not added that others name, a reference by a provisional literal,
 * a `Binary` named by its source URL, a source file and a resource stamped
 * with it, a reference to a Patient in no file the server holds, an id
 * minted over a server record under a derived id), what the server holds
 * of them, and the reviewer's steps over its plan, each a choice, a
 * combination into another incoming record, a reset or an edit (among them one that
 * leaves the record's resource as it is).
 */

/** The URL a source served the generated import's `Binary` at. */
const BINARY_URL = 'https://source.example/fhir/Binary/b-1'

/** Tyra keyed by `SOURCE`, with `fields` over her: her first name ends in 2026, and she goes by her second after it. */
const namedTyraWire = (fields: object = {}): object =>
  tyraWire('tyra', {
    name: [
      { family: 'Ashford', given: ['Tyra'], period: { end: '2026-12-31' } },
      { family: 'Brook', given: ['Tyra'] },
    ],
    ...fields,
  })

const generatedTyra = fileSetRecordOf(detached(namedTyraWire()), 'tyra', 'a.har')
const generatedBrown = fileSetRecordOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', {
  isImplied: true,
})
const generatedSourceFile = fileSetRecordOf(
  detached({
    resourceType: 'DocumentReference',
    status: 'current',
    content: [{ attachment: { contentType: 'text/plain' } }],
  }),
  'source-file',
  'a.har',
  { provisionalId: { _tag: 'Derived', id: 'source-file-id' } }
)
/** The Patient in no file the stamped Observation names, keyed by `OTHER_SOURCE`. */
const elsewhereWire = tyraWire('elsewhere', {}, OTHER_SOURCE)

const generatedOtherPatient = fileSetRecordOf(
  detached(tyraWire('tyra-2', { gender: 'female' }, OTHER_SOURCE)),
  'tyra-2',
  'b.pdf'
)
const generatedPrescription = fileSetRecordOf(
  detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' })),
  'rx-1'
)

/** A Practitioner keyed by Tyra's identifier: a reference landing on Tyra's stub, typed Practitioner, links to it. */
const practitionerKeyedLikeTyra = fileSetRecordOf(
  detached({
    resourceType: 'Practitioner',
    identifier: [{ system: SOURCE, value: 'tyra' }],
    name: [{ text: 'Dr. Tyra' }],
  }),
  'pr-tyra'
)

/** An implied Patient keyed by `ghost`, which a decoded Patient carries as its second identifier. */
const ghost = fileSetRecordOf(detached(tyraWire('ghost')), 'ghost#placeholder', 'c.har', {
  isImplied: true,
})

/**
 * Every file-set record a generated import can bring, in plan order: Tyra from two
 * files, another Patient, two prescriptions naming Tyra (one by her
 * provisional literal) and the implied Dr. Brown they name, a `Binary`
 * a source served and a DocumentReference naming it by that URL, a source
 * file, and an Observation stamped with it naming a Patient in no file.
 * Then a Practitioner keyed by Tyra's identifier, a DocumentReference
 * naming Tyra by her provisional literal typed as a Practitioner, an
 * implied Patient, a decoded Patient carrying the implied record's
 * identifier as its second, and an Observation naming the implied record by
 * its provisional literal. Tyra and the implied Patient can merge into
 * one server record, and so can Dr. Brown and the Practitioner.
 */
const GENERATED_FILE_SET_RECORDS: readonly FileSetRecord.Type[] = [
  generatedTyra,
  fileSetRecordOf(
    detached(namedTyraWire({ gender: 'female', deceasedDateTime: '2020-01-01' })),
    'tyra',
    'b.pdf'
  ),
  generatedOtherPatient,
  generatedPrescription,
  fileSetRecordOf(
    detached({
      ...prescriptionWire('rx-2', { system: NAMES, value: 'Dr. Brown' }),
      subject: { reference: `Patient/${generatedTyra.provisionalId.id}` },
    }),
    'rx-2'
  ),
  generatedBrown,
  fileSetRecordOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), 'b-1', 'a.har', {
    sourceUrl: Option.some(new URL(BINARY_URL)),
    provisionalId: { _tag: 'Derived', id: 'b-1' },
  }),
  fileSetRecordOf(
    detached({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'doc-1' }],
      status: 'current',
      subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
      content: [{ attachment: { contentType: 'text/plain', url: BINARY_URL } }],
    }),
    'doc-1'
  ),
  generatedSourceFile,
  fileSetRecordOf(
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'obs-1' }],
      meta: { source: 'DocumentReference/source-file-id' },
      status: 'final',
      code: { text: 'A1c' },
      subject: { type: 'Patient', identifier: { system: OTHER_SOURCE, value: 'elsewhere' } },
      performer: [{ type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } }],
    }),
    'obs-1'
  ),
  practitionerKeyedLikeTyra,
  fileSetRecordOf(
    detached({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'doc-9' }],
      status: 'current',
      subject: { reference: `Patient/${generatedTyra.provisionalId.id}`, type: 'Practitioner' },
      content: [{ attachment: { contentType: 'text/plain' } }],
    }),
    'doc-9'
  ),
  ghost,
  fileSetRecordOf(
    detached({
      ...tyraWire('yolanda'),
      identifier: [
        { system: SOURCE, value: 'yolanda' },
        { system: SOURCE, value: 'ghost' },
      ],
    }),
    'yolanda',
    'd.har'
  ),
  fileSetRecordOf(
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'obs-ghost' }],
      status: 'final',
      code: { text: 'BP' },
      subject: { reference: `Patient/${ghost.provisionalId.id}` },
    }),
    'obs-ghost',
    'c.har'
  ),
]

/** The file-set records every generated import brings. */
const ALWAYS_BROUGHT: readonly FileSetRecord.Type[] = [
  generatedTyra,
  generatedPrescription,
  generatedBrown,
]

/** The server's prescription, naming Tyra by a stub, so a merge into it can gain a link. */
const storedPrescriptionWithStub = stored({
  ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
  id: 'm-1',
  subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' }, display: 'Tyra' },
})

/** The server record under the source file's derived id. */
const storedSourceFile = stored({
  resourceType: 'DocumentReference',
  id: 'source-file-id',
  status: 'current',
  content: [{ attachment: { contentType: 'application/pdf' } }],
})

const storedElsewhere = stored({ ...elsewhereWire, id: 'p-elsewhere' })

/**
 * The server records a record of each type can merge into. The Patients
 * are all Tyra; the third is `p-1` again, another object with newer
 * content, as when one server record is read twice.
 */
const SERVER_RECORDS: Record.ReadonlyRecord<string, readonly FhirResourceWithId[]> = {
  Patient: [
    stored({ ...namedTyraWire(), id: 'p-1' }),
    stored({ ...namedTyraWire(), id: 'p-2' }),
    stored({ ...namedTyraWire({ gender: 'female' }), id: 'p-1' }),
    stored({ ...namedTyraWire({ deceasedBoolean: false }), id: 'p-3' }),
  ],
  Practitioner: [storedBrown],
  MedicationRequest: [storedPrescriptionWithStub],
  Binary: [stored({ resourceType: 'Binary', id: 'bin-1', contentType: 'text/plain' })],
  DocumentReference: [storedSourceFile],
  Observation: [
    stored({ resourceType: 'Observation', id: 'o-1', status: 'final', code: { text: 'A1c' } }),
  ],
}

/** The fields a merge into a record of each type can take, beside taking none. */
const FIELDS_TAKEN: Record.ReadonlyRecord<string, readonly (readonly string[])[]> = {
  Patient: [['gender'], ['gender', 'birthDate'], ['deceasedDateTime']],
  MedicationRequest: [['status', 'requester']],
  DocumentReference: [['content', 'subject']],
  Observation: [['subject', 'performer']],
}

/** The edits a reviewer can make to a record of each type: one changing a field, one naming a record by its provisional literal. */
const EDITS: Record.ReadonlyRecord<string, readonly FhirResource[]> = {
  Patient: [
    detached(namedTyraWire({ gender: 'other' })),
    detached(
      namedTyraWire({
        generalPractitioner: [{ reference: `Practitioner/${generatedBrown.provisionalId.id}` }],
      })
    ),
  ],
  MedicationRequest: [
    detached({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      status: 'stopped',
      subject: { reference: `Patient/${generatedTyra.provisionalId.id}` },
    }),
  ],
  Observation: [
    detached({
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'obs-1' }],
      meta: { source: 'DocumentReference/source-file-id' },
      status: 'amended',
      code: { text: 'A1c' },
      subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
    }),
  ],
}

/** What the server holds of a generated import. */
interface GeneratedServer {
  readonly tyraExactMatches: readonly FhirResourceWithId[]
  readonly otherPatientExactMatches: readonly FhirResourceWithId[]
  readonly brownFound: boolean
  readonly prescriptionFound: boolean
  readonly sourceFileUnderDerivedId: boolean
  readonly elsewhereFound: boolean
}

/** A generated import: the file-set records it brings, in plan order, and what the server holds of them. */
interface GeneratedImport {
  readonly fileSetRecords: readonly FileSetRecord.Type[]
  readonly server: GeneratedServer
}

/** Whether `record` is the record `fileSetRecord` brings. */
const isRecordOf = (record: IncomingRecord.Type, fileSetRecord: FileSetRecord.Type): boolean =>
  RecordKeyed.sameKey(record, RecordKeyed.keyOf(fileSetRecord))

/** What `server`'s search finds for `record`: the Patients it holds of it exactly, Dr. Brown by name, the prescription exactly, or nothing. */
const searchResultFor = (
  server: GeneratedServer,
  record: IncomingRecord.Type
): ResourceMatch.SearchResult => {
  const patients = [
    ...(isRecordOf(record, generatedTyra) ? server.tyraExactMatches : []),
    ...(isRecordOf(record, generatedOtherPatient) ? server.otherPatientExactMatches : []),
  ]
  if (Arr.isNonEmptyReadonlyArray(patients)) {
    return ResourceMatch.ExactMatches({ candidatesCarryingIdentifier: patients })
  }
  if (server.brownFound && isRecordOf(record, generatedBrown)) {
    return fuzzyMatches([storedBrown, 'probable'])
  }
  if (server.prescriptionFound && isRecordOf(record, generatedPrescription)) {
    return exactMatches(storedPrescriptionWithStub)
  }
  return ResourceMatch.NothingFound()
}

const elsewhereKey = LogicalReference.key(
  LogicalReference.make(
    'Patient',
    Option.getOrThrow(DecodedResource.firstIdentifierOf(detached(elsewhereWire)))
  )
)

/** Find candidates on `server`. */
const candidatesByGenerated =
  (server: GeneratedServer): CandidatesBy =>
  (records) =>
    records.map((record) => ({
      record,
      searchResult: searchResultFor(server, record),
      serverRecordUnderDerivedId:
        server.sourceFileUnderDerivedId && isRecordOf(record, generatedSourceFile)
          ? Option.some(storedSourceFile)
          : Option.none(),
    }))

/** Find external reference targets on `server`. */
const externalReferenceTargetsByGenerated =
  (server: GeneratedServer): ExternalReferenceTargetsBy =>
  (externalReferences) =>
    LogicalReferenceMap.fromEntries(
      externalReferences.map((externalReference) => [
        externalReference,
        server.elsewhereFound && LogicalReference.key(externalReference) === elsewhereKey
          ? [storedElsewhere]
          : [],
      ])
    )

/** A generated import: Tyra, a prescription and Dr. Brown always, any of the other file-set records, and any server. */
const generatedImportArbitrary: fc.Arbitrary<GeneratedImport> = fc.record({
  fileSetRecords: fc
    .subarray([...GENERATED_FILE_SET_RECORDS])
    .map((brought) =>
      GENERATED_FILE_SET_RECORDS.filter(
        (fileSetRecord) => ALWAYS_BROUGHT.includes(fileSetRecord) || brought.includes(fileSetRecord)
      )
    ),
  server: fc.record({
    tyraExactMatches: fc.subarray([...(SERVER_RECORDS['Patient'] ?? [])]),
    otherPatientExactMatches: fc.subarray([...(SERVER_RECORDS['Patient'] ?? [])]),
    brownFound: fc.boolean(),
    prescriptionFound: fc.boolean(),
    sourceFileUnderDerivedId: fc.boolean(),
    elsewhereFound: fc.boolean(),
  }),
})

/** The plan of `generated`, as suggested. */
const generatedPlanOf = ({ fileSetRecords, server }: GeneratedImport): ImportPlan.Type =>
  planOf(fileSetRecords, candidatesByGenerated(server), externalReferenceTargetsByGenerated(server))

/** The plan of `generated`'s file-set records with its same-person questions, on a server that holds nothing, so that every group of matching people is asked about. */
const generatedPlanAskingOf = ({ fileSetRecords }: GeneratedImport): ImportPlan.Type =>
  planAsSuggestedOf(fileSetRecords)

/** An answer to one of a generated plan's questions: to the `question`th, counted round, ticking the records whose place in it is a bit of `ticks`, the combined record edited when `isEdited`. */
interface AnswerStep {
  readonly question: number
  readonly ticks: number
  readonly isEdited: boolean
}

const answerStepArbitrary: fc.Arbitrary<AnswerStep> = fc.record({
  question: fc.nat({ max: 3 }),
  ticks: fc.nat({ max: 63 }),
  isEdited: fc.boolean(),
})

/** `plan` after `step`; `plan` itself when it asks nothing. */
const afterAnswerStep = (
  plan: ImportPlan.Type,
  { question: at, ticks, isEdited }: AnswerStep
): ImportPlan.Type =>
  pipe(
    pickOf(plan.samePersonQuestions, at),
    Option.flatMap(({ question: { recordKeys } }) =>
      Option.flatMap(Arr.head(recordKeys), (first) =>
        answerSamePersonQuestion(plan, first, {
          onePerson: recordKeys.filter((_, place) => Math.floor(ticks / 2 ** place) % 2 === 1),
          editOfCombined: isEdited
            ? Option.flatMap(ImportPlan.get(plan, first), (entry) =>
                pickOf(EDITS[IncomingResource.resourceTypeOf(entry)] ?? [], ticks)
              )
            : Option.none(),
        })
      )
    ),
    Option.getOrElse(() => plan)
  )

/**
 * One reviewer's step over a generated plan, as the Review machine takes
 * it: a choice for the record at `index` (by `option` among the choices its
 * type has), a combination of incoming records, among them two that change
 * places ({@link afterCombineStep}), a reset of its
 * choice, an edit (by `option` among its type's edits), an edit to the
 * record's own resource, or its edit cleared. A choice other than the
 * record's combination undoes it, and so does a reset. An edit of a record
 * combined into another changes nothing, as the machine has it, and nor
 * does a merge into a server record another record's id collides with
 * (`otherRecordCollidingWith`), which a pick is refused for.
 */
interface PlanStep {
  readonly index: number
  readonly change: 'choose' | 'combineIncoming' | 'reset' | 'edit' | 'editAsItIs' | 'clearEdit'
  readonly option: number
}

const planStepArbitrary: fc.Arbitrary<PlanStep> = fc.record({
  index: fc.nat({ max: GENERATED_FILE_SET_RECORDS.length - 1 }),
  change: fc.constantFrom(
    'choose',
    'choose',
    'choose',
    'combineIncoming',
    'combineIncoming',
    'reset',
    'edit',
    'editAsItIs',
    'clearEdit'
  ),
  option: fc.nat({ max: 10 }),
})

/**
 * A reviewer's step as {@link planStepArbitrary} makes one, but a
 * combination of incoming records three times in seven, so records are
 * combined two and three at once and combinations chain.
 */
const combineHeavyPlanStepArbitrary: fc.Arbitrary<PlanStep> = fc.record({
  index: fc.nat({ max: GENERATED_FILE_SET_RECORDS.length - 1 }),
  change: fc.constantFrom<PlanStep['change']>(
    'combineIncoming',
    'combineIncoming',
    'combineIncoming',
    'choose',
    'reset',
    'edit',
    'clearEdit'
  ),
  option: fc.nat({ max: 10 }),
})

/** Every choice a reviewer can make for a record of `resourceType`. */
const choicesFor = (resourceType: string): readonly RecordChoice.Type[] => [
  RecordChoice.SaveAsNewRecord(),
  RecordChoice.DontAdd(),
  ...(SERVER_RECORDS[resourceType] ?? []).flatMap((existing) =>
    [[], ...(FIELDS_TAKEN[resourceType] ?? [])].map((fieldsTaken) =>
      RecordChoice.MergeIntoExistingRecord({
        existing,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })
    )
  ),
]

/** `options`' element at `option`, counted round. */
const pickOf = <A>(options: readonly A[], option: number): Option.Option<A> =>
  Arr.get(options, option % Math.max(options.length, 1))

/**
 * `plan` after one combination of incoming records: two of the records of
 * one type that can be combined, none with an identity match on the server
 * that may be its own, or three when `option` is odd, starting at `index`
 * among them counted round, the first in merge order terminal
 * (`recordsToCombineOf`). The terminal record is edited by `option` among
 * its type's edits when half of `option` is odd. `plan` itself when no
 * type has two such records, and when the combination is refused.
 */
const afterCombineStep = (
  plan: ImportPlan.Type,
  index: number,
  option: number
): ImportPlan.Type => {
  const combinableByType = Arr.dedupe(plan.entries.map(IncomingResource.resourceTypeOf))
    .map((resourceType) =>
      plan.entries.filter(
        (entry) =>
          IncomingResource.resourceTypeOf(entry) === resourceType &&
          !RecordReviewed.isCombinedIntoIncoming(entry) &&
          !PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)
      )
    )
    .filter((entries) => entries.length >= 2)
  return pipe(
    pickOf(combinableByType, index),
    Option.flatMap((entries) =>
      recordsToCombineOf(
        plan,
        Arr.dedupe(
          Arr.filterMap(Arr.range(0, 1 + (option % 2)), (offset) =>
            Option.map(Arr.get(entries, (index + offset) % entries.length), RecordKeyed.keyOf)
          )
        )
      )
    ),
    Option.flatMap((recordsToCombine) =>
      Either.getRight(
        combineIncomingRecords(plan, {
          ...recordsToCombine,
          editOfTerminal:
            Math.floor(option / 2) % 2 === 1
              ? Option.flatMap(ImportPlan.get(plan, recordsToCombine.terminal), (terminal) =>
                  pickOf(EDITS[IncomingResource.resourceTypeOf(terminal)] ?? [], option)
                )
              : Option.none(),
        })
      )
    ),
    Option.getOrElse(() => plan)
  )
}

/** `plan` after `step`. */
const afterPlanStep = (
  plan: ImportPlan.Type,
  { index, change, option }: PlanStep
): ImportPlan.Type =>
  change === 'combineIncoming'
    ? afterCombineStep(plan, index, option)
    : Option.match(Arr.get(plan.entries, index % plan.entries.length), {
        onNone: () => plan,
        onSome: (entry) => {
          const { record } = entry
          const resourceType = IncomingResource.resourceTypeOf(record)
          if (change === 'reset') return ImportPlan.reset(plan, [RecordKeyed.keyOf(record)])
          if (RecordReviewed.isCombinedIntoIncoming(entry) && change !== 'choose') return plan
          if (change === 'clearEdit')
            return ImportPlan.setEdit(plan, RecordKeyed.keyOf(record), Option.none())
          if (change === 'editAsItIs')
            return ImportPlan.setEdit(
              plan,
              RecordKeyed.keyOf(record),
              Option.some(IncomingResource.resourceOf(record))
            )
          if (change === 'edit')
            return ImportPlan.setEdit(
              plan,
              RecordKeyed.keyOf(record),
              pickOf(EDITS[resourceType] ?? [], option)
            )
          return Option.match(pickOf(choicesFor(resourceType), option), {
            onNone: () => plan,
            onSome: (choice) => {
              const key = RecordKeyed.keyOf(record)
              const isRefused = Option.exists(RecordChoice.existingRecordOf(choice), (existing) =>
                Option.isSome(otherRecordCollidingWith(plan, key, existing))
              )
              return isRefused ? plan : ImportPlan.choose(plan, [key], choice)
            },
          })
        },
      })

export {
  afterAnswerStep,
  afterPlanStep,
  answerStepArbitrary,
  BINARY_URL,
  generatedImportArbitrary,
  generatedPlanAskingOf,
  generatedPlanOf,
  combineHeavyPlanStepArbitrary,
  planStepArbitrary,
}
export type { AnswerStep, GeneratedImport, PlanStep }
