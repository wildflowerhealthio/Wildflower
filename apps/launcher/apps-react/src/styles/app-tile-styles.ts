import styles from './app-tiles.module.css'

/**
 * Hashed class names for a list of apps as full-width rows
 * (`app-tiles.module.css`): the `app-tiles` list, each `app-tile`, its
 * `app-tile__body` with the `app-tile__launch` link reset, and the
 * `app-tile__head` / `__name` / `__subtitle` text. Exported for the
 * launcher's Home on a plain SMART server, whose apps each carry a line
 * about them.
 */
const appTileStyles = styles

export { appTileStyles }
