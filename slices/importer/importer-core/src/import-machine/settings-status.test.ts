import { type FileSetId, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FileSet, RequestedSettings } from '../domain/index.ts'
import { PlanningFailure, PlanningMachine } from '../planning/index.ts'
import {
  LIFELABS_DEFAULT,
  LIFELABS_IN_VANCOUVER,
  lifeLabsSettingsInZone,
  READ_AT,
} from '../testing/planned-batch.test-helpers.ts'
import { SettingsStatus, settingsStatusOf } from './settings-status.ts'

/**
 * Covers whether a plan was read under each file set's requested settings
 * (`settingsStatusOf`), over a batch of two LifeLabs reports.
 */

/** The LifeLabs report picked `position`th as `fileName`, read under the default settings, bringing no record. */
const reportReadUnderDefaults = async (
  position: number,
  fileName: string
): Promise<FileSet.Of<'lifelabs-pdf'>> =>
  FileSet.read({
    format: 'lifelabs-pdf',
    pickedFiles: [
      await Effect.runPromise(
        PickedFile.precomputeContentHash({
          id: `${position}:${fileName}`,
          fileName,
          bytes: new TextEncoder().encode(fileName),
          lastModified: Option.none(),
        })
      ),
    ],
    settings: LIFELABS_DEFAULT,
    records: [],
    notes: [],
    answeredDecodeDiagnosticQuestions: [],
  })

const FIRST_REPORT_READ = await reportReadUnderDefaults(0, 'a.pdf')
const SECOND_REPORT_READ = await reportReadUnderDefaults(1, 'b.pdf')
const FIRST_REPORT = FIRST_REPORT_READ.id
const SECOND_REPORT = SECOND_REPORT_READ.id

/** Both reports read under the default settings, bringing no record. */
const FILE_SETS: readonly FileSet.Type[] = [FIRST_REPORT_READ, SECOND_REPORT_READ]

/** The requested settings: the reports of `fileSetIds` set to `formatSettings`. */
const settingsSetOn = (
  fileSetIds: readonly [FileSetId.Type<'lifelabs-pdf'>, ...FileSetId.Type<'lifelabs-pdf'>[]],
  formatSettings = LIFELABS_IN_VANCOUVER
): RequestedSettings.Type =>
  RequestedSettings.withSettingsChanged(RequestedSettings.empty, {
    format: 'lifelabs-pdf',
    fileSetIds,
    formatSettings,
  })

/** A read again of both reports under `settings` that outlasted its time limit. */
const readAgainFailedUnder = (
  settings: RequestedSettings.Type
): Option.Option<PlanningMachine.SideEffectFailure> =>
  Option.some({
    sideEffect: PlanningMachine.SideEffect.ReadFilesAgain({
      batch: {
        fileSets: FILE_SETS,
        unreadableFiles: [],
        unrecognizedFiles: [],
        duplicateFiles: [],
        readAt: READ_AT,
      },
      settings,
    }),
    failure: PlanningFailure.ReadingTimedOut(),
  })

describe('settingsStatusOf', () => {
  it('should name, in plan order, the file sets whose requested settings are not those they were read under, and no other', () => {
    // Arrange
    const statusUnder = (requestedSettings: RequestedSettings.Type): SettingsStatus =>
      settingsStatusOf({
        requestedSettings,
        fileSets: FILE_SETS,
        isReadingAgain: false,
        lastReadAgainFailure: Option.none(),
      })

    // Act
    const statuses = [
      statusUnder(RequestedSettings.empty),
      statusUnder(settingsSetOn([SECOND_REPORT])),
      statusUnder(settingsSetOn([SECOND_REPORT, FIRST_REPORT])),
      statusUnder(settingsSetOn([FIRST_REPORT], LIFELABS_DEFAULT)),
    ]

    // Assert
    expect(statuses).toEqual([
      SettingsStatus.Applied(),
      SettingsStatus.NotApplied({ fileSetIds: [SECOND_REPORT], readAgainFailure: Option.none() }),
      SettingsStatus.NotApplied({
        fileSetIds: [FIRST_REPORT, SECOND_REPORT],
        readAgainFailure: Option.none(),
      }),
      SettingsStatus.Applied(),
    ])
  })

  it('should say why the last read again failed only while each file set’s requested settings are those it ran under', () => {
    // Arrange — the read again ran with the first report set to Vancouver
    const ranUnder = settingsSetOn([FIRST_REPORT])
    const lastReadAgainFailure = readAgainFailedUnder(ranUnder)
    const statusUnder = (requestedSettings: RequestedSettings.Type): SettingsStatus =>
      settingsStatusOf({
        requestedSettings,
        fileSets: FILE_SETS,
        isReadingAgain: false,
        lastReadAgainFailure,
      })
    const thenSecondSet = RequestedSettings.withSettingsChanged(ranUnder, {
      format: 'lifelabs-pdf',
      fileSetIds: [SECOND_REPORT],
      formatSettings: LIFELABS_IN_VANCOUVER,
    })
    const thenFirstSetAgain = RequestedSettings.withSettingsChanged(ranUnder, {
      format: 'lifelabs-pdf',
      fileSetIds: [FIRST_REPORT],
      formatSettings: lifeLabsSettingsInZone(DateTime.zoneUnsafeMakeNamed('America/Edmonton')),
    })

    // Act
    const statuses = [ranUnder, thenSecondSet, thenFirstSetAgain].map(statusUnder)

    // Assert
    expect(statuses).toEqual([
      SettingsStatus.NotApplied({
        fileSetIds: [FIRST_REPORT],
        readAgainFailure: Option.some(PlanningFailure.ReadingTimedOut()),
      }),
      SettingsStatus.NotApplied({
        fileSetIds: [FIRST_REPORT, SECOND_REPORT],
        readAgainFailure: Option.none(),
      }),
      SettingsStatus.NotApplied({ fileSetIds: [FIRST_REPORT], readAgainFailure: Option.none() }),
    ])
  })

  it('should say the files are read again while they are, whatever the requested settings', () => {
    // Arrange / Act
    const status = settingsStatusOf({
      requestedSettings: settingsSetOn([FIRST_REPORT]),
      fileSets: FILE_SETS,
      isReadingAgain: true,
      lastReadAgainFailure: readAgainFailedUnder(RequestedSettings.empty),
    })

    // Assert
    expect(status).toEqual(SettingsStatus.ReadingAgain())
  })
})
