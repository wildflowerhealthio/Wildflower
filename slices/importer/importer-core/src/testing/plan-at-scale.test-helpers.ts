import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { ProvisionalId } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, HashMap, HashSet, Option } from 'effect'

import * as RecordWithCandidates from '../domain/candidates/record-with-candidates.ts'
import * as ImportPlan from '../domain/plan/import-plan.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import type * as FileSetRecord from '../domain/records/file-set-record.ts'
import * as IncomingRecord from '../domain/records/incoming-record.ts'
import type * as RecordKey from '../domain/records/record-key.ts'
import * as RecordKeyed from '../domain/records/record-keyed.ts'
import * as PlanResolution from '../review/resolve/plan-resolution.ts'
import {
  type CandidatesBy,
  countingMinter,
  detached,
  exactMatches,
  fileSetRecordOf,
  prescriptionWire,
  SOURCE,
  stored,
  tyraWire,
} from './import-plan.test-helpers.ts'
import { planOf, resolutionOf } from './resolve-plan.test-helpers.ts'

/**
 * Builders of imports as large as asked, for timing the import plan:
 * a prescribing import of one Patient, 20 Practitioners and any number of
 * prescriptions, imported first or again, and records that merge into one
 * server record or each into its own.
 */

/** How many Practitioners a prescribing import brings. */
const PRACTITIONERS = 20

/** The identifier system a prescribing import keys its Practitioners by. */
const PRACTITIONER_IDS = 'https://pharmacy.example/practitioner-id'

/** The field a merging record takes that its server record lacks. */
const TAKEN_FIELD = 'telecom'

/** Practitioner `index`'s identifier: `pr-<index>` under {@link PRACTITIONER_IDS}. */
const practitionerIdentifierOf = (
  index: number
): { readonly system: string; readonly value: string } => ({
  system: PRACTITIONER_IDS,
  value: `pr-${index}`,
})

/** Practitioner `index`'s wire, keyed by {@link practitionerIdentifierOf}. */
const practitionerWire = (index: number): object => ({
  resourceType: 'Practitioner',
  identifier: [practitionerIdentifierOf(index)],
  name: [{ family: `Doctor${index}`, given: ['Pat'] }],
})

/**
 * The file-set record of `wire`, a keyed record, that the file `a.har`
 * brings under `batchScopedKey`, under the provisional id Place gives it:
 * the one its key derives, the same on every import.
 */
const keyedFileSetRecordOf = (wire: object, batchScopedKey: string): FileSetRecord.Type => {
  const resource = detached(wire)
  return fileSetRecordOf(resource, batchScopedKey, 'a.har', {
    provisionalId: ProvisionalId.make(resource, countingMinter()),
  })
}

/**
 * A prescribing import's file-set records, from one file, in plan order:
 * Tyra's Patient with `tyraFields` over her, {@link PRACTITIONERS}
 * Practitioners, and `prescriptions` MedicationRequests for Tyra, the
 * prescription at `index` naming Practitioner `index` modulo
 * {@link PRACTITIONERS} as its requester. Each is keyed
 * ({@link keyedFileSetRecordOf}), and every reference names its record by
 * identifier.
 */
const prescribingFileSetRecordsOf = (
  prescriptions: number,
  tyraFields: object
): readonly FileSetRecord.Type[] => [
  keyedFileSetRecordOf(tyraWire('tyra', tyraFields), 'tyra'),
  ...Arr.makeBy(PRACTITIONERS, (index) =>
    keyedFileSetRecordOf(practitionerWire(index), `pr-${index}`)
  ),
  ...Arr.makeBy(prescriptions, (index) =>
    keyedFileSetRecordOf(
      prescriptionWire(`rx-${index}`, practitionerIdentifierOf(index % PRACTITIONERS)),
      `rx-${index}`
    )
  ),
]

/** A prescribing import of `prescriptions` as first read ({@link prescribingFileSetRecordsOf}), Tyra stating no gender. */
const prescribingImportOf = (prescriptions: number): readonly FileSetRecord.Type[] =>
  prescribingFileSetRecordsOf(prescriptions, {})

/** A prescribing import of `prescriptions` read again ({@link prescribingFileSetRecordsOf}), Tyra now stating her gender. */
const prescribingImportAgainOf = (prescriptions: number): readonly FileSetRecord.Type[] =>
  prescribingFileSetRecordsOf(prescriptions, { gender: 'female' })

/**
 * Find candidates on a server holding `written`, each server record by the
 * key of the record it was written for: each such record found exactly,
 * and found under its derived id too when the server record sits there;
 * every other record nothing found.
 *
 * @remarks
 * One lookup per record, so it scales where `serverHolding`'s search does
 * not.
 */
