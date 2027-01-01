import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import { type JSX, useState } from 'react'

import styles from './app-icon.module.css'

/** Props for {@link AppIcon}. */
interface AppIconProps {
  /** The logo the app's client registered, or none, which leaves a square with the name's first letter. */
  readonly logo: Option.Option<string>
  /** The name of the app or bookmark the icon stands for; its first letter marks a square with no logo. */
  readonly name: string
  readonly className?: string
}

/**
 * The first character of `name` as a reader sees it (a flag, a joined emoji,
 * a letter with its accent), in capitals, as a square with no logo shows it.
 * A browser without `Intl.Segmenter` gets the first code point instead.
 */
const initialOf = (name: string): string => {
  const trimmed = name.trim()
  if (typeof Intl.Segmenter !== 'function')
    return (Array.from(trimmed)[0] ?? '').toLocaleUpperCase()
  const [first] = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(trimmed)
  return (first?.segment ?? '').toLocaleUpperCase()
}

/**
 * An app's logo, loaded from the host its client named, which sees the
 * reader's IP address; it is sent no referrer. A logo that does not load as
 * an image, or no logo, leaves a square of the same size holding the name's
 * first letter, not the browser's broken image. The icon is decoration: the
 * name beside or beneath it is what a screen reader hears. The failure is
 * remembered for the URL that failed, so a tile whose logo changes tries the
 * new one.
 */
function AppIcon({ logo, name, className }: AppIconProps): JSX.Element {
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
      <span
        className={cn(styles['app-icon'], styles['app-icon--missing'], className)}
        data-initial={initialOf(name)}
        aria-hidden="true"
      />
    ))
  )
}

export { AppIcon }
