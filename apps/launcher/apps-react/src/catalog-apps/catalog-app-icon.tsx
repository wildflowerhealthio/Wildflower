import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import { type JSX, useState } from 'react'

import styles from './catalog-app-icon.module.css'

/** Props for {@link CatalogAppIcon}. */
interface CatalogAppIconProps {
  /** The icon the catalog names, or none, which leaves the plain square. */
  readonly iconUrl: Option.Option<string>
  readonly className?: string
}

/**
 * An app's icon, loaded from the host the catalog names, which sees the
 * reader's IP address; it is sent no referrer. An icon that does not load as
 * an image, or no icon, leaves a plain square of the same size, not the
 * browser's broken image. The failure is remembered for the URL that failed,
 * so a row whose icon URL changes tries the new one.
 */
function CatalogAppIcon({ iconUrl, className }: CatalogAppIconProps): JSX.Element {
  const [failedIconUrl, setFailedIconUrl] = useState(Option.none<string>())
  return iconUrl.pipe(
    Option.filter((url) => !Option.contains(failedIconUrl, url)),
    Option.map((url) => (
      <img
        key={url}
        className={cn(styles['catalog-app-icon'], className)}
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => {
          setFailedIconUrl(Option.some(url))
        }}
      />
    )),
    Option.getOrElse(() => (
      <span
        className={cn(styles['catalog-app-icon'], styles['catalog-app-icon--missing'], className)}
      />
    ))
  )
}

export { CatalogAppIcon }
