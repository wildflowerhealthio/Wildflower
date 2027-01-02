import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { APP_DESCRIPTIONS } from '../slices/branding/branding-core/src/app-descriptions.ts'
import { isTitledApp } from '../slices/branding/branding-core/src/titled-column.ts'

// An app with a titled column is named in two places that nothing else holds
// together: `branding-core`'s table of column widths, which `SmartAppRoot`
// draws the app by, and the `app` its Vite config gives the first-paint
// plugin, which its `index.html` is drawn by. Where they differ, React's
// first commit moves the page.

const REPO_ROOT = join(import.meta.dirname, '..')

/** The `app` a Vite config names to `launchPageFirstPaint`, among its other options. */
const FIRST_PAINT_APP = /launchPageFirstPaint\(\{[^}]*\bapp:\s*'([^']+)'/

/** The `app` an app root gives `SmartAppRoot`. */
const ROOT_APP = /<SmartAppRoot\s[^>]*?\bapp="([^"]+)"/

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), 'utf8')

/** Each web app whose Vite config names an app to the plugin: that id, and its folder. */
const firstPaintApps = globSync(['apps/*-web/vite.config.ts', 'apps/*/*-web/vite.config.ts'], {
  cwd: REPO_ROOT,
}).flatMap((config) => {
  const app = FIRST_PAINT_APP.exec(read(config))?.[1]
  return app === undefined ? [] : [{ app, folder: dirname(config) }]
})

describe('the apps with a titled column', () => {
  it('should each have one Vite config that names the app to the first-paint plugin', () => {
    // Act
    const named = firstPaintApps.map(({ app }) => app).toSorted()

    // Assert
    expect(named).not.toHaveLength(0)
    expect(named).toEqual(Record.keys(APP_DESCRIPTIONS).filter(isTitledApp).toSorted())
  })

  it.each(firstPaintApps)(
    "should name $app in $folder's Vite config as its root does",
    ({ app, folder }) => {
      // Act
      const rootApp = ROOT_APP.exec(read(join(folder, 'src/app-root.tsx')))?.[1]

      // Assert
      expect(rootApp).toBe(app)
    }
  )
})
