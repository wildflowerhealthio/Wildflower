import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { formatRegistry } from '../../registry.ts'
import { NOT_RECOGNISED_LINE, REMOVE_LABEL, removeFileLabel } from '../sources-text.ts'
import * as StagedBatch from '../staged-batch.ts'
import styles from './staged-local-file-item.module.css'

/** Props for {@link StagedLocalFileItem}. */
interface StagedLocalFileItemProps {
  /** The file staged. */
  readonly stagedFile: StagedBatch.StagedLocalFile
  /** Takes the file under `id` out of the batch: what its Remove does. */
  readonly unstageFileById: (id: number) => void
}

/**
 * A file staged from this device and its Remove: titled by the format that
 * recognised it, its name beneath, or, when no format does, titled by its
 * name and saying it is not recognised.
 */
const StagedLocalFileItem = ({
  stagedFile: { id, localFile },
  unstageFileById,
}: StagedLocalFileItemProps): JSX.Element => {
  const fileName = StagedBatch.LocalFile.$match(localFile, {
    Recognised: ({ file }) => file.fileName,
    Unrecognised: (unrecognised) => unrecognised.fileName,
  })
  const title = StagedBatch.LocalFile.$match(localFile, {
    Recognised: ({ format }) => formatRegistry[format].display.title,
    Unrecognised: () => fileName,
  })
  const isUnrecognised = StagedBatch.LocalFile.$is('Unrecognised')(localFile)
  return (
    <li
      className={cn(
        styles['staged-local-file-item'],
        isUnrecognised ? styles['staged-local-file-item--unrecognised'] : null
      )}
    >
      <span className={styles['staged-local-file-item__text']}>
        <span className={styles['staged-local-file-item__title']}>{title}</span>
        {isUnrecognised ? (
          <span className={styles['staged-local-file-item__line']}>{NOT_RECOGNISED_LINE}</span>
        ) : (
          <span className={styles['staged-local-file-item__name']}>{fileName}</span>
        )}
      </span>
      <LinkButton
        aria-label={removeFileLabel(fileName)}
        onClick={() => {
          unstageFileById(id)
        }}
      >
        {REMOVE_LABEL}
      </LinkButton>
    </li>
  )
}

export { StagedLocalFileItem }
export type { StagedLocalFileItemProps }
