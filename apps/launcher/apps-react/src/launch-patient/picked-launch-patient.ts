/**
 * The patient apps are opened for: the pick made on Home, held as React
 * state by one provider over Home and its launch route, for the signed-in
 * server (`picked-launch-patient-provider.tsx`). Underneath, the provider
 * keeps the pick in the tab's `sessionStorage`, per FHIR base, only so a
 * reload or a sign-in round trip doesn't lose it; this file alone reads and
 * writes it there. The pick is the tab's alone, never part of the home
 * screen the server stores.
 */

import { IdSchema } from '@wildflowerhealthio/fhir-r4/data-types'
import { type PatientOption } from '@wildflowerhealthio/patients-react'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { Option, Schema } from 'effect'
import { createContext } from 'react'

/**
 * An id a launch can name its patient by: FHIR's grammar for an id, and not
 * dots alone, as the server takes in a launch's `Patient/<id>` reference.
 */
const LaunchPatientId = IdSchema.pipe(
  Schema.filter((id) => !/^\.+$/u.test(id)),
  Schema.brand('LaunchPatientId')
)

/** A patient apps can be opened for: the option Home shows them as, with an id a launch can name. */
const PickableLaunchPatient = Schema.Struct({
  id: LaunchPatientId,
  displayName: Schema.String,
  birthDate: Schema.optionalWith(Schema.String, { exact: true }),
})
type PickableLaunchPatient = typeof PickableLaunchPatient.Type

/** `patient` as a pick, or none when a launch can't name them. */
const pickableLaunchPatientOf: (patient: PatientOption) => Option.Option<PickableLaunchPatient> =
  Schema.decodeOption(PickableLaunchPatient)

/** The pick as the tab keeps it: the patient's option, so it shows before the server's patients are read. */
const KeptLaunchPatientJson = Schema.parseJson(PickableLaunchPatient)

/** Where the tab keeps the pick made for the server at a FHIR base. */
const keptLaunchPatientKeyOf = (fhirBaseUrl: string): string =>
  `launcher-web.launch-patient:${fhirBaseUrl}`

/** The pick the tab keeps for the server at `fhirBaseUrl`, or none; kept text that is no pick reads as none. */
const keptLaunchPatientAt = (fhirBaseUrl: string): Option.Option<PickableLaunchPatient> =>
  Option.fromNullable(window.sessionStorage.getItem(keptLaunchPatientKeyOf(fhirBaseUrl))).pipe(
    Option.flatMap(Schema.decodeOption(KeptLaunchPatientJson))
  )

/**
 * Keeps `pick` as the tab's pick for the server at `fhirBaseUrl`, or forgets
 * it for "No patient". Encoding can't fail: a pick's id is branded as one
 * that passed the same schema.
 */
const keepLaunchPatientAt = (
  fhirBaseUrl: string,
  pick: Option.Option<PickableLaunchPatient>
): void => {
  const key = keptLaunchPatientKeyOf(fhirBaseUrl)
  Option.match(pick, {
    onNone: () => {
      window.sessionStorage.removeItem(key)
    },
    onSome: (patient) => {
      window.sessionStorage.setItem(key, Schema.encodeSync(KeptLaunchPatientJson)(patient))
    },
  })
}

/** Who apps are opened for on the signed-in server, and the way to change it. */
interface PickedLaunchPatient {
  /** The FHIR base of the server the pick is for: the signed-in server's. */
  readonly fhirBaseUrl: string
  /** The patient picked, or none: "No patient", which a tab starts with. */
  readonly pickedPatient: Option.Option<PickableLaunchPatient>
  /** Picks `patient`, or "No patient" for none. */
  readonly pick: (patient: Option.Option<PickableLaunchPatient>) => void
}

/** Holds the {@link PickedLaunchPatient} under a `PickedLaunchPatientProvider`; `null` outside one. */
const PickedLaunchPatientContext = createContext<PickedLaunchPatient | null>(null)
PickedLaunchPatientContext.displayName = 'PickedLaunchPatientContext'

/** Who apps are opened for, from the `PickedLaunchPatientProvider` above. */
const usePickedLaunchPatient = (): PickedLaunchPatient =>
  useContextOrThrow(PickedLaunchPatientContext)

export {
  keepLaunchPatientAt,
  keptLaunchPatientAt,
  pickableLaunchPatientOf,
  PickedLaunchPatientContext,
  usePickedLaunchPatient,
}
export type { PickableLaunchPatient, PickedLaunchPatient }
