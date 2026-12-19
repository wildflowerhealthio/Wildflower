import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import { FileSet, RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import { DateTime, ParseResult, Schema } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  importActionsOf,
  PlanContexts,
  renderInPlanContexts,
} from '../../plan-contexts.test-helpers.tsx'
import { emptyPickedFile, readUnderDefaultSettings } from '../../plan.test-helpers.ts'
import { applySettingsToAllLabel } from '../../wording/plan-text.ts'
import { FileSettings } from './file-settings.tsx'

afterEach(cleanup)

/** The format and picked files of the DICOM study of the one file `fileName`. */
const studyFiles = (fileName: string) =>
  ({ format: 'dicom', pickedFiles: [emptyPickedFile(0, fileName)] }) as const

const FIRST_STUDY = readUnderDefaultSettings(studyFiles('I1.dcm'), [])
const SECOND_STUDY = readUnderDefaultSettings(studyFiles('I2.dcm'), [])

/** A third study, which could not be read under the default settings. */
const UNREADABLE_STUDY = FileSet.unreadable({
  ...studyFiles('I3.dcm'),
  settings: FIRST_STUDY.settings,
  error: new ParseResult.ParseError({
    issue: new ParseResult.Type(Schema.Unknown.ast, 'I3.dcm', 'rejected'),
  }),
})

/** A capture beside the studies, of another format. */
const CAPTURE = readUnderDefaultSettings(
  { format: 'har', pickedFiles: [emptyPickedFile(0, 'a.har')] },
  []
)

const CHATHAM = makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Pacific/Chatham') })

/** The first study set to Chatham, the others as read. */
const FIRST_STUDY_IN_CHATHAM = RequestedSettings.withSettingsChanged(RequestedSettings.empty, {
  format: 'dicom',
  fileSetIds: [FIRST_STUDY.id],
  formatSettings: CHATHAM,
})

/** Both studies set to Chatham one at a time: equal settings, each its own value. */
const BOTH_STUDIES_IN_CHATHAM = RequestedSettings.withSettingsChanged(FIRST_STUDY_IN_CHATHAM, {
  format: 'dicom',
  fileSetIds: [SECOND_STUDY.id],
  formatSettings: makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Pacific/Chatham') }),
})

const APPLY_TO_ALL = /^Apply to all/u

/** The first study's settings, set as the import sets them: Apply to all sets the studies it names. */
const StatefulFirstStudySettings = (): JSX.Element => {
  const [requestedSettings, setRequestedSettings] = useState(FIRST_STUDY_IN_CHATHAM)
  return (
    <PlanContexts
      actions={importActionsOf({
        changeSettings: (format, fileSetIds, formatSettings) => {
          setRequestedSettings((previous) =>
            RequestedSettings.withSettingsChanged(previous, { format, fileSetIds, formatSettings })
          )
        },
      })}
    >
      <FileSettings
        fileSet={FIRST_STUDY}
        batchFileSets={[FIRST_STUDY, SECOND_STUDY]}
        requestedSettings={requestedSettings}
      />
    </PlanContexts>
  )
}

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
      screen.getByRole('button', { name: applySettingsToAllLabel(3, 'DICOM images') })
    )

    // Assert
    expect(changeSettings.mock.calls).toEqual([
      ['dicom', [FIRST_STUDY.id, SECOND_STUDY.id, UNREADABLE_STUDY.id], CHATHAM],
    ])
  })

  it('moves focus to its summary when Apply to all takes itself away', async () => {
    // Arrange
    render(<StatefulFirstStudySettings />)
    await userEvent.click(screen.getByText('Settings'))

    // Act
    screen.getByRole('button', { name: APPLY_TO_ALL }).focus()
    await userEvent.keyboard('{Enter}')

    // Assert
    expect({
      applyToAll: screen.queryAllByRole('button', { name: APPLY_TO_ALL }).length,
      focused: document.activeElement?.tagName,
    }).toEqual({ applyToAll: 0, focused: 'SUMMARY' })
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
