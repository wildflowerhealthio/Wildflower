import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Match } from 'effect'
import type { JSX } from 'react'

import { fileSetTitleOf } from '../file-set-title.ts'
import { useImportActions } from '../import-actions-context.ts'
import { settingsNotAppliedMessage, TRY_AGAIN_LABEL } from '../wording/plan-text.ts'

/** What {@link SettingsNotAppliedNotice} reads. */
interface SettingsNotAppliedNoticeProps {
  /** Whether the plan shown was read under the reviewer's settings. */
  readonly settingsStatus: SettingsStatus
}

/**
 * Above the write bar, while the reviewer's settings were not applied: by
 * file set, each titled as its section is (`fileSetTitleOf`), and why the
 * last read again failed, with Try again. Nothing otherwise.
 */
const SettingsNotAppliedNotice = ({
  settingsStatus,
}: SettingsNotAppliedNoticeProps): JSX.Element | null => {
  const { askToReadAgain } = useImportActions()
  return Match.value(settingsStatus).pipe(
    Match.tag('NotApplied', ({ origins, readAgainFailure }) => (
      <Notice tone="danger" action={{ label: TRY_AGAIN_LABEL, onClick: askToReadAgain }}>
        {settingsNotAppliedMessage(Arr.map(origins, fileSetTitleOf), readAgainFailure)}
      </Notice>
    )),
    Match.orElse(() => null)
  )
}

export { SettingsNotAppliedNotice }
export type { SettingsNotAppliedNoticeProps }
