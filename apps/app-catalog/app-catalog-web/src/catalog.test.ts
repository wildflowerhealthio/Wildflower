import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  APP_DESCRIPTIONS,
  APP_SECTION_IDS,
  HEADER_NAV_GROUPS,
  SMART_APP_LAUNCH_PAGES,
  policyUrl,
  sectionUrl,
} from '@wildflowerhealthio/branding-core'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import catalogJson from '../public/apps.json' with { type: 'json' }

/** The name the site's header menu gives a section, the app's name in the catalog. */
const navLabelOf = (section: string): string | undefined =>
  HEADER_NAV_GROUPS.flatMap(({ links }) => links).find(
    (link) => link.kind === 'section' && link.section === section
  )?.label

/**
 * Decodes a catalog with excess keys refused, so a misspelt optional field
 * (`helpURL`, a `preassignedCredentials.redirectURIs`) fails instead of being
 * dropped.
 */
const decodeStrictly = Schema.decodeUnknownSync(AppCatalog.Catalog, {
  onExcessProperty: 'error',
})

const decodeCatalog = (): AppCatalog.Catalog => decodeStrictly(catalogJson)

/** The catalog's smart-apps, which carry a `launchUrl`. */
const smartAppsOf = (catalog: AppCatalog.Catalog): readonly AppCatalog.SmartApp[] =>
  catalog.filter((entry): entry is AppCatalog.SmartApp => entry.type === 'smart-app')

/** The smart-app launched from `launchUrl`. */
const smartAppAt = (
  catalog: AppCatalog.Catalog,
  launchUrl: string
): AppCatalog.SmartApp | undefined =>
  smartAppsOf(catalog).find((entry) => entry.launchUrl === launchUrl)

/** The publisher of every app this repository builds. */
const wildflowerPublisherOf = (catalog: AppCatalog.Catalog): AppCatalog.Publisher | undefined =>
  smartAppAt(catalog, sectionUrl('medications'))?.publisher

/** Where this package's `public/` folder is published. */
const CATALOG_ORIGIN = 'https://app-catalog.wildflowerhealth.io'

/** The URL each file under `public/images/icons/` is published at. */
const PUBLISHED_ICONS: readonly string[] = Object.keys(
  import.meta.glob('../public/images/icons/*')
).map((path) => path.replace('../public', CATALOG_ORIGIN))

/** The URL each file under `public/images/screenshots/` is published at. */
const PUBLISHED_SCREENSHOTS: readonly string[] = Object.keys(
  import.meta.glob('../public/images/screenshots/**/*')
).map((path) => path.replace('../public', CATALOG_ORIGIN))

describe('public/apps.json', () => {
  it('should decode as a Catalog', () => {
    expect(decodeCatalog).not.toThrow()
  })

  it('should refuse a misspelt key in an entry, its publisher or its preassignedCredentials', () => {
    const [entry, ...rest] = catalogJson
    if (entry === undefined) throw new Error('apps.json lists no app')
    for (const [key, misspelt] of [
      ['helpURL', { ...entry, helpURL: 'https://example.com/help' }],
      ['URL', { ...entry, publisher: { ...entry.publisher, URL: 'https://example.com/' } }],
      [
        'redirectURIs',
        { ...entry, preassignedCredentials: { ...entry.preassignedCredentials, redirectURIs: [] } },
      ],
    ] as const) {
      expect(() => decodeStrictly([misspelt, ...rest])).toThrow(
        new RegExp(`\\["${key}"\\][\\s│└─]*is unexpected`)
      )
    }
  })

  it.each(APP_SECTION_IDS)(
    'should list %s at its root as a Wildflower app with its menu name, description and policies',
    (app) => {
      const catalog = decodeCatalog()
      const entry = smartAppAt(catalog, sectionUrl(app))
      expect(entry).toMatchObject({
        name: navLabelOf(app),
        type: 'smart-app',
        descriptionShort: APP_DESCRIPTIONS[app].tagline,
        description: APP_DESCRIPTIONS[app].paragraphs.join(' '),
        helpUrl: sectionUrl(app),
        privacyPolicyUrl: policyUrl('privacyPolicy'),
        termsOfServiceUrl: policyUrl('terms'),
        publisher: { name: 'Wildflower Health', url: sectionUrl('marketing') },
        registrationModes: ['preassigned'],
      })
      expect(entry?.publisher).toEqual(wildflowerPublisherOf(catalog))
      expect(entry?.preassignedCredentials?.redirectUris).toContain(sectionUrl(app))
    }
  )

  it('should list every app a URL launches at that URL', () => {
    const launchUrls = smartAppsOf(decodeCatalog()).map(({ launchUrl }) => launchUrl)
    for (const { launchPageUrl } of SMART_APP_LAUNCH_PAGES) {
      expect(launchUrls).toContain(launchPageUrl)
    }
  })

  it('should list only smart-apps, every one enrolling and described in Canadian English', () => {
    const catalog = decodeCatalog()
    expect(smartAppsOf(catalog)).toEqual(catalog)
    for (const entry of catalog) {
      expect(entry).toMatchObject({ isEnrolling: true, contentLanguage: 'en-CA' })
      expect(entry.languagesSupported).toBeUndefined()
      expect(entry.intents).toBeUndefined()
    }
  })

  it('should publish Wildflower’s apps under the publisher id the launcher sets up', () => {
    const catalog = decodeCatalog()
    expect(wildflowerPublisherOf(catalog)?.id).toBe(AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID)
  })

  it('should give every Wildflower app its own icon, a file this site publishes', () => {
    const catalog = decodeCatalog()
    const wildflowerIconUrls = catalog
      .filter(({ publisher }) => publisher.id === wildflowerPublisherOf(catalog)?.id)
      .map(({ iconUrl }) => iconUrl)
    expect(wildflowerIconUrls.length).toBeGreaterThanOrEqual(SMART_APP_LAUNCH_PAGES.length)
    expect(PUBLISHED_ICONS).toEqual(expect.arrayContaining(wildflowerIconUrls))
    expect(new Set(wildflowerIconUrls).size).toBe(wildflowerIconUrls.length)
  })

  it('should publish every icon it serves from this site', () => {
    const hostedIconUrls = decodeCatalog()
      .map(({ iconUrl }) => iconUrl)
      .filter((iconUrl) => new URL(iconUrl).origin === CATALOG_ORIGIN)
    expect(PUBLISHED_ICONS).toEqual(expect.arrayContaining(hostedIconUrls))
  })

  it.each(decodeCatalog())(
    'should show screenshots of $name, each a file this site publishes',
    ({ screenshots = [] }) => {
      expect(screenshots).not.toHaveLength(0)
      expect(PUBLISHED_SCREENSHOTS).toEqual(expect.arrayContaining([...screenshots]))
    }
  )

  it('should list every published screenshot once', () => {
    const listed = decodeCatalog().flatMap(({ screenshots = [] }) => screenshots)
    expect(listed.toSorted()).toEqual(PUBLISHED_SCREENSHOTS.toSorted())
  })
})
