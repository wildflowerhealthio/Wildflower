import type { DerivationProvenance, DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { relativeReferenceOf, SavedBy } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Array as Arr, Option, pipe } from 'effect'

import type { ValueState } from './-value-state.ts'

/** What a Provenance's activity code did to its value, in result words. */
const ACTIVITY_RESULTS: ReadonlyMap<string, ValueState> = new Map([
  ['CREATE', 'new'],
  ['UPDATE', 'updated'],
  ['NULLIFY', 'withdrawn'],
])

/** What worked the saved value out, as a person reads it: "Sleep each day, version 1". */
const savedByTextOf: (savedBy: SavedBy) => string = SavedBy.$match({
  Rule: ({ ruleDevice }) =>
    `${ruleDevice.deviceName[0].name}, version ${ruleDevice.version[0].value}`,
  NotARule: ({ reference }) => `something that is not a rule: ${reference}`,
  NotOnServer: ({ reference }) => `a Device the server holds no record of (${reference})`,
  NoDeviceReference: ({ device }) =>
    `${
      device.reference ??
      device.display ??
      [device.identifier?.system?.href, device.identifier?.value].filter(Boolean).join(' ')
    }, which names no Device on this server`,
  Unnamed: () => 'something the value does not name',
})

/**
 * What the value itself names as what worked it out, beside a Provenance that
 * names something else: "The value itself names Sleep each day, version 1 as
 * what worked it out.", or, when it names nothing, that it names nothing.
 */
const valueNamesSentenceOf = (savedBy: SavedBy): string =>
  SavedBy.$is('Unnamed')(savedBy)
    ? 'The value itself names nothing that worked it out.'
    : `The value itself names ${savedByTextOf(savedBy)} as what worked it out.`

/** A Provenance agent, as far as telling its part goes. */
interface Agent {
  readonly type: { readonly coding: ReadonlyArray<{ readonly code: string | null }> } | null
}

/** Whether `agent` takes the part `code` names: `RESP` for who asked, `assembler` for what put it together. */
const isAgentAs =
  (code: string) =>
  (agent: Agent): boolean =>
    (agent.type?.coding ?? []).some((coding) => coding.code === code)

/** The id of the Device `reference` names on the server at `fhirBaseUrl`, at any version. */
const deviceIdOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (reference: string | null): Option.Option<string> =>
    pipe(
      Option.fromNullable(reference),
      Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
      Option.filter(({ resourceType }) => resourceType === 'Device'),
      Option.map(({ id }) => id)
    )

/**
 * Whether two references name the same Device on the server at
 * `fhirBaseUrl`, at any version, relative or absolute, as the one reading of
 * references reads them.
 */
const isSameDevice =
  (fhirBaseUrl: FhirBaseUrl) =>
  (left: string | null, right: string | null): boolean =>
    pipe(
      Option.all([deviceIdOf(fhirBaseUrl)(left), deviceIdOf(fhirBaseUrl)(right)]),
      Option.exists(([leftId, rightId]) => leftId === rightId)
    )

/**
 * Who the Provenance says put the value together (its `assembler`): what the
 * value names, said as {@link savedByTextOf} says it, when they are the same
 * Device and it is read; otherwise as the Provenance names it. None when it
 * names no assembler.
 */
const assemblerTextOf = (
  fhirBaseUrl: FhirBaseUrl,
  saved: DerivationProvenance.Type,
  stored: DerivedObservation.Stored,
  savedBy: Option.Option<SavedBy>
): Option.Option<{ readonly text: string; readonly isWhatTheValueNames: boolean }> =>
  pipe(
    Arr.findFirst(saved.agent, isAgentAs('assembler')),
    Option.map(({ who }) => {
      const isWhatTheValueNames = isSameDevice(fhirBaseUrl)(
        who.reference,
        stored.device?.reference ?? null
      )
      return {
        isWhatTheValueNames,
        text: pipe(
          savedBy,
          Option.filter(() => isWhatTheValueNames),
          Option.map(savedByTextOf),
          Option.getOrElse(() =>
            [who.display, who.reference === null ? null : `(${who.reference})`]
              .filter((part) => part !== null)
              .join(' ')
          )
        ),
      }
    })
  )

export { ACTIVITY_RESULTS, assemblerTextOf, isAgentAs, savedByTextOf, valueNamesSentenceOf }
