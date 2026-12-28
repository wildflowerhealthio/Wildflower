import { type HomeScreen, WILDFLOWER_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'

/**
 * What an app no catalog lists any more is called: its last-known name, said
 * to be no longer listed, or, with none kept, which catalog dropped it.
 */
const unavailableAppNameOf = ({ catalog, name }: HomeScreen.CatalogApp): string =>
  name.pipe(
    Option.map((lastKnownName) => `${lastKnownName} (no longer listed)`),
    Option.getOrElse(() =>
      catalog === WILDFLOWER_CATALOG_SOURCE.baseUrl.href
        ? 'Wildflower’s app catalog no longer lists this app.'
        : `${new URL(catalog).host} no longer lists this app.`
    )
  )

export { unavailableAppNameOf }