const serverHoldingByKey =
  (written: HashMap.HashMap<RecordKey.Type, FhirResourceWithId>): CandidatesBy =>
  (records) => {
    const mintId = countingMinter()
    return records.map((record) => {
      const serverRecordFound = HashMap.get(written, RecordKeyed.keyOf(record))
      return RecordWithCandidates.make(mintId, {
        record,
        searchResult: Option.match(serverRecordFound, {
          onNone: () => ResourceMatch.NothingFound(),
          onSome: (serverRecord) => exactMatches(serverRecord),
        }),
        serverRecordUnderDerivedId: Option.filter(serverRecordFound, (serverRecord) =>
          Option.contains(
            IncomingRecord.literalReferenceIfDerived(record),
            literalReferenceOf(serverRecord)
          )
        ),
      })
    })
  }

/** What `resolution` writes for each of its records that has a write, by the record's key. */
const writtenByKeyOf = (
  resolution: PlanResolution.Type
): HashMap.HashMap<RecordKey.Type, FhirResourceWithId> =>
  HashMap.fromIterable(
    Arr.filterMap(resolution, (resolved) =>
      Option.map(
        PlanResolution.writtenOf(resolved),
        (written) => [RecordKeyed.keyOf(resolved), written] as const
      )
    )
  )

/** A prescribing import of `prescriptions` imported first: its plan as suggested with nothing on the server, every record saved as new. */
const firstImportOf = (prescriptions: number): ImportPlan.Type =>
  planOf(prescribingImportOf(prescriptions))

/**
 * Find candidates on the server after a prescribing import of
 * `prescriptions` was imported first: it holds what that import wrote
 * ({@link firstImportOf}, resolved), so every record of the import is
 * found exactly as written for it, under its derived id.
 */
const serverAfterFirstImportOf = (prescriptions: number): CandidatesBy =>
  serverHoldingByKey(writtenByKeyOf(resolutionOf(firstImportOf(prescriptions))))

/**
 * A prescribing import of `prescriptions` imported again: its plan, read
 * again ({@link prescribingImportAgainOf}), as suggested against the server
 * after the first import ({@link serverAfterFirstImportOf}). Tyra merges
 * into her server record taking her gender, and every other record merges
 * into its own taking nothing. A server record sits under each record's
 * derived id, so a record saved as new is written under a minted id.
 */
const reImportOf = (prescriptions: number): ImportPlan.Type =>
  planOf(prescribingImportAgainOf(prescriptions), serverAfterFirstImportOf(prescriptions))

/** Tyra's Patient `index`, keyed by `tyra-<index>`, stating a phone number her server record lacks. */
const mergingTyraOf = (index: number): FileSetRecord.Type =>
  keyedFileSetRecordOf(
    tyraWire(`tyra-${index}`, { [TAKEN_FIELD]: [{ system: 'phone', value: `555-01${index}` }] }),
    `tyra-${index}`
  )

/** A server Tyra under `id`, carrying the identifier of each of `indexes`' Patients ({@link mergingTyraOf}) and no phone number. */
const serverTyraOf = (id: string, indexes: readonly number[]): FhirResourceWithId =>
  stored({
    resourceType: 'Patient',
    id,
    identifier: indexes.map((index) => ({ system: SOURCE, value: `tyra-${index}` })),
    name: [{ family: 'Ashford', given: ['Tyra'] }],
    birthDate: '1990-01-02',
  })

/**
 * `mergers` Patients that each merge into one server record, taking her
 * phone number, which the server record lacks: the plan with each record's
 * choice made, every one found exactly as the same server record.
 *
 * @remarks
 * Suggested, only the first in merge order would take the phone number:
 * after it, the server record has one. The choice makes every record take
 * it, so each changes what the server record is when the next one's turn
 * comes.
 */
const mergingIntoOneOf = (mergers: number): ImportPlan.Type => {
  const indexes = Arr.makeBy(mergers, (index) => index)
  const serverTyra = serverTyraOf('tyra-shared', indexes)
  const fileSetRecords = indexes.map(mergingTyraOf)
  const plan = planOf(
    fileSetRecords,
    serverHoldingByKey(
      HashMap.fromIterable(
        fileSetRecords.map(
          (fileSetRecord) => [RecordKeyed.keyOf(fileSetRecord), serverTyra] as const
        )
      )
    )
  )
  return ImportPlan.choose(
    plan,
    fileSetRecords.map(RecordKeyed.keyOf),
    RecordChoice.MergeIntoExistingRecord({
      existing: serverTyra,
      fieldsTaken: HashSet.make(TAKEN_FIELD),
    })
  )
}

/**
 * `mergers` Patients that each merge into a server record of its own,
 * taking her phone number, which the server record lacks: the plan as
 * suggested.
 */
const mergingIntoEachOf = (mergers: number): ImportPlan.Type => {
  const fileSetRecords = Arr.makeBy(mergers, mergingTyraOf)
  return planOf(
    fileSetRecords,
    serverHoldingByKey(
      HashMap.fromIterable(
        fileSetRecords.map(
          (fileSetRecord, index) =>
            [RecordKeyed.keyOf(fileSetRecord), serverTyraOf(`tyra-${index}`, [index])] as const
        )
      )
    )
  )
}

export {
  firstImportOf,
  mergingIntoEachOf,
  mergingIntoOneOf,
  prescribingImportAgainOf,
  prescribingImportOf,
  reImportOf,
  serverAfterFirstImportOf,
}
