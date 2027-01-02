import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  FileSetNote,
  type DecodedRecord,
  ProvisionalId,
  SectionedList,
  DecodedResource,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { PositionedTextExtractor, UnreadablePdf } from '@wildflowerhealthio/positioned-text'
import {
  Array as Arr,
  DateTime,
  Effect,
  Either,
  FastCheck as fc,
  Layer,
  Option,
  ParseResult,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { decodeLifeLabsPdf, decodeLifeLabsPdfDocument } from './decode.ts'
import { patientKeyOf } from './fhir/to-fhir.ts'
import * as LabNumber from './models/lab-number.ts'
import { arbitrary as reportArbitrary } from './models/report-arbitrary.ts'
import type * as Report from './models/report.ts'
import { makeLifeLabsPdfSettings } from './settings.ts'
import { LifeLabsIdentifierSystem } from './source-system.ts'
import { reportSectionTitle } from './synthesis.ts'
import { layoutDocument } from './test-helpers.ts'

/**
 * `decodeLifeLabsPdfDocument` is the "positioned-text document ↦ per-report
 * sections of labeled FHIR resources" leg of the LifeLabs importer's
 * `decode`. The outer `decodeLifeLabsPdf(file, ...)` runs it on what the
 * `PositionedTextExtractor` read off the bytes; the property tests here drive
 * `decodeLifeLabsPdfDocument` directly against `layoutDocument`'s printed
 * inverse, and `decodeLifeLabsPdf` under a fake extractor.
 */

const SETTINGS = makeLifeLabsPdfSettings({
  timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
  healthCardProvince: 'ON',
})

/** A one-page report with no results: its header is all a page-level test reads. */
const headerOnly: Report.Type = {
  labNo: LabNumber.make('2024-JJ6330780'),
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name: 'OKAFOR, DANA MARIE',
    age: '45 years',
    sex: 'F',
    dateOfBirth: 'Aug 13 1981',
    healthCardNumber: '',
    phone: '',
  },
  orderedBy: '',
  copyTo: [],
  dateOfService: 'Aug 13 2026 13:02',
  reportedOn: 'Aug 14 2026 18:21',
  lab: { addressLines: [], telephone: '', tollFree: '', fax: '' },
  status: 'FINAL RESULTS',
  pageNumbers: [1],
  sections: [],
}

/**
 * Every system the synthesis keys a record in: LifeLabs' own, and the health
 * card system of {@link SETTINGS}' province, which keys a Patient printing only
 * an `HC #`.
 */
const KEY_SYSTEMS: readonly string[] = [
  ...Object.values(LifeLabsIdentifierSystem),
  Option.getOrThrow(
    Effect.runSync(
      patientKeyOf(
        { ...headerOnly.patient, healthCardNumber: '9123456789' },
        SETTINGS.healthCardProvince
      )
    )
  ).system,
]

/**
 * What the synthesis keys the Patient of `report` by: its health card number,
 * else the name and birth date it prints, `<name>, <date of birth>`, the name's
 * whitespace collapsed.
 */
const patientKeyValueOf = (report: Report.Type): string =>
  Effect.runSync(patientKeyOf(report.patient, SETTINGS.healthCardProvince)).pipe(
    Option.map(({ value }) => value),
    Option.getOrElse(
      () => `${report.patient.name.trim().replaceAll(/\s+/g, ' ')}, ${report.patient.dateOfBirth}`
    )
  )

type DocumentDecode = Omit<DecodedFileSet.Type, 'pickedFiles'>

/** Every record of a decode, detached. */
const recordsOf = (decoded: DocumentDecode): readonly DecodedRecord.Type[] =>
  SectionedList.rows(decoded.sectionedList)

/**
 * A document's decode placed as Place places a picked PDF's
 * (`DecodedFileSet.recordsWithProvisionalIdsOf`): each record detached, beside its
 * provisional id, its references as decoded.
 */
