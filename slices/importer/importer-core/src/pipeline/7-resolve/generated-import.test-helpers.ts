import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Equal, HashSet, Option, type Record } from 'effect'
import fc from 'fast-check'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as MatchedExternalReference from '../5-match/matched-external-reference.ts'
import * as MatchedRecord from '../5-match/matched-record.ts'
import * as MatchedRecords from '../5-match/matched-records.ts'
import {
  candidate,
  copyOf,
  detached,
  drBrownWire,
  type MatchedBy,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  stored,
  storedBrown,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import { NOW, planOf } from './resolve-plan.test-helpers.ts'

/**
 * A generated import for the properties of resolving a plan again and
 * again: copies that exercise every rule of a resolution (placeholders,
 * records sharing one server record, a record not added that others name,
 * a `Binary` named by its source URL, a source file and a resource stamped
 * with it, a reference to a Patient in no file the server holds, a fresh
 * id), what the server holds of them, and the reviewer's steps over its
 * plan, each a choice, a reset or an edit (among them one that leaves the
 * record's resource as it is), with the instant it is resolved at after.
 */

/** An instant after {@link NOW}, by which Tyra's first name has ended, so a stub to her shows another. */
const LATER = DateTime.unsafeMake('2027-06-01T12:00:00Z')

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

const generatedTyra = copyOf(detached(namedTyraWire()), 'tyra', 'a.har')
const generatedBrown = copyOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', {
  isPlaceholder: true,
})
const generatedSourceFile = copyOf(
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

const generatedOtherPatient = copyOf(
  detached(tyraWire('tyra-2', { gender: 'female' }, OTHER_SOURCE)),
  'tyra-2',
  'b.pdf'
)
const generatedPrescription = copyOf(
  detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' })),
  'rx-1'
)

/**
 * Every copy a generated import can bring, in plan order: Tyra from two
 * files, another Patient, two prescriptions naming Tyra (one by her
 * provisional literal) and the placeholder Dr. Brown they name, a `Binary`
 * a source served and a DocumentReference naming it by that URL, a source
 * file, and an Observation stamped with it naming a Patient in no file.
 */
const GENERATED_COPIES: readonly PlacedResource.Type[] = [
  generatedTyra,
  copyOf(detached(namedTyraWire({ gender: 'female' })), 'tyra', 'b.pdf'),
  generatedOtherPatient,
  generatedPrescription,
  copyOf(
    detached({
      ...prescriptionWire('rx-2', { system: NAMES, value: 'Dr. Brown' }),
      subject: { reference: `Patient/${generatedTyra.provisionalId.id}` },
    }),
    'rx-2'
  ),
  generatedBrown,
  copyOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), 'b-1', 'a.har', {
    sourceUrl: Option.some(new URL(BINARY_URL)),
    provisionalId: { _tag: 'Derived', id: 'b-1' },
  }),
  copyOf(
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
  copyOf(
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
]

/** The copies every generated import brings. */
const ALWAYS_BROUGHT: readonly PlacedResource.Type[] = [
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

/** The server records a record of each type can merge into, the first two Patients both Tyra. */
const SERVER_RECORDS: Record.ReadonlyRecord<string, readonly FhirResourceWithId[]> = {
  Patient: [stored({ ...namedTyraWire(), id: 'p-1' }), stored({ ...namedTyraWire(), id: 'p-2' })],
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
  Patient: [['gender'], ['gender', 'birthDate']],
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
  readonly tyraCandidates: readonly FhirResourceWithId[]
  readonly otherPatientCandidates: readonly FhirResourceWithId[]
  readonly brownFound: boolean
  readonly prescriptionFound: boolean
  readonly sourceFileUnderDerivedId: boolean
  readonly elsewhereFound: boolean
}

/** A generated import: the copies it brings, in plan order, and what the server holds of them. */
interface GeneratedImport {
  readonly copies: readonly PlacedResource.Type[]
  readonly server: GeneratedServer
}

/** Whether `record` is the record `copy` brings. */
const isRecordOf = (record: IncomingRecord.Type, copy: PlacedResource.Type): boolean =>
  Equal.equals(record.key, IncomingRecord.recordKeyOf(copy))

/** The candidates `server` finds for `record`. */
const candidatesFor = (
  server: GeneratedServer,
  record: IncomingRecord.Type
): readonly ResourceMatch.Candidate[] => {
  const patients = [
    ...(isRecordOf(record, generatedTyra) ? server.tyraCandidates : []),
    ...(isRecordOf(record, generatedOtherPatient) ? server.otherPatientCandidates : []),
  ].map((resource) => candidate(resource, 'certain', 'identifier'))
  const brown =
    server.brownFound && isRecordOf(record, generatedBrown)
      ? [candidate(storedBrown, 'probable', 'name')]
      : []
  const prescription =
    server.prescriptionFound && isRecordOf(record, generatedPrescription)
      ? [candidate(storedPrescriptionWithStub, 'certain', 'identifier')]
      : []
  return [...patients, ...brown, ...prescription]
}

const elsewhereKey = LogicalReference.key(
  LogicalReference.make(
    'Patient',
    Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(elsewhereWire)))
  )
)

