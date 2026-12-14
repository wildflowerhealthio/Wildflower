import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet, Option, type Record } from 'effect'
import fc from 'fast-check'

import {
  ExternalReferenceExactMatches,
  ImportPlan,
  type IncomingRecord,
  IncomingResource,
  type PlacedResource,
  RecordChoice,
  RecordKeyed,
  RecordWithCandidates,
} from '../../domain/index.ts'
import {
  exactMatches,
  fuzzyMatches,
  copyOf,
  countingMinter,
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
import { planOf } from '../../testing/resolve-plan.test-helpers.ts'

/**
 * A generated import for the properties of resolving a plan again and
 * again through one resolution memo: copies that exercise every rule of a
 * resolution (placeholders, records merging into one server record, a
 * record not added that others name, a reference by a provisional literal,
 * a `Binary` named by its source URL, a source file and a resource stamped
 * with it, a reference to a Patient in no file the server holds, an id
 * minted over a server record under a derived id), what the server holds
 * of them, and the reviewer's steps over its plan, each a choice, a reset
 * or an edit (among them one that leaves the record's resource as it is).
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

/** A Practitioner keyed by Tyra's identifier: a reference landing on Tyra's stub, typed Practitioner, links to it. */
const practitionerKeyedLikeTyra = copyOf(
  detached({
    resourceType: 'Practitioner',
    identifier: [{ system: SOURCE, value: 'tyra' }],
    name: [{ text: 'Dr. Tyra' }],
  }),
  'pr-tyra'
)

/** A placeholder Patient keyed by `ghost`, which a decoded Patient carries as its second identifier. */
const ghost = copyOf(detached(tyraWire('ghost')), 'ghost#placeholder', 'c.har', {
  isPlaceholder: true,
})

/**
 * Every copy a generated import can bring, in plan order: Tyra from two
 * files, another Patient, two prescriptions naming Tyra (one by her
 * provisional literal) and the placeholder Dr. Brown they name, a `Binary`
 * a source served and a DocumentReference naming it by that URL, a source
 * file, and an Observation stamped with it naming a Patient in no file.
 * Then a Practitioner keyed by Tyra's identifier, a DocumentReference
 * naming Tyra by her provisional literal typed as a Practitioner, a
 * placeholder Patient, a decoded Patient carrying the placeholder's
 * identifier as its second, and an Observation naming the placeholder by
 * its provisional literal. Tyra and the placeholder Patient can merge into
 * one server record, and so can Dr. Brown and the Practitioner.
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
  practitionerKeyedLikeTyra,
  copyOf(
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
  copyOf(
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
  copyOf(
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
  readonly tyraExactMatches: readonly FhirResourceWithId[]
  readonly otherPatientExactMatches: readonly FhirResourceWithId[]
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
  RecordKeyed.sameKey(record, RecordKeyed.keyOf(copy))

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
    return ResourceMatch.ExactMatches({ resources: patients })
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
    Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(elsewhereWire)))
  )
)

/** Find candidates on `server`. */
const candidatesByGenerated =
  (server: GeneratedServer): CandidatesBy =>
  (records) => {
    const mintId = countingMinter()
    return records.map((record) =>
      RecordWithCandidates.make(mintId, {
        record,
        searchResult: searchResultFor(server, record),
        serverRecordUnderDerivedId:
          server.sourceFileUnderDerivedId && isRecordOf(record, generatedSourceFile)
            ? Option.some(storedSourceFile)
            : Option.none(),
      })
    )
  }

/** Find external reference targets on `server`. */
const externalReferenceTargetsByGenerated =
  (server: GeneratedServer): ExternalReferenceTargetsBy =>
  (externalReferences) =>
    ExternalReferenceExactMatches.fromEntries(
      externalReferences.map((externalReference) => [
        externalReference,
        server.elsewhereFound && LogicalReference.key(externalReference) === elsewhereKey
          ? [storedElsewhere]
          : [],
      ])
    )

/** A generated import: Tyra, a prescription and Dr. Brown always, any of the other copies, and any server. */
const generatedImportArbitrary: fc.Arbitrary<GeneratedImport> = fc.record({
  copies: fc
    .subarray([...GENERATED_COPIES])
    .map((brought) =>
      GENERATED_COPIES.filter((copy) => ALWAYS_BROUGHT.includes(copy) || brought.includes(copy))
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
const generatedPlanOf = ({ copies, server }: GeneratedImport): ImportPlan.Type =>
  planOf(copies, candidatesByGenerated(server), externalReferenceTargetsByGenerated(server))

/**
 * One reviewer's step over a generated plan: a choice for the record at
 * `index` (by `option` among the choices its type has), a reset of its
 * choice, an edit (by `option` among its type's edits), an edit to the
 * record's own resource, or its edit cleared.
 */
interface PlanStep {
  readonly index: number
  readonly change: 'choose' | 'reset' | 'edit' | 'editAsItIs' | 'clearEdit'
  readonly option: number
}

const planStepArbitrary: fc.Arbitrary<PlanStep> = fc.record({
  index: fc.nat({ max: GENERATED_COPIES.length - 1 }),
  change: fc.constantFrom('choose', 'choose', 'choose', 'reset', 'edit', 'editAsItIs', 'clearEdit'),
  option: fc.nat({ max: 8 }),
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
  Option.match(Arr.get(plan.entries, index % plan.entries.length), {
    onNone: () => plan,
    onSome: ({ record }) => {
      const resourceType = IncomingResource.resourceTypeOf(record)
      if (change === 'reset') return ImportPlan.reset(plan, [RecordKeyed.keyOf(record)])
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
        onSome: (choice) => ImportPlan.choose(plan, [RecordKeyed.keyOf(record)], choice),
      })
    },
  })

export { afterPlanStep, BINARY_URL, generatedImportArbitrary, generatedPlanOf, planStepArbitrary }
