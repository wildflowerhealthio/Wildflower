import {
  type FileSet,
  FileSetOrigin,
  RequestedSettings,
} from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind, FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { type FormatSettingsPicker, formatRegistry } from '../../../registry.ts'
import { useImportActions } from '../../import-actions-context.ts'
import { applySettingsToAllLabel, SETTINGS_LABEL } from '../../wording/plan-text.ts'
import styles from './file-settings.module.css'

/** What {@link FileSettings} shows and does. */
interface FileSettingsProps<K extends FormatKind> {
  /** The file set whose settings these are. */
  readonly fileSet: FileSet.Of<K>
  /** Every file set of the batch, read or not, this one among them. */
  readonly batchFileSets: readonly FileSet.Type[]
  /** Each file set's settings as the reviewer last set them. */
  readonly requestedSettings: RequestedSettings.Type
}

/**
 * A format's settings slot as one shape whatever the format: the slot is
 * conditional on the format's settings type, which stays deferred under a
 * generic format, so its picker could not be rendered as it is.
 */
interface FormatSettingsSlot<K extends FormatKind> {
  readonly SettingsPicker?: FormatSettingsPicker<K>
  readonly settingsLineOf?: (settings: FormatSettings[K]) => string
}

/**
 * A file set's Settings, at the end of its section: a `<details>` whose
 * summary reads "Settings" and what its requested settings say on one line
 * (`RequestedSettings.requestedSettingsOf`); its panel holds the format's
 * registered settings picker, which applies a change to this file set alone
 * through the import's `changeSettings` (`useImportActions`), then, while
 * another file set of the format has other requested settings, an action
 * that sets every file set of the format to this one's in one
 * `changeSettings`. Nothing for a format with no settings. The summary says
 * the settings as the reviewer set them; whether the plan shown was read
 * under them is said once, above the write bar.
 *
 * @remarks
 * Whether the details are open is the element's own state, so it survives
 * the plan read again while its section stays mounted.
 */
const FileSettings = <K extends FormatKind>({
  fileSet,
  batchFileSets,
  requestedSettings,
}: FileSettingsProps<K>): JSX.Element | null => {
  const { changeSettings } = useImportActions()
  const { origin } = fileSet
  const { pluralTitle } = formatRegistry[origin.format].display
  const slot: FormatSettingsSlot<K> = formatRegistry[origin.format]
  const { SettingsPicker: Picker, settingsLineOf } = slot
  if (Picker === undefined || settingsLineOf === undefined) return null
  const settings = RequestedSettings.requestedSettingsOf(requestedSettings, fileSet)
  const fileSetsOfFormat = batchFileSets.filter((other) => other.origin.format === origin.format)
  const anotherFileSetHasOtherSettings = fileSetsOfFormat.some(
    (other) =>
      !RequestedSettings.settingsAreEqual(
        RequestedSettings.requestedSettingsOf(requestedSettings, other),
        settings
      )
  )
  // Made again under this file set's format, which the filter does not narrow them to.
  const originsOfFormat = fileSetsOfFormat.map(({ origin: { pickedFiles } }) =>
    FileSetOrigin.fromPickedFiles(origin.format, pickedFiles)
  )
  const originsToSet =
    anotherFileSetHasOtherSettings && Arr.isNonEmptyReadonlyArray(originsOfFormat)
      ? Option.some(originsOfFormat)
      : Option.none()
  return (
    <details className={styles['file-settings']}>
      <summary className={styles['file-settings__summary']}>
        <span>{SETTINGS_LABEL}</span>
        <span className={styles['file-settings__line']}>{settingsLineOf(settings)}</span>
      </summary>
      <div className={styles['file-settings__panel']}>
        <Picker
          settings={settings}
          onChange={(next) => changeSettings(origin.format, [origin], next)}
        />
        {originsToSet.pipe(
          Option.map((origins) => (
            <LinkButton
              key="apply-to-all"
              onClick={() => changeSettings(origin.format, origins, settings)}
            >
              {applySettingsToAllLabel(origins.length, pluralTitle)}
            </LinkButton>
          )),
          Option.getOrNull
        )}
      </div>
    </details>
  )
}

export { FileSettings }
export type { FileSettingsProps }
