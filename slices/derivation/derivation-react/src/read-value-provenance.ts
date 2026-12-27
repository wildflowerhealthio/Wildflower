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

/** A failed read of a stored value's Provenance: a request, or an answer that is no Provenance. */
type ValueProvenanceReadFailure = FhirRequestError | ParseResult.ParseError

/**
 * What a saved value's `device` names, as the server holds it.
 *
 * - `Rule`: a `RuleDevice`, a rule at one version.
 * - `NotARule`: a `Device` the server holds at `reference` that is no rule's.
 * - `NotOnServer`: the server holds nothing at `reference` (it answered 404
 *   or 410).
 * - `NoDeviceReference`: `device` says what worked the value out only as an
 *   absolute URL, an identifier or a display, so there is no `Device/<id>`
 *   to ask the server for; `device` is what it does say.
 * - `Unnamed`: the value has no `device`, as one changed by hand may not.
 */
type SavedBy = Data.TaggedEnum<{
  Rule: { readonly ruleDevice: RuleDevice.Type }
  NotARule: { readonly reference: string }
  NotOnServer: { readonly reference: string }
  NoDeviceReference: { readonly device: IdentifierAndReference.ReferenceType }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unnamed: Record<never, never>
}>

const SavedBy = Data.taggedEnum<SavedBy>()

/** Whether a failed request is the server answering that it holds no such resource: 404 or 410. */
const isNoSuchResource = (failure: ValueProvenanceReadFailure): boolean =>
  failure._tag === 'FhirHttpError' && (failure.status === 404 || failure.status === 410)

/** Whether `provenance` is of `stored`: one of its targets is `stored`. */
const isProvenanceOf =
  (stored: DerivedObservation.Stored) =>
  (provenance: DerivationProvenance.Type): boolean =>
    provenance.target.some((target) =>
      Option.contains(IdentifierAndReference.referencedIdOf(target, 'Observation'), stored.id)
    )

/**
 * The Provenance of `stored`, at the id Generate writes it under. None when
 * the server holds nothing there, or what it holds targets another value:
 * that says nothing of how `stored` was saved. Any other failed request, or
 * an answer that is no Provenance, fails the read.
 */
const readValueProvenance = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  stored: DerivedObservation.Stored
): Effect.Effect<
  Option.Option<DerivationProvenance.Type>,
  ValueProvenanceReadFailure,
  SmartClient
> =>
  SmartClient.pipe(
    Effect.flatMap((client) =>
      client.request(
        `Provenance/${encodeURIComponent(DerivationProvenance.idOf(derivation, stored.id))}`
      )
    ),
    Effect.flatMap(Schema.decodeUnknown(withMandatoryId(Provenance.Schema))),
    Effect.asSome,
    Effect.catchIf(isNoSuchResource, () => Effect.succeedNone),
    Effect.map(Option.filter(isProvenanceOf(stored)))
  )

/**
 * What `device`, a saved value's, names: read from the server only when it
 * is a `Device/<id>` reference. What the server holds there is `Rule` when it
 * decodes as a `RuleDevice` and `NotARule` otherwise; a 404 or 410 is
 * `NotOnServer`. Any other failed request fails this read alone: the value's
 * Provenance is read on its own.
 */
const readSavedBy = (
  device: IdentifierAndReference.ReferenceType | null
): Effect.Effect<SavedBy, FhirRequestError, SmartClient> =>
  Option.match(Option.fromNullable(device), {
    onNone: () => Effect.succeed(SavedBy.Unnamed()),
    onSome: (named) =>
      Option.match(
        Option.all({
          reference: Option.fromNullable(named.reference),
          deviceId: IdentifierAndReference.referencedIdOf(named, 'Device'),
        }),
        {
          onNone: () => Effect.succeed(SavedBy.NoDeviceReference({ device: named })),
          onSome: ({ reference, deviceId }) =>
            SmartClient.pipe(
              Effect.flatMap((client) => client.request(`Device/${encodeURIComponent(deviceId)}`)),
              Effect.map((found) =>
                pipe(
                  Schema.decodeUnknownOption(RuleDevice.Schema)(found),
                  Option.match({
                    onNone: () => SavedBy.NotARule({ reference }),
                    onSome: (ruleDevice) => SavedBy.Rule({ ruleDevice }),
                  })
                )
              ),
              Effect.catchIf(isNoSuchResource, () =>
                Effect.succeed(SavedBy.NotOnServer({ reference }))
              )
            ),
        }
      ),
  })

export { readSavedBy, readValueProvenance, SavedBy }
export type { ValueProvenanceReadFailure }
