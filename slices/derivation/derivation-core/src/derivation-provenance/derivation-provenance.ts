import {
  CodeableConcept,
  IdentifierAndReference,
  type WithMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  Provenance,
  type ProvenanceAgent,
  type ProvenanceEntity,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type DateTime, Option, Schema } from 'effect'

import type * as DerivedObservation from '../derived-observation/derived-observation.ts'
import * as RuleDevice from '../rule-device/rule-device.ts'

/** HL7's v3 DataOperation code system: what the activity did to its target. */
const DATA_OPERATION_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v3-DataOperation'

/**
 * One write of one derived Observation, as its Provenance tells it.
 *
 * - `Created`: made, and nothing was stored under its id. `CREATE`.
 * - `Updated`: made, and what was stored under its id said something else. `UPDATE`.
 * - `Withdrawn`: stored, and nothing supports it any more, so it is written
 *   again `entered-in-error`. `NULLIFY`, from no source.
 */
type Write = Data.TaggedEnum<{
  Created: { readonly made: DerivedObservation.Made }
  Updated: { readonly made: DerivedObservation.Made }
  Withdrawn: { readonly withdrawn: DerivedObservation.Stored }
}>

const Write = Data.taggedEnum<Write>()

/** Who asked for a generation, and when it was generated: the same for every write of it. */
interface Asked {
  /** Who pressed Generate, when the grant's `fhirUser` names them. */
  readonly askedBy: Option.Option<IdentifierAndReference.ReferenceType>
  readonly recorded: DateTime.Utc
}

/**
 * The Provenance of one write of one derived Observation: which rule made it,
 * from which sources at which versions, who asked, and when.
 *
 * @remarks
 * One for each derived Observation, stored under an id from the
 * Observation's, so generating again replaces it and the server's history
 * keeps the earlier ones.
 */
type Type = WithMandatoryId<Provenance.Type>

/** The decoded `Provenance` every one starts from, for a write to be spread onto. */
const emptyProvenance: Provenance.Type = Schema.decodeUnknownSync(Provenance.Schema)({
  resourceType: 'Provenance',
  target: [],
  recorded: '1970-01-01T00:00:00Z',
  agent: [],
})

const emptyAgent: typeof ProvenanceAgent.Schema.Type = {
  id: null,
  extension: [],
  modifierExtension: [],
  type: null,
  role: [],
  who: IdentifierAndReference.emptyReference,
  onBehalfOf: null,
}

/** Provenance's own participant type for a device that put the record together. */
const ASSEMBLER: CodeableConcept.Type = CodeableConcept.make({
  system: 'http://terminology.hl7.org/CodeSystem/provenance-participant-type',
  code: 'assembler',
  display: 'Assembler',
  text: null,
})

/**
 * The person who asked: v3's responsible party, who answers for the write the
 * device carried out on their asking.
 */
const RESPONSIBLE_PARTY: CodeableConcept.Type = CodeableConcept.make({
  system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType',
  code: 'RESP',
  display: 'responsible party',
  text: null,
})

/** A source as it was read: `<type>/<id>/_history/<versionId>`, or unversioned from a server that gave no version. */
const sourceAsReadOf = (source: FhirResourceWithId): IdentifierAndReference.ReferenceType => ({
  ...IdentifierAndReference.emptyReference,
  reference: Option.match(Option.fromNullable(source.meta?.versionId), {
    onNone: () => literalReferenceOf(source),
    onSome: (versionId) => `${literalReferenceOf(source)}/_history/${versionId}`,
  }),
})

/** `source` as an entity the derivation used. */
const entityOf = (source: FhirResourceWithId): typeof ProvenanceEntity.Schema.Type => ({
  id: null,
  extension: [],
  modifierExtension: [],
  role: 'derivation',
  what: sourceAsReadOf(source),
  agent: [],
})

const activityOf = (code: 'CREATE' | 'UPDATE' | 'NULLIFY', display: string): CodeableConcept.Type =>
  CodeableConcept.make({ system: DATA_OPERATION_SYSTEM, code, display, text: null })

/** What `write` did, the Observation it did it to, and the sources it used. */
const partsOf = Write.$match({
  Created: ({ made }) => ({
    activity: activityOf('CREATE', 'create'),
    target: made.observation,
    sources: made.sources,
  }),
  Updated: ({ made }) => ({
    activity: activityOf('UPDATE', 'revise'),
    target: made.observation,
    sources: made.sources,
  }),
  Withdrawn: ({ withdrawn }) => ({
    activity: activityOf('NULLIFY', 'nullify'),
    target: withdrawn,
    sources: [],
  }),
})

/** The id the Provenance of a write of `observationId` is stored under. */
const idOf = (
  derivation: Pick<RuleDevice.RuleAtVersion, 'canonical'>,
  observationId: string
): string => localResourceId(derivation.canonical.href, 'Provenance', observationId)

/** The Provenance of `write`, made by `derivation` at its version as `asked`. */
const make = (derivation: RuleDevice.RuleAtVersion, asked: Asked, write: Write): Type => {
  const { activity, target, sources } = partsOf(write)
  return {
    ...emptyProvenance,
    id: idOf(derivation, target.id),
    target: [IdentifierAndReference.referenceTo({ resourceType: 'Observation', id: target.id })],
    recorded: asked.recorded,
    policy: [`${derivation.canonical.href}|${derivation.version}`],
    activity,
    agent: [
      { ...emptyAgent, type: ASSEMBLER, who: RuleDevice.referenceOf(derivation) },
      ...Option.toArray(
        Option.map(asked.askedBy, (person) => ({
          ...emptyAgent,
          type: RESPONSIBLE_PARTY,
          who: person,
        }))
      ),
    ],
    entity: sources.map(entityOf),
  }
}

export { idOf, make, sourceAsReadOf, Write }
export type { Asked, Type }
