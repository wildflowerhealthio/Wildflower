import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import type { JSX } from 'react'

import { formatRegistry } from '../../registry.ts'
import { useImportActions } from '../import-actions-context.ts'
import { settingsNotAppliedMessage, TRY_AGAIN_LABEL } from '../wording/plan-text.ts'

/** What {@link SettingsNotAppliedNotice} reads. */
interface SettingsNotAppliedNoticeProps {
  /** Whether the plan shown was read under the reviewer's settings. */
  readonly settingsStatus: SettingsStatus
}

/**
 * Above the import bar, while the reviewer's settings were not applied: by
 * format, and why the last read again failed, with Try again. Nothing
 * otherwise.
 */
const SettingsNotAppliedNotice = ({
  settingsStatus,
}: SettingsNotAppliedNoticeProps): JSX.Element | null => {
  const { askToReadAgain } = useImportActions()
  return Match.value(settingsStatus).pipe(
    Match.tag('NotApplied', ({ formats, readAgainFailure }) => (
      <Notice tone="danger" action={{ label: TRY_AGAIN_LABEL, onClick: askToReadAgain }}>
        {settingsNotAppliedMessage(
          formats.map((format) => formatRegistry[format].display.title),
          readAgainFailure
        )}
      </Notice>
    )),
    Match.orElse(() => null)
  )
}

export { SettingsNotAppliedNotice }
export type { SettingsNotAppliedNoticeProps }