const recordsWithProvisionalIdsOf = (
  decoded: DocumentDecode
): readonly DecodedFileSet.RecordWithProvisionalId[] =>
  SectionedList.rows(
    Effect.runSync(
      DecodedFileSet.recordsWithProvisionalIdsOf(
        decoded.sectionedList,
        ProvisionalId.randomResourceId
      )
    )
  )

/** One or two reports, each printing its own Lab No. */
const reportsArbitrary = fc.uniqueArray(reportArbitrary, {
  minLength: 1,
  maxLength: 2,
  selector: (report) => report.labNo,
})

describe('decodeLifeLabsPdfDocument', () => {
  it('property: a document with LifeLabs reports decodes to one titled section per report', () => {
    fc.assert(
      fc.property(reportsArbitrary, (reports) => {
        const document = layoutDocument(reports)

        const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

        expect(decoded.notes).toEqual([])
        expect(decoded.sectionedList.sections.map((section) => section.title)).toEqual(
          reports.map(reportSectionTitle)
        )
        expect(recordsOf(decoded).length).toBeGreaterThan(0)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it("property: each file-set-scoped key is {resourceType}/{first identifier value}, a Patient's its health card number, else its name and birth date, followed by its name and birth date when its number is printed for another patient too", () => {
    fc.assert(
      fc.property(reportsArbitrary, (reports) => {
        const document = layoutDocument(reports)

        const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

        const [patients, others] = Arr.partition(
          recordsOf(decoded),
          ({ resource }) => resource.resourceType !== 'Patient'
        )
        expect(others.map(({ fileSetScopedKey }) => Option.some(fileSetScopedKey))).toEqual(
          others.map(({ resource }) =>
            Option.map(
              DecodedResource.firstIdentifierWireOf(resource),
              ({ value }) => `${resource.resourceType}/${value}`
            )
          )
        )
        const patientKeys = reports.map((report) => `Patient/${patientKeyValueOf(report)}`)
        for (const { fileSetScopedKey } of patients) {
          expect(
            patientKeys.some(
              (key) => fileSetScopedKey === key || fileSetScopedKey.startsWith(`${key} (`)
            )
          ).toBe(true)
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('property: each record is detached and keyed in a LifeLabs identifier system, but a Patient printing no health card number, which has no identifier', () => {
    fc.assert(
      fc.property(reportsArbitrary, (reports) => {
        const document = layoutDocument(reports)

        const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

        for (const { resource } of recordsOf(decoded)) {
          expect(resource.id).toBeNull()
          const keySystem = Option.map(
            DecodedResource.firstIdentifierWireOf(resource),
            ({ system }) => system
          )
          expect(
            Option.match(keySystem, {
              onNone: () => resource.resourceType === 'Patient',
              onSome: (system) => KEY_SYSTEMS.includes(system),
            })
          ).toBe(true)
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('property: each record with a source record id is placed under the id it derives, and a Patient under a minted one', () => {
    fc.assert(
      fc.property(reportsArbitrary, (reports) => {
        const document = layoutDocument(reports)

        const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))
        expect(
          recordsWithProvisionalIdsOf(decoded)
            .filter(({ resource }) => resource.resourceType === 'Patient')
            .map(({ provisionalId }) => provisionalId._tag)
        ).not.toContain('Derived')
        const keyedReferences = recordsOf(decoded).flatMap(({ resource, sourceRecordId }) =>
          Option.toArray(
            Option.map(sourceRecordId, (identifier) =>
              ProvisionalId.literalReference(
                resource.resourceType,
                ProvisionalId.derived(resource.resourceType, identifier)
              )
            )
          )
        )

        const placedReferences = recordsWithProvisionalIdsOf(decoded).map(
          ({ resource, provisionalId }) =>
            ProvisionalId.literalReference(resource.resourceType, provisionalId)
        )
        for (const reference of keyedReferences) {
          expect(reference).toMatch(/^[A-Za-z]+\/wf-[0-9a-f]{32}$/)
          expect(placedReferences).toContain(reference)
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('property: it holds each Patient and each provider it names, each provider an implied record once', () => {
    fc.assert(
      fc.property(reportsArbitrary, (reports) => {
        const document = layoutDocument(reports)
        const providerNames = reports
          .flatMap((report) => [report.orderedBy, ...report.copyTo])
          .map((name) => name.trim())
          .filter((name) => name !== '')
        const expected = [
          ...new Set(reports.map((report) => `Patient|${patientKeyValueOf(report)}`)),
          ...new Set(
            providerNames.map(
              (name) =>
                `Practitioner|${LifeLabsIdentifierSystem.PractitionerName}|${name.replaceAll(/\s+/g, ' ')}`
            )
          ),
        ]

        const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))
        const placed = recordsWithProvisionalIdsOf(decoded)

        const practitioners = placed.flatMap(({ resource }) =>
          resource.resourceType === 'Practitioner' ? [resource] : []
        )
        for (const { resource } of placed) {
          if (resource.resourceType !== 'DiagnosticReport') continue
          for (const interpreter of resource.resultsInterpreter) {
            const named = Option.getOrThrow(LogicalReference.tryFromReference(interpreter))
            const practitioner = practitioners.find((candidate) =>
              Option.exists(
                DecodedResource.firstIdentifierOf({ ...candidate, id: null }),
                (firstIdentifier) =>
                  LogicalReference.equivalence(
                    LogicalReference.make('Practitioner', firstIdentifier),
                    named
                  )
              )
            )
            // Named by the display of the first report naming it.
            expect(practitioner?.name).toHaveLength(1)
          }
        }
        expect(
          [
            ...new Set(
              placed.flatMap(({ resource, fileSetScopedKey }) =>
                resource.resourceType === 'Patient'
                  ? [
                      `Patient|${resource.identifier[0]?.value ?? fileSetScopedKey.replace(/^Patient\//, '')}`,
                    ]
                  : []
              )
            ),
            ...new Set(
              practitioners.map(
                ({ identifier }) =>
                  `Practitioner|${identifier[0]?.system?.href}|${identifier[0]?.value}`
              )
            ),
          ].toSorted()
        ).toEqual(expected.toSorted())
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it.each([
    ['one health card number', '1234567890 AB'],
    ['no health card number', ''],
  ])('decodes the reports of one person, %s printed, to one Patient', (_, healthCardNumber) => {
    const reports = ['2024-JJ0000001', '2024-JJ0000002', '2024-JJ0000003'].map((labNo) => ({
      ...headerOnly,
      labNo: LabNumber.make(labNo),
      patient: { ...headerOnly.patient, healthCardNumber },
    }))

    const decoded = Effect.runSync(decodeLifeLabsPdfDocument(layoutDocument(reports), SETTINGS))

    expect(
      recordsOf(decoded).filter(({ resource }) => resource.resourceType === 'Patient')
    ).toHaveLength(1)
  })

  it("decodes two reports of one health card number and two names to two Patients, each report's results placed on its own", () => {
    const carded = { ...headerOnly.patient, healthCardNumber: '1234567890 AB' }
    const reports = [
      { ...headerOnly, patient: carded },
      {
        ...headerOnly,
        labNo: LabNumber.make('2024-JJ0000001'),
        patient: { ...carded, name: 'OKAFOR, SAM', dateOfBirth: 'Jan 2 2010' },
      },
    ]

    const placed = recordsWithProvisionalIdsOf(
      Effect.runSync(decodeLifeLabsPdfDocument(layoutDocument(reports), SETTINGS))
    )

    const patientLiterals = placed
      .filter(({ resource }) => resource.resourceType === 'Patient')
      .map(({ provisionalId }) => ProvisionalId.literalReference('Patient', provisionalId))
    expect(new Set(patientLiterals).size).toBe(2)
    expect(
      placed.flatMap(({ resource }) =>
        resource.resourceType === 'DiagnosticReport' ? [resource.subject?.reference] : []
      )
    ).toEqual(patientLiterals)
  })

  it('skips a page that prints no Lab No, with a note naming it', () => {
    const secondLabNo = LabNumber.make('2024-JJ0000001')
    const [first, second] = layoutDocument([
      headerOnly,
      { ...headerOnly, labNo: secondLabNo },
    ]).pages
    if (first === undefined || second === undefined) throw new Error('two one-page reports')
    const unnumbered = {
      ...second,
      runs: second.runs.filter((printed) => printed.text !== secondLabNo),
    }
    const document = { ...layoutDocument([]), pages: [first, unnumbered] }

    const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

    expect(decoded.notes).toEqual([
      FileSetNote.attentionNeeded('Page 2 prints no Lab No, so it was skipped.'),
    ])
    expect(decoded.sectionedList.sections.map(({ title }) => title)).toEqual([
      'Lab No 2024-JJ6330780 — Aug 13 2026 13:02',
    ])
  })

  it('is as of each report’s readable “Reported on”, in the settings’ zone', () => {
    const document = layoutDocument(
      ['Aug 14 2026 18:21', 'Xxx 00 0000', 'Aug 20 2026 09:00'].map((reportedOn, index) => ({
        ...headerOnly,
        labNo: LabNumber.make(`2024-JJ000000${index}`),
        reportedOn,
      }))
    )

    const { asOfTimes } = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

    expect(asOfTimes.map(DateTime.formatIso)).toEqual([
      '2026-08-15T01:21:00.000Z',
      '2026-08-20T16:00:00.000Z',
    ])
  })

  it('fails with a ParseError for a document with no LifeLabs report markers', () => {
    // A well-formed positioned-text document with no page runs — no `Lab No`,
    // no grid heading — is rejected as an unrecognized LifeLabs document.
    const document = {
      format: 'wildflower-positioned-text' as const,
      version: 1 as const,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          runs: [{ text: 'hello', x: 100, y: 100, width: 20, fontSize: 10 }],
        },
      ],
    }

    const outcome = Effect.runSync(Effect.either(decodeLifeLabsPdfDocument(document, SETTINGS)))

    expect(Either.isLeft(outcome)).toBe(true)
    if (Either.isLeft(outcome)) expect(ParseResult.isParseError(outcome.left)).toBe(true)
  })
})

describe('reportSectionTitle', () => {
  it('property: is the Lab No, joined to the date of service when the report prints one', () => {
    fc.assert(
      fc.property(reportArbitrary, (report) => {
        expect(reportSectionTitle(report)).toBe(
          report.dateOfService === ''
            ? `Lab No ${report.labNo}`
            : `Lab No ${report.labNo} — ${report.dateOfService}`
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('decodeLifeLabsPdf', () => {
  const file = {
    fileName: 'Reports.pdf',
    bytes: new TextEncoder().encode('%PDF-1.7 stand-in'),
    lastModified: Option.none(),
  }

  it('property: decodes the document the extractor reads off the bytes', () => {
    fc.assert(
      fc.property(fc.array(reportArbitrary, { minLength: 1, maxLength: 2 }), (reports) => {
        const document = layoutDocument(reports)
        const extractor = Layer.succeed(PositionedTextExtractor, {
          extract: (bytes) =>
            bytes === file.bytes
              ? Effect.succeed(document)
              : Effect.fail(new UnreadablePdf({ cause: 'other bytes' })),
        })

        const decoded = Effect.runSync(
          decodeLifeLabsPdf(file, SETTINGS).pipe(Effect.provide(extractor))
        )

        expect(decoded).toEqual(Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS)))
      }),
      { numRuns: numRunsFor({ base: 10 }) }
    )
  })

  it('fails with a ParseError carrying the message of a PDF the extractor cannot open', () => {
    const extractor = Layer.succeed(PositionedTextExtractor, {
      extract: () => Effect.fail(new UnreadablePdf({ cause: new Error('Invalid PDF structure.') })),
    })

    const result = Effect.runSync(
      Effect.either(decodeLifeLabsPdf(file, SETTINGS).pipe(Effect.provide(extractor)))
    )

    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      expect(ParseResult.isParseError(result.left)).toBe(true)
      expect(result.left.message).toContain('Invalid PDF structure.')
    }
  })
})
