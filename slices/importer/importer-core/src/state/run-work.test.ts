// oxlint-disable import/max-dependencies -- runs every kind of work over a fake registry, so it names an entity from most step folders
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  DateTime,
  Effect,
  Either,
  Exit,
  Option,
  TestClock,
  TestContext,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import * as IncomingRecord from '../pipeline/4-group/incoming-record.ts'
import { type Matcher, noServer } from '../pipeline/5-match/matcher.ts'
import { storedTyra } from '../pipeline/plan/import-plan.test-helpers.ts'
import { exitAgainst, runAgainst } from '../pipeline/plan/plan-import.test-helpers.ts'
import { copiesOf } from '../read/read-batch-copies.ts'
import { defaultFormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import { SETTINGS_WITH_VANCOUVER } from './import-state.test-helpers.ts'
import { runWork } from './run-work.ts'
import * as Work from './work.ts'

/**
 * Covers running the work an import's state asks for over a fake registry
 * (a LifeLabs report that reads a Patient keyed by its time zone), and the
 * event each piece reports: a read landed or failed, a write answered, a
 * failure logged.
 */

const SOURCE = 'https://source.example/id'

const sourceFileFormat: PickedFile.FormatValue = {
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: 'report' },
  contentType: 'application/pdf',
  descriptionPrefix: 'report: ',
}

/** A Patient keyed by `value`. */
const patientKeyedBy = (value: string): DetachedResource.Type =>
  Either.getOrThrow(
    DetachedResource.decodeUnknownEither(FhirResourceSchema)({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value }],
    })
  )

/** Claims nothing: the formats the test does not pick. */
const claimsNothing = {
  detect: () => false,
  decode: () => Effect.die('never claimed'),
  sourceFileFormat,
}

/** The fake registry: a LifeLabs report reads one Patient, keyed by the report's time zone. */
const registry: ReadRegistry<never> = {
  har: { format: 'har', ...claimsNothing },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    detect: (_bytes, name) => name.endsWith('.pdf'),
    decode: DecodeFunction.make({
      format: 'lifelabs-pdf',
      decodeFileSet: (pickedFiles, { timeZone }) =>
        Effect.succeed({
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('records', [
              {
                localKey: 'patient',
                resource: patientKeyedBy(DateTime.zoneToString(timeZone)),
                sourceUrl: Option.none(),
              },
            ]),
          ]),
          notes: [],
        }),
    }),
    sourceFileFormat,
  },
  dicom: { format: 'dicom', ...claimsNothing },
}

const PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'report.pdf', bytes: new TextEncoder().encode('report') },
]

/** A server no search reaches: every match fails. */
const unreachable: Matcher<string, never> = () => Effect.fail('unreachable')

/** The identifier values of the Patients a reported read planned. */
const patientsPlannedBy = (event: ImportEvent.Type): readonly string[] =>
  event._tag === 'ReadLanded' || event._tag === 'ReadAgainLanded'
    ? event.plan.entries.flatMap(({ record }) => {
        const resource = IncomingRecord.resourceOf(record)
        return resource.resourceType === 'Patient'
          ? (resource.identifier ?? []).map(({ value }) => value ?? '')
          : []
      })
    : [event._tag]

/** The generation a report carries; `null` for an event that reports no work. */
const generationOf = (event: ImportEvent.Type): number | null =>
  'generation' in event ? event.generation : null

