import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import { type JSX, useState } from 'react'

import styles from './app-icon.module.css'

/** Props for {@link AppIcon}. */
interface AppIconProps {
  /** The logo the app's client registered, or none, which leaves the plain square. */
  readonly logo: Option.Option<string>
  readonly className?: string
}

/**
 * An app's logo, loaded from the host its client named, which sees the
 * reader's IP address; it is sent no referrer. A logo that does not load as
 * an image, or no logo, leaves a plain square of the same size, not the
 * browser's broken image. The failure is remembered for the URL that failed,
 * so a tile whose logo changes tries the new one.
 */
function AppIcon({ logo, className }: AppIconProps): JSX.Element {
  const [failedLogo, setFailedLogo] = useState(Option.none<string>())
  return logo.pipe(
    Option.filter((url) => !Option.contains(failedLogo, url)),
    Option.map((url) => (
      <img
        key={url}
        className={cn(styles['app-icon'], className)}
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => {
          setFailedLogo(Option.some(url))
        }}
      />
    )),
    Option.getOrElse(() => (
      <span className={cn(styles['app-icon'], styles['app-icon--missing'], className)} />
    ))
  )
}

export { AppIcon }
