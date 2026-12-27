import {
  type Derivation,
  DerivationProvenance,
  type DerivedObservation,
  RuleDevice,
} from '@wildflowerhealthio/derivation-core'
import {
  type FhirBaseUrl,
  type FhirRequestError,
  SmartClient,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Effect, Option, type ParseResult, pipe, Schema } from 'effect'

import { relativeReferenceOf } from './relative-reference.ts'

/** A failed read of a saved value's Provenance or Device: a request, or an answer that is not what was asked for. */
type SavedValueReadFailure = FhirRequestError | ParseResult.ParseError

/**
 * What a saved value's `device` names, as the server holds it. A `device`
 * whose reference is `Device/<id>`, versioned or not, relative or under the
 * server's own FHIR base, is read from the server: its answer is `Rule`,
 * `NotARule` or `NotOnServer`.
 *
 * - `Rule`: a `RuleDevice`, a rule at one version.
 * - `NotARule`: a `Device` the server holds at `reference` that is no rule's.
 * - `NotOnServer`: the server holds nothing at `reference` (it answered 404
 *   or 410).
 * - `NoDeviceReference`: `device` says something, but no `Device/<id>` on
 *   this server to ask for: another server's URL, a `urn:uuid:`, a contained
 *   `#id`, a reference to another type, a malformed relative reference (an
 *   id made only of dots, a path of more parts), or an identifier or a
 *   display alone. `device` is what it does say.
 * - `Unnamed`: the value names nothing that worked it out: it has no
 *   `device`, as one changed by hand may not, or one with no reference,
 *   identifier or display.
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
const isNoSuchResource = (failure: SavedValueReadFailure): boolean =>
  failure._tag === 'FhirHttpError' && (failure.status === 404 || failure.status === 410)

/**
 * Whether `provenance` is of `stored`: one of its targets names `stored`, at
 * any version, relative or under the server's own FHIR base.
 */
const isProvenanceOf =
  (fhirBaseUrl: FhirBaseUrl, stored: DerivedObservation.Stored) =>
  (provenance: DerivationProvenance.Type): boolean =>
    provenance.target.some(({ reference }) =>
      pipe(
        Option.fromNullable(reference),
        Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
        Option.exists(({ resourceType, id }) => resourceType === 'Observation' && id === stored.id)
      )
    )

/** The part of an answer that says what it is: a Device read must answer a Device. */
const DeviceAnswerSchema = Schema.Struct({ resourceType: Schema.Literal('Device') })

/**
 * The Provenance of `stored`, at the id Generate writes it under. None when
 * the server holds nothing there, or what it holds targets another value:
 * that says nothing of how `stored` was saved. Any other failed request, or
 * an answer that is no Provenance, fails the read.
 */
const readValueProvenance = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  stored: DerivedObservation.Stored
): Effect.Effect<Option.Option<DerivationProvenance.Type>, SavedValueReadFailure, SmartClient> =>
  Effect.flatMap(SmartClient, (client) =>
    client
      .request(`Provenance/${encodeURIComponent(DerivationProvenance.idOf(derivation, stored.id))}`)
      .pipe(
        Effect.flatMap(Schema.decodeUnknown(withMandatoryId(Provenance.Schema))),
        Effect.asSome,
        Effect.catchIf(isNoSuchResource, () => Effect.succeedNone),
        Effect.map(Option.filter(isProvenanceOf(client.connection.fhirBaseUrl, stored)))
      )
  )

/** Whether `device` says anything: a reference, an identifier or a display. */
const saysAnything = ({
  reference,
  identifier,
  display,
}: IdentifierAndReference.ReferenceType): boolean =>
  reference !== null || identifier !== null || display !== null

/**
 * What `device`, a saved value's, names (see {@link SavedBy}). A
 * `Device/<id>`, versioned or not, is read at its id: the current Device,
 * since a rule's Device is PUT under one id for each rule and version, and
 * a version's own read would ask for a history the server need not keep.
 * An answer that is no Device, or any failed request but 404 or 410, fails
 * this read alone: the value's Provenance is read on its own.
 */
const readSavedBy = (
  device: IdentifierAndReference.ReferenceType | null
): Effect.Effect<SavedBy, SavedValueReadFailure, SmartClient> =>
  pipe(
    Option.fromNullable(device),
    Option.filter(saysAnything),
    Option.match({
      onNone: () => Effect.succeed(SavedBy.Unnamed()),
      onSome: (named) =>
        Effect.flatMap(SmartClient, (client) =>
          pipe(
            Option.fromNullable(named.reference),
            Option.flatMap((reference) =>
              pipe(
                relativeReferenceOf(client.connection.fhirBaseUrl)(reference),
                Option.filter(({ resourceType }) => resourceType === 'Device'),
                Option.map(({ id }) => ({ reference, id }))
              )
            ),
            Option.match({
              onNone: (): Effect.Effect<SavedBy, SavedValueReadFailure> =>
                Effect.succeed(SavedBy.NoDeviceReference({ device: named })),
              onSome: ({ reference, id }) =>
                client.request(`Device/${encodeURIComponent(id)}`).pipe(
                  Effect.tap(Schema.decodeUnknown(DeviceAnswerSchema)),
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
            })
          )
        ),
    })
  )

export { readSavedBy, readValueProvenance, SavedBy }
export type { SavedValueReadFailure }
