import { type BatchAsRead, fileSetWithId } from '@wildflowerhealthio/importer-core/domain'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Match } from 'effect'
import type { JSX, RefObject } from 'react'

import { fileSetTitleOf } from '../file-set-title.ts'
import { useImportActions } from '../import-actions-context.ts'
import { settingsNotAppliedMessage, TRY_AGAIN_LABEL } from '../wording/plan-text.ts'
import { useWriteInFlight } from '../write-in-flight-context.ts'

/** What {@link SettingsNotAppliedNotice} reads. */
interface SettingsNotAppliedNoticeProps {
  /** The batch as read, whose file sets the notice names. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** Whether the plan shown was read under the reviewer's settings. */
  readonly settingsStatus: SettingsStatus
  /** Where focus goes once Try again takes the notice away: focusable from script (`tabIndex={-1}`). */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/**
 * Above the write bar, while the reviewer's settings were not applied: by
 * file set, each titled as its section is (`fileSetTitleOf`), and why the
 * last read again failed, with Try again while the write is not in flight
 * (`useWriteInFlight`): the import takes a read again only at Reviewing.
 * Nothing otherwise.
 *
 * @remarks
 * Try again starts a read again, which takes the notice away, so focus
 * moves to `fallbackFocus`.
 */
const SettingsNotAppliedNotice = ({
  batch,
  settingsStatus,
  fallbackFocus,
}: SettingsNotAppliedNoticeProps): JSX.Element | null => {
  const { askToReadAgain } = useImportActions()
  const writeInFlight = useWriteInFlight()
  const handleTryAgain = (): void => {
    askToReadAgain()
    fallbackFocus.current?.focus()
  }
  return Match.value(settingsStatus).pipe(
    Match.tag('NotApplied', ({ fileSetIds, readAgainFailure }) => (
      <Notice
        tone="danger"
        action={writeInFlight ? undefined : { label: TRY_AGAIN_LABEL, onClick: handleTryAgain }}
      >
        {settingsNotAppliedMessage(
          Arr.map(fileSetIds, (fileSetId) => fileSetTitleOf(fileSetWithId(batch, fileSetId))),
          readAgainFailure
        )}
      </Notice>
    )),
    Match.orElse(() => null)
  )
}

export { SettingsNotAppliedNotice }
