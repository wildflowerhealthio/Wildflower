import { type TitledAppSectionId, titledColumnOf } from '@wildflowerhealthio/branding-core'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX } from 'react'

import styles from './titled-column.module.css'

/**
 * Props for {@link TitledColumn}: the app, and any other `<main>` attribute,
 * which lands on the column.
 */
interface TitledColumnProps extends Omit<ComponentProps<'main'>, 'style'> {
  /** The app whose title and column width these are. */
  readonly app: TitledAppSectionId
}

/**
 * An app's `<main>`: its title over `children`, in the app's column
 * (`branding-core`'s `titledColumnOf`). `SmartAppRoot` draws the app in one
 * when a sign-in comes back, and the launch page is drawn in the same one, by
 * the page's HTML and by `SmartAppRoot`. So from the first paint to the app's
 * own page the title and the column's edges keep their place, and only what
 * is under the title changes.
 */
function TitledColumn({ app, className, children, ...rootProps }: TitledColumnProps): JSX.Element {
  const { title, maxWidth } = titledColumnOf(app)
  return (
    <main {...rootProps} className={cn(styles['titled-column'], className)} style={{ maxWidth }}>
      <header className={styles['titled-column__header']}>
        <h1 className="text-heading-3">{title}</h1>
      </header>
      {children}
    </main>
  )
}

export { TitledColumn, type TitledColumnProps }
