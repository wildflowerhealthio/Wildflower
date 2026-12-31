import type { FileSetRecord } from '../domain/index.ts'
import {
  detached,
  fileSetRecordOf,
  observationWire,
  OTHER_SOURCE,
  SOURCE,
} from './import-plan.test-helpers.ts'

/**
 * Builders for the tests of the records of an import that may be one person:
 * a person as one file brings them, and four files' Patients called Tyra
 * Banks, three of them one person and the fourth her namesake.
 */

/** The system of the health card numbers {@link personIn} writes. */
const HEALTH_CARD = 'https://province.example/health-card'

/** A person as a file writes them. */
interface WrittenPerson {
  readonly resourceType?: 'Patient' | 'Practitioner'
  readonly family?: string
  readonly given?: readonly string[]
  readonly birthDate?: string
  readonly healthCard?: string
  /** What else their resource states, as wire. */
  readonly fields?: object
}

/**
 * `person` as the file `fileName` brings them, designated by that name and
 * keyed by an account number of the file's own, so no two files' are one
 * record, with the health card number after it.
 */
const personIn = (
  fileName: string,
  {
    resourceType = 'Patient',
    family = 'Banks',
    given = ['Tyra'],
    birthDate,
    healthCard,
    fields = {},
  }: WrittenPerson,
  overrides: Partial<FileSetRecord.Parts> = {}
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType,
      name: [{ family, given }],
      birthDate,
      identifier: [
        { system: OTHER_SOURCE, value: `account-in-${fileName}` },
        ...(healthCard === undefined ? [] : [{ system: HEALTH_CARD, value: healthCard }]),
      ],
      ...fields,
    }),
    fileName,
    fileName,
    overrides
  )

/** Tyra Banks from the pharmacy, which states her phone number and no birth date. */
const pharmacyTyra: FileSetRecord.Type = personIn('pharmacy.har', {
  fields: { telecom: [{ system: 'phone', value: '555-0100' }] },
})

/** Tyra Banks from the lab, which writes her name in capitals and states her birth date and health card number. */
const labTyra: FileSetRecord.Type = personIn('lab.pdf', {
  family: 'BANKS',
  given: ['TYRA'],
  birthDate: '1990-04-02',
  healthCard: '1234',
})

/** Tyra Banks from the clinic, which states her birth date, health card number and gender. */
const clinicTyra: FileSetRecord.Type = personIn('clinic.har', {
  birthDate: '1990-04-02',
  healthCard: '1234',
  fields: { gender: 'female' },
})

/** Another Tyra Banks, from another lab: another birth date and health card number. */
const namesakeTyra: FileSetRecord.Type = personIn('other-lab.pdf', {
  birthDate: '1962-11-30',
  healthCard: '8870',
})

/** Nadia Okafor, whom nobody else in the files could be. */
const nadia: FileSetRecord.Type = personIn('nadia.har', {
  family: 'Okafor',
  given: ['Nadia'],
  birthDate: '1985-07-01',
})

/** A result in `fileName`, keyed by `value`, of the Patient it names by the health card number `healthCard`. */
const resultByHealthCard = (
  value: string,
  fileName: string,
  healthCard = '1234'
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value }],
      subject: { type: 'Patient', identifier: { system: HEALTH_CARD, value: healthCard } },
    }),
    value,
    fileName
  )

/** A result of the Patient of `fileName`, whom it names by their account number there. */
const resultOfPersonIn = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value: `result-in-${fileName}` }],
      subject: {
        type: 'Patient',
        identifier: { system: OTHER_SOURCE, value: `account-in-${fileName}` },
      },
    }),
    `result-in-${fileName}`,
    fileName
  )

export {
  clinicTyra,
  HEALTH_CARD,
  labTyra,
  nadia,
  namesakeTyra,
  personIn,
  pharmacyTyra,
  resultByHealthCard,
  resultOfPersonIn,
}
export type { WrittenPerson }
