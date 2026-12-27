import {
  type Derivation,
  DerivationProvenance,
  type DerivedObservation,
  RuleDevice,
} from '@wildflowerhealthio/derivation-core'
import { type FhirRequestError, SmartClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import { IdentifierAndReference, withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Effect, Option, type ParseResult, pipe, Schema } from 'effect'

/** A failed read of a stored value's Provenance or rule: a request, or an answer that does not decode. */
type ValueProvenanceReadFailure = FhirRequestError | ParseResult.ParseError

/**
 * What a saved value's `device` names, as the server holds it.
 *
 * - `Rule`: a `RuleDevice`, a rule at one version.
 * - `NotARule`: a `Device` that is no rule's, at `reference`.
 * - `NotOnServer`: nothing at `reference`, or `reference` names no Device.
 * - `Unnamed`: the value has no `device`, as one changed by hand may not.
 */
type SavedBy = Data.TaggedEnum<{
  Rule: { readonly ruleDevice: RuleDevice.Type }
  NotARule: { readonly reference: string }
  NotOnServer: { readonly reference: string }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unnamed: Record<never, never>
}>

const SavedBy = Data.taggedEnum<SavedBy>()

/**
 * What the server holds of how one stored value was written: the Provenance
 * Generate wrote beside it, none when there is none of it, and what its
 * `device` names.
 */
interface ValueProvenance {
  readonly provenance: Option.Option<DerivationProvenance.Type>
  readonly savedBy: SavedBy
}

/** Whether a failed request is the server answering that it holds no such resource: 404 or 410. */
const isNoSuchResource = (failure: ValueProvenanceReadFailure): boolean =>
  failure._tag === 'FhirHttpError' && (failure.status === 404 || failure.status === 410)

/** The resource at `path` under the FHIR base, decoded by `schema`; none when the server has none there. */
const readIfFound = <A, I>(
  schema: Schema.Schema<A, I>,
  path: string
): Effect.Effect<Option.Option<A>, ValueProvenanceReadFailure, SmartClient> =>
  SmartClient.pipe(
    Effect.flatMap((client) => client.request(path)),
    Effect.flatMap(Schema.decodeUnknown(schema)),
    Effect.asSome,
    Effect.catchIf(isNoSuchResource, () => Effect.succeedNone)
  )

/** Whether `provenance` is of `stored`: one of its targets is `stored`. */
const isProvenanceOf =
  (stored: DerivedObservation.Stored) =>
  (provenance: DerivationProvenance.Type): boolean =>
    provenance.target.some((target) =>
      Option.contains(IdentifierAndReference.referencedIdOf(target, 'Observation'), stored.id)
    )

/**
 * What `stored`'s `device` names, read and decoded on its own: a Device that
 * is no `RuleDevice` is said to be one, and never fails the read.
 */
const savedByOf = (
  stored: DerivedObservation.Stored
): Effect.Effect<SavedBy, FhirRequestError, SmartClient> => {
  return Option.match(Option.fromNullable(stored.device), {
    onNone: () => Effect.succeed(SavedBy.Unnamed()),
    onSome: (device) => {
      const reference = device.reference ?? 'no reference'
      return pipe(
        IdentifierAndReference.referencedIdOf(device, 'Device'),
        Option.match({
          onNone: () => Effect.succeed(SavedBy.NotOnServer({ reference })),
          onSome: (deviceId) =>
            SmartClient.pipe(
              Effect.flatMap((client) => client.request(`Device/${encodeURIComponent(deviceId)}`)),
              Effect.map((found) =>
                Option.match(Schema.decodeUnknownOption(RuleDevice.Schema)(found), {
                  onNone: () => SavedBy.NotARule({ reference }),
                  onSome: (ruleDevice) => SavedBy.Rule({ ruleDevice }),
                })
              ),
              Effect.catchIf(isNoSuchResource, () =>
                Effect.succeed(SavedBy.NotOnServer({ reference }))
              )
            ),
        })
      )
    },
  })
}

/**
 * Read the Provenance of `stored`, at the id Generate writes it under, and
 * what its `device` names (`savedByOf`). A Provenance at that id
 * whose target is not `stored` is none: it says nothing of how `stored` was
 * saved.
 */
const readValueProvenance = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  stored: DerivedObservation.Stored
): Effect.Effect<ValueProvenance, ValueProvenanceReadFailure, SmartClient> =>
  Effect.all(
    {
      provenance: readIfFound(
        withMandatoryId(Provenance.Schema),
        `Provenance/${encodeURIComponent(DerivationProvenance.idOf(derivation, stored.id))}`
      ).pipe(Effect.map(Option.filter(isProvenanceOf(stored)))),
      savedBy: savedByOf(stored),
    },
    { concurrency: 'unbounded' }
  )

export { readValueProvenance, SavedBy }
export type { ValueProvenance, ValueProvenanceReadFailure }
