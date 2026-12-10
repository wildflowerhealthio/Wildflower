import { DateTime, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FileSet, FileSetOrigin, RequestedSettings } from '../domain/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import {
  LIFELABS_DEFAULT,
  LIFELABS_IN_VANCOUVER,
  lifeLabsSettingsInZone,
  READ_AT,
} from '../testing/planned-batch.test-helpers.ts'
import { ReadAgainFailure, SettingsStatus, settingsStatusOf } from './settings-status.ts'

/**
 * Covers whether a plan was read under each file set's requested settings
 * (`settingsStatusOf`), over a batch of two LifeLabs reports.
 */

/** The origin of the LifeLabs report picked `position`th as `fileName`. */
const reportOrigin = (position: number, fileName: string): FileSetOrigin.Of<'lifelabs-pdf'> =>
  FileSetOrigin.fromPickedFiles('lifelabs-pdf', [
    { id: `${position}:${fileName}`, fileName, bytes: new TextEncoder().encode(fileName) },
  ])

const FIRST_REPORT = reportOrigin(0, 'a.pdf')
const SECOND_REPORT = reportOrigin(1, 'b.pdf')

/** Both reports read under the default settings, bringing no record. */
const FILE_SETS: readonly FileSet.Type[] = [FIRST_REPORT, SECOND_REPORT].map((origin) =>
  FileSet.read({ origin, settings: LIFELABS_DEFAULT, records: [], notes: [] })
)

/** The requested settings: the reports of `origins` set to `formatSettings`. */
const settingsSetOn = (
  origins: readonly [FileSetOrigin.Of<'lifelabs-pdf'>, ...FileSetOrigin.Of<'lifelabs-pdf'>[]],
  formatSettings = LIFELABS_IN_VANCOUVER
): RequestedSettings.Type =>
  RequestedSettings.withSettingsChanged(RequestedSettings.empty, {
    format: 'lifelabs-pdf',
    origins,
    formatSettings,
  })

/** A read again of both reports under `settings` that failed. */
const readAgainFailedUnder = (
  settings: RequestedSettings.Type
): Option.Option<PlanningMachine.SideEffect> =>
  Option.some(
    PlanningMachine.SideEffect.ReadFilesAgain({
      batch: { fileSets: FILE_SETS, unreadableFiles: [], unrecognizedFiles: [], readAt: READ_AT },
      settings,
    })
  )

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
      SettingsStatus.NotApplied({ origins: [SECOND_REPORT], readAgainFailure: Option.none() }),
      SettingsStatus.NotApplied({
        origins: [FIRST_REPORT, SECOND_REPORT],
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
      origins: [SECOND_REPORT],
      formatSettings: LIFELABS_IN_VANCOUVER,
    })
    const thenFirstSetAgain = RequestedSettings.withSettingsChanged(ranUnder, {
      format: 'lifelabs-pdf',
      origins: [FIRST_REPORT],
      formatSettings: lifeLabsSettingsInZone(DateTime.zoneUnsafeMakeNamed('America/Edmonton')),
    })

    // Act
    const statuses = [ranUnder, thenSecondSet, thenFirstSetAgain].map(statusUnder)

    // Assert
    expect(statuses).toEqual([
      SettingsStatus.NotApplied({
        origins: [FIRST_REPORT],
        readAgainFailure: Option.some(ReadAgainFailure.ReadingFilesFailed()),
      }),
      SettingsStatus.NotApplied({
        origins: [FIRST_REPORT, SECOND_REPORT],
        readAgainFailure: Option.none(),
      }),
      SettingsStatus.NotApplied({ origins: [FIRST_REPORT], readAgainFailure: Option.none() }),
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