describe('runWork', () => {
  it('should read and plan the picks under their settings, at the clock’s instant, under the work’s generation', async () => {
    // Arrange
    const work = Work.ReadPicks({ generation: 3, picks: PICKS, settings: defaultFormatSettings })

    // Act
    const { result: report } = await runAgainst(
      runWork({ registry, matcher: noServer }, work).pipe(Effect.provide(TestContext.TestContext)),
      []
    )

    // Assert
    expect({
      tag: report._tag,
      generation: generationOf(report),
      readAt: report._tag === 'ReadLanded' ? report.readAt : null,
      patients: patientsPlannedBy(report),
    }).toEqual({
      tag: 'ReadLanded',
      generation: 3,
      readAt: DateTime.unsafeMake(0),
      patients: ['America/Toronto'],
    })
  })

  it('should read the picks at the clock’s instant when the read starts, not when it ends', async () => {
    // Arrange — the match takes an hour
    const anHourLong: Matcher<never, never> = (records, externalReferences) =>
      Effect.zipRight(TestClock.adjust('1 hour'), noServer(records, externalReferences))
    const work = Work.ReadPicks({ generation: 1, picks: PICKS, settings: defaultFormatSettings })

    // Act
    const { result: report } = await runAgainst(
      runWork({ registry, matcher: anHourLong }, work).pipe(
        Effect.provide(TestContext.TestContext)
      ),
      []
    )

    // Assert
    expect(report._tag === 'ReadLanded' ? report.readAt : report._tag).toEqual(
      DateTime.unsafeMake(0)
    )
  })

  it('should read the formats asked again under the new settings and plan the batch again', async () => {
    // Arrange
    const { result: read } = await runAgainst(
      runWork(
        { registry, matcher: noServer },
        Work.ReadPicks({ generation: 1, picks: PICKS, settings: defaultFormatSettings })
      ),
      []
    )
    if (read._tag !== 'ReadLanded') throw new Error(`The read was reported as ${read._tag}`)
    const work = Work.ReadFormatsAgain({
      generation: 2,
      batchCopies: read.batchCopies,
      formats: ['lifelabs-pdf'],
      settings: SETTINGS_WITH_VANCOUVER,
    })

    // Act
    const { result: report } = await runAgainst(runWork({ registry, matcher: noServer }, work), [])

    // Assert
    expect({
      tag: report._tag,
      generation: generationOf(report),
      patients: patientsPlannedBy(report),
      copies: report._tag === 'ReadAgainLanded' ? copiesOf(report.batchCopies).length : 0,
    }).toEqual({
      tag: 'ReadAgainLanded',
      generation: 2,
      patients: ['America/Vancouver'],
      copies: copiesOf(read.batchCopies).length,
    })
  })

  it('should report and log a read whose match fails, and a read again whose match dies', async () => {
    // Arrange
    const dies: Matcher<never, never> = () => Effect.dieMessage('the server vanished')
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const { result: reports } = await runAgainst(
      Effect.all([
        runWork(
          { registry, matcher: unreachable },
          Work.ReadPicks({ generation: 4, picks: PICKS, settings: defaultFormatSettings })
        ),
        runWork(
          { registry, matcher: dies },
          Work.ReadFormatsAgain({
            generation: 5,
            batchCopies: { formats: [], unrecognizedFiles: [] },
            formats: [],
            settings: defaultFormatSettings,
          })
        ),
      ]).pipe(Effect.provide(layer)),
      []
    )

    // Assert
    expect({
      reports,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      reports: [
        ImportEvent.ReadFailed({ generation: 4 }),
        ImportEvent.ReadAgainFailed({ generation: 5 }),
      ],
      logs: [
        'ERROR The picked files could not be planned',
        'ERROR The files could not be read again under the new settings',
      ],
    })
  })

  it('should report and log a read whose match is interrupted', async () => {
    // Arrange
    const interrupted: Matcher<never, never> = () => Effect.interrupt
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const { result: report } = await runAgainst(
      runWork(
        { registry, matcher: interrupted },
        Work.ReadPicks({ generation: 7, picks: PICKS, settings: defaultFormatSettings })
      ).pipe(Effect.provide(layer)),
      []
    )

    // Assert
    expect({
      report,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      report: ImportEvent.ReadFailed({ generation: 7 }),
      logs: ['ERROR The picked files could not be planned'],
    })
  })

  it('should send a write and report the server’s answer, a refusal included, under the work’s generation', async () => {
    // Arrange
    const work = Work.SendWrite({ generation: 6, resources: [storedTyra] })

    // Act
    const { exit, requests } = await exitAgainst(
      runWork({ registry, matcher: noServer }, work),
      [],
      { refuses: Option.some('read'), beforeAnswering: () => Effect.void }
    )

    // Assert
    expect({
      report: Exit.map(exit, (report) =>
        report._tag === 'WriteAnswered'
          ? { generation: generationOf(report), ok: report.outcomes.map(({ ok }) => ok) }
          : report._tag
      ),
      requests,
    }).toEqual({
      report: Exit.succeed({ generation: 6, ok: [false] }),
      requests: ['read Patient/p-1'],
    })
  })
})
