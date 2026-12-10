import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import { FileSet, FileSetOrigin, RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import { DateTime, ParseResult, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import { readUnderDefaultSettings } from '../../plan.test-helpers.ts'
import { applySettingsToAllLabel, DICOM_PLURAL_TITLE } from '../../wording/plan-text.ts'
import { FileSettings } from './file-settings.tsx'

afterEach(cleanup)

/** The origin of the DICOM study of the one file `fileName`. */
const studyOrigin = (fileName: string): FileSetOrigin.Of<'dicom'> =>
  FileSetOrigin.fromPickedFiles('dicom', [
    { id: `0:${fileName}`, fileName, bytes: new Uint8Array() },
  ])

const FIRST_STUDY = readUnderDefaultSettings(studyOrigin('I1.dcm'), [])
const SECOND_STUDY = readUnderDefaultSettings(studyOrigin('I2.dcm'), [])

/** A third study, which could not be read under the default settings. */
const UNREADABLE_STUDY = FileSet.unreadable({
  origin: studyOrigin('I3.dcm'),
  settings: FIRST_STUDY.settings,
  error: new ParseResult.ParseError({
    issue: new ParseResult.Type(Schema.Unknown.ast, 'I3.dcm', 'rejected'),
  }),
})

/** A capture beside the studies, of another format. */
const CAPTURE = readUnderDefaultSettings(
  FileSetOrigin.fromPickedFiles('har', [
    { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() },
  ]),
  []
)

const CHATHAM = makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Pacific/Chatham') })

/** The first study set to Chatham, the others as read. */
const FIRST_STUDY_IN_CHATHAM = RequestedSettings.withSettingsChanged(RequestedSettings.empty, {
  format: 'dicom',
  origins: [FIRST_STUDY.origin],
  formatSettings: CHATHAM,
})

/** Both studies set to Chatham one at a time: equal settings, each its own value. */
const BOTH_STUDIES_IN_CHATHAM = RequestedSettings.withSettingsChanged(FIRST_STUDY_IN_CHATHAM, {
  format: 'dicom',
  origins: [SECOND_STUDY.origin],
  formatSettings: makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Pacific/Chatham') }),
})

const APPLY_TO_ALL = /^Apply to all/u

describe('FileSettings', () => {
  it('offers to set every study, unreadable ones counted, to the first study’s requested settings in one change', async () => {
    // Arrange
    const changeSettings = vi.fn()
    renderInPlanContexts(
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[CAPTURE, FIRST_STUDY, SECOND_STUDY, UNREADABLE_STUDY]}
        requestedSettings={FIRST_STUDY_IN_CHATHAM}
      />,
      { actions: { changeSettings } }
    )

    // Act
    await userEvent.click(
      screen.getByRole('button', { name: applySettingsToAllLabel(3, DICOM_PLURAL_TITLE) })
    )

    // Assert
    expect(changeSettings.mock.calls).toEqual([
      ['dicom', [FIRST_STUDY.origin, SECOND_STUDY.origin, UNREADABLE_STUDY.origin], CHATHAM],
    ])
  })

  it('offers nothing while every study’s requested settings are equal, held as one value or as two, and nothing for a study alone', () => {
    // Arrange
    const { rerender } = renderInPlanContexts(
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[FIRST_STUDY, SECOND_STUDY]}
        requestedSettings={FIRST_STUDY_IN_CHATHAM}
      />
    )
    const whenSettingsDiffer = screen.queryAllByRole('button', { name: APPLY_TO_ALL }).length

    // Act
    rerender(
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[FIRST_STUDY, SECOND_STUDY]}
        requestedSettings={RequestedSettings.empty}
      />
    )
    const whenEveryStudyIsAsRead = screen.queryAllByRole('button', { name: APPLY_TO_ALL }).length
    rerender(
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[FIRST_STUDY, SECOND_STUDY]}
        requestedSettings={BOTH_STUDIES_IN_CHATHAM}
      />
    )
    const whenSetToEqualSettings = screen.queryAllByRole('button', { name: APPLY_TO_ALL }).length
    rerender(
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[CAPTURE, FIRST_STUDY]}
        requestedSettings={FIRST_STUDY_IN_CHATHAM}
      />
    )
    const whenAlone = screen.queryAllByRole('button', { name: APPLY_TO_ALL }).length

    // Assert
    expect({
      whenSettingsDiffer,
      whenEveryStudyIsAsRead,
      whenSetToEqualSettings,
      whenAlone,
    }).toEqual({
      whenSettingsDiffer: 1,
      whenEveryStudyIsAsRead: 0,
      whenSetToEqualSettings: 0,
      whenAlone: 0,
    })
  })
})
