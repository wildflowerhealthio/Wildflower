import type { JSX } from 'react'

import styles from './-screenshots.module.css'

/** Props for {@link Screenshots}. */
interface ScreenshotsProps {
  readonly appName: string
  readonly screenshotUrls: readonly string[]
}

/**
 * An app's screenshots in a row that scrolls sideways, each a link to the
 * image at full size. The catalog says nothing of what each one shows, so
 * each is named by its place.
 */
const Screenshots = ({ appName, screenshotUrls }: ScreenshotsProps): JSX.Element => (
  <ul className={styles['screenshots']} aria-label={`Screenshots of ${appName}`}>
    {screenshotUrls.map((screenshotUrl, index) => (
      <li key={screenshotUrl} className={styles['screenshots__item']}>
        <a href={screenshotUrl} target="_blank" rel="noreferrer">
          <img
            className={styles['screenshots__image']}
            src={screenshotUrl}
            alt={`Screenshot ${index + 1} of ${screenshotUrls.length}`}
          />
        </a>
      </li>
    ))}
  </ul>
)

export { Screenshots }