/** Match against `server`. */
const matchedByGenerated =
  (server: GeneratedServer): MatchedBy =>
  (records, externalReferences) =>
    MatchedRecords.make({
      records: records.map((record) =>
        MatchedRecord.make({
          record,
          candidates: candidatesFor(server, record),
          serverRecordUnderDerivedId:
            server.sourceFileUnderDerivedId && isRecordOf(record, generatedSourceFile)
              ? Option.some(storedSourceFile)
              : Option.none(),
        })
      ),
      externalReferences: externalReferences.map((externalReference) =>
        server.elsewhereFound && LogicalReference.key(externalReference) === elsewhereKey
          ? MatchedExternalReference.make({
              externalReference,
              candidates: [candidate(storedElsewhere, 'certain', 'identifier')],
            })
          : MatchedExternalReference.unmatched(externalReference)
      ),
    })

/** A generated import: Tyra, a prescription and Dr. Brown always, any of the other copies, and any server. */
const generatedImportArbitrary: fc.Arbitrary<GeneratedImport> = fc.record({
  copies: fc
    .subarray([...GENERATED_COPIES])
    .map((brought) =>
      GENERATED_COPIES.filter((copy) => ALWAYS_BROUGHT.includes(copy) || brought.includes(copy))
    ),
  server: fc.record({
    tyraCandidates: fc.subarray([...(SERVER_RECORDS['Patient'] ?? [])]),
    otherPatientCandidates: fc.subarray([...(SERVER_RECORDS['Patient'] ?? [])]),
    brownFound: fc.boolean(),
    prescriptionFound: fc.boolean(),
    sourceFileUnderDerivedId: fc.boolean(),
    elsewhereFound: fc.boolean(),
  }),
})

/** The plan of `generated`, as suggested. */
const generatedPlanOf = ({ copies, server }: GeneratedImport): ImportPlan.Type =>
  planOf(copies, matchedByGenerated(server))

/**
 * One reviewer's step over a generated plan, and the instant the plan is
 * resolved at after it: a choice for the record at `index` (by `option`
 * among the choices its type has), a reset of its choice, an edit (by
 * `option` among its type's edits), an edit to the record's own resource,
 * or its edit cleared.
 */
interface PlanStep {
  readonly index: number
  readonly change: 'choose' | 'reset' | 'edit' | 'editAsItIs' | 'clearEdit'
  readonly option: number
  readonly later: boolean
}

const planStepArbitrary: fc.Arbitrary<PlanStep> = fc.record({
  index: fc.nat({ max: GENERATED_COPIES.length - 1 }),
  change: fc.constantFrom('choose', 'choose', 'choose', 'reset', 'edit', 'editAsItIs', 'clearEdit'),
  option: fc.nat({ max: 8 }),
  later: fc.boolean(),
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

/** `plan` after `step`. */
const afterPlanStep = (
  plan: ImportPlan.Type,
  { index, change, option }: PlanStep
): ImportPlan.Type =>
  Option.match(Arr.get(plan.records, index % plan.records.length), {
    onNone: () => plan,
    onSome: ({ record }) => {
      const resourceType = IncomingRecord.resourceTypeOf(record)
      if (change === 'reset') return ImportPlan.reset(plan, [record.key])
      if (change === 'clearEdit') return ImportPlan.setEdit(plan, record.key, Option.none())
      if (change === 'editAsItIs')
        return ImportPlan.setEdit(plan, record.key, Option.some(IncomingRecord.resourceOf(record)))
      if (change === 'edit')
        return ImportPlan.setEdit(plan, record.key, pickOf(EDITS[resourceType] ?? [], option))
      return Option.match(pickOf(choicesFor(resourceType), option), {
        onNone: () => plan,
        onSome: (choice) => ImportPlan.choose(plan, [record.key], choice),
      })
    },
  })

/** The instant a plan is resolved at after `step`. */
const nowAfter = ({ later }: PlanStep): DateTime.DateTime => (later ? LATER : NOW)

export {
  afterPlanStep,
  generatedImportArbitrary,
  generatedPlanOf,
  LATER,
  nowAfter,
  planStepArbitrary,
}
export type { PlanStep }
