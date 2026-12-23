import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  FileSet,
  fileSetRecordsOf,
  ImportPlan,
  RecordChoice,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { importWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readFileSetAgain,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import { ImportWrite, resolvePlan } from '@wildflowerhealthio/importer-core/review'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import type { ShoppersAccount } from '@wildflowerhealthio/synthetic-data-shoppers-drugmart'
import { Effect, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { textPick } from './fixture-picks.ts'
import {
  AS_OF,
  lifeLabsPick,
  printedDocumentOf,
  SHOPPERS_ACCOUNT,
  SHOPPERS_FAMILY_ACCOUNT,
  shoppersPick,
} from './generated-picks.ts'

/**
 * Covers one Shoppers session split across HARs: every fill is written on
 * the person it was for, whichever file holds which response, in whatever
 * order the files are picked, and after a read again. The history response
 * names only the account.
 */

const OtherFields = Schema.Record({ key: Schema.String, value: Schema.Unknown })

/** A HAR as a split reads it: the request URL of each entry, and everything else as it is written. */
const HarJson = Schema.parseJson(
  Schema.Struct(
    {
      log: Schema.Struct(
        {
          entries: Schema.Array(
            Schema.Struct(
              { request: Schema.Struct({ url: Schema.String }, OtherFields) },
              OtherFields
            )
          ),
        },
        OtherFields
      ),
    },
    OtherFields
  )
)

/** `pick`, a HAR, with only the entries whose request URL `keeps`, picked as `fileName`. */
const harWithOnly = (
  pick: PickedFile.NamedBytes,
  fileName: string,
  keeps: (url: string) => boolean
): PickedFile.NamedBytes => {
  const har = Schema.decodeUnknownSync(HarJson)(new TextDecoder().decode(pick.bytes))
  return textPick(
    fileName,
    Schema.encodeSync(HarJson)({
      ...har,
      log: { ...har.log, entries: har.log.entries.filter(({ request }) => keeps(request.url)) },
    })
  )
}

const isCustomer = (url: string): boolean => url.includes('/customers/pcid/')
const isHistory = (url: string): boolean => url.includes('/prescription-history?')

/** An extractor that reads a picked "PDF" as the positioned text it carries. */
const extractorReadingPrintedText = Layer.succeed(PositionedTextExtractor, {
  extract: (bytes) => Effect.sync(() => printedDocumentOf(bytes)),
})

/** `effect` run with the printed-text extractor. */
const run = <A>(effect: Effect.Effect<A, unknown, PositionedTextExtractor>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(extractorReadingPrintedText)))

/** The resources an import of `picks` writes with every suggestion taken, onto a server that holds nothing. */
const resourcesWrittenFor = (
  picks: readonly PickedFile.NamedBytes[]
): Promise<readonly FhirResourceWithId[]> =>
  run(
    Effect.map(
      importWithSuggestions(
        formatRegistry,
        picks,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      ),
      ({ resources }) => resources
    )
  )

/** Each fill among `resources`, as the DIN it dispensed and the portal's id of the person it is on, sorted. */
const fillsIn = (resources: readonly FhirResourceWithId[]): readonly string[] =>
  resources
    .flatMap((resource) =>
      resource.resourceType === 'MedicationDispense'
        ? [
            `${resource.medicationCodeableConcept?.coding[0]?.code} for ${resource.subject?.identifier?.value}`,
          ]
        : []
    )
    .toSorted()

/** Each fill of `account`'s stories, as {@link fillsIn} gives it. */
const fillsOf = ({ patients }: ShoppersAccount): readonly string[] =>
  patients
    .flatMap(({ patientId, story }) =>
      story.prescriptions.flatMap(({ product, fillDays }) =>
        fillDays.map(() => `${product.din} for ${patientId}`)
      )
    )
    .toSorted()

/** Whether every fill among `resources` references a Patient among them by its literal. */
const everyFillIsLinked = (resources: readonly FhirResourceWithId[]): boolean => {
  const patients = new Set(
    resources
      .filter(({ resourceType }) => resourceType === 'Patient')
      .map(({ id }) => `Patient/${id}`)
  )
  return resources.every(
    (resource) =>
      resource.resourceType !== 'MedicationDispense' ||
      patients.has(resource.subject?.reference ?? '')
  )
}

describe.each([
  { people: 'one person', account: SHOPPERS_ACCOUNT, fillCount: 11 },
  { people: 'two people', account: SHOPPERS_FAMILY_ACCOUNT, fillCount: 22 },
])('the Shoppers session of an account of $people', ({ account, fillCount }) => {
  const whole = Effect.runSync(shoppersPick(account))
  const customer = harWithOnly(whole, 'customer.har', isCustomer)
  const statuses = harWithOnly(whole, 'statuses.har', (url) => !isCustomer(url) && !isHistory(url))
  const customerAndStatuses = harWithOnly(whole, 'status.har', (url) => !isHistory(url))
  const history = harWithOnly(whole, 'history.har', isHistory)
  const withoutCustomer = harWithOnly(whole, 'no-customer.har', (url) => !isCustomer(url))

  it.each([
    { name: 'in one HAR', picks: [whole] },
    { name: 'its history in a HAR picked last', picks: [customerAndStatuses, history] },
    { name: 'its history in a HAR picked first', picks: [history, customerAndStatuses] },
    { name: 'each feed in its own HAR', picks: [customer, statuses, history] },
    { name: 'each feed in its own HAR, picked in reverse', picks: [history, statuses, customer] },
  ])('should write each fill on its own person: $name', async ({ picks }) => {
    const resources = await resourcesWrittenFor(picks)

    expect({
      fills: fillsIn(resources),
      fillCount: fillsIn(resources).length,
      linked: everyFillIsLinked(resources),
    }).toEqual({ fills: fillsOf(account), fillCount, linked: true })
  })

  it.each([
    { name: 'in one HAR', picks: [withoutCustomer] },
    { name: 'its history in a HAR picked last', picks: [statuses, history] },
    { name: 'its history in a HAR picked first', picks: [history, statuses] },
  ])(
    'should write each fill naming its own person when no file holds the people: $name',
    async ({ picks }) => {
      expect(fillsIn(await resourcesWrittenFor(picks))).toEqual(fillsOf(account))
    }
  )

  it.each([
    { name: 'alone', picks: [history] },
    { name: 'picked before the people', picks: [history, customer] },
    { name: 'picked after the people', picks: [customer, history] },
  ])(
    'should write no fill on anyone from a history no prescription comes with: $name',
    async ({ picks }) => {
      const fills = (await resourcesWrittenFor(picks)).filter(
        ({ resourceType }) => resourceType === 'MedicationDispense'
      )

      expect(
        fills.map((fill) => (fill.resourceType === 'MedicationDispense' ? fill.subject : fill))
      ).toEqual(Array.from({ length: fillCount }, () => null))
    }
  )

  it('should write each fill on its own person after file sets are read again', async () => {
    // Arrange — the split session beside a LifeLabs report
    const read = await run(
      Effect.flatMap(lifeLabsPick(), (report) =>
        readPickedFiles(formatRegistry, [customerAndStatuses, report, history])
      )
    )
    const settings = makeLifeLabsPdfSettings({
      ...formatRegistry['lifelabs-pdf'].defaultSettings,
      healthCardProvince: 'Other',
    })

    // Act — the report read again under another province, and the statuses under their own settings
    const fileSets = await run(
      Effect.forEach(
        read.fileSets,
        (fileSet): Effect.Effect<FileSet.Type, never, PositionedTextExtractor> => {
          if (fileSet.format === 'lifelabs-pdf') {
            return readFileSetAgain(formatRegistry, fileSet, settings)
          }
          return fileSet.format === 'har' &&
            fileSet.pickedFiles.some(({ fileName }) => fileName === customerAndStatuses.fileName)
            ? readFileSetAgain(formatRegistry, fileSet, fileSet.settings)
            : Effect.succeed(fileSet)
        }
      )
    )
    const plan = await run(
      planImport(
        fileSetRecordsOf({ fileSets }),
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )
    // The report's Patient may be the portal's, who states no birth date: she is saved as new
    const answered = ImportPlan.choose(
      plan,
      plan.entries.filter((entry) => ImportPlan.isUndecided(plan, entry)).map(RecordKeyed.keyOf),
      RecordChoice.SaveAsNewRecord()
    )
    const resources = ImportWrite.match(ImportWrite.of(resolvePlan(AS_OF, answered)), {
      Ready: ({ resources: ready }) => ready,
      Blocked: () => [],
    })

    // Assert
    expect({
      read: fileSets.map(FileSet.isRead),
      fills: fillsIn(resources),
      linked: everyFillIsLinked(resources),
    }).toEqual({ read: [true, true, true], fills: fillsOf(account), linked: true })
  })
})
