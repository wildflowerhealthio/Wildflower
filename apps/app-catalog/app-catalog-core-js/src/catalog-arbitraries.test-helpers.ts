/**
 * Apps and catalogs for the search and filter tests: one valid smart-app,
 * varied in the fields a search reads and a filter narrows by.
 */

import { FastCheck as fc } from 'effect'

import type { AppCatalog } from './index.ts'

const smartHealthIt: AppCatalog.Publisher = {
  id: 'f3a1c2d4-5b6e-4f70-8a91-b2c3d4e5f607',
  name: 'SMART Health IT',
}

/** A valid smart-app; {@link appWith} varies it. */
const growthChart: AppCatalog.SmartApp = {
  id: '0b6f2a4e-6a0f-4c8e-9d1e-3f6b2f9a7c51',
  name: 'SMART Growth Chart',
  description: "Plots a child's height against standard growth curves.",
  descriptionShort: "A child's growth on standard curves.",
  type: 'smart-app',
  contentLanguage: 'en-CA',
  tags: ['pediatrics', 'charts'],
  iconUrl: 'https://examples.smarthealthit.org/growth-chart-app/icon.png',
  privacyPolicyUrl: 'https://smarthealthit.org/privacy/',
  termsOfServiceUrl: 'https://smarthealthit.org/terms/',
  launchUrl: 'https://examples.smarthealthit.org/growth-chart-app/launch.html',
  contacts: [
    {
      title: 'SMART Health IT',
      email: 'info@smarthealthit.org',
      url: 'https://smarthealthit.org/',
    },
  ],
  publisher: smartHealthIt,
}

/** {@link growthChart} with `fields` in place of its own. */
const appWith = (
  fields: Partial<
    Pick<
      AppCatalog.SmartApp,
      'id' | 'name' | 'description' | 'descriptionShort' | 'tags' | 'publisher'
    >
  >
): AppCatalog.SmartApp => ({ ...growthChart, ...fields })

/** A word of three to ten letters, some of them accented, none whose upper case is longer (`ß`). */
const word = fc.stringMatching(/^[A-Za-zÀ-ÖØ-Þà-öø-ÿ]{3,10}$/)

/** One to four {@link word}s, joined by single spaces. */
const words = fc.array(word, { minLength: 1, maxLength: 4 }).map((parts) => parts.join(' '))

const wildflowerHealth: AppCatalog.Publisher = {
  id: '6c1f0e3a-2b4d-4e8f-9a7b-5c3d2e1f0a9b',
  name: 'Wildflower Health',
}

/** One of two publishers several apps share, or one of its own. */
const anyPublisher: fc.Arbitrary<AppCatalog.Publisher> = fc.oneof(
  fc.constant(smartHealthIt),
  fc.constant(wildflowerHealth),
  fc.record({ id: fc.uuid({ version: 4 }), name: words })
)

/** A valid app, varied in every field a search reads or a filter narrows by. */
const anyApp: fc.Arbitrary<AppCatalog.SmartApp> = fc
  .record({
    id: fc.uuid({ version: 4 }),
    name: words,
    description: words,
    descriptionShort: words,
    tags: fc.uniqueArray(
      fc.constantFrom<AppCatalog.Tag>('charts', 'fitness', 'pediatrics', 'vitals')
    ),
    publisher: anyPublisher,
  })
  .map(appWith)

/** A catalog of up to eight {@link anyApp}s, no two sharing an id. */
const anyCatalog: fc.Arbitrary<AppCatalog.Catalog> = fc.uniqueArray(anyApp, {
  maxLength: 8,
  selector: ({ id }) => id,
})

export { anyApp, anyCatalog, appWith, growthChart, smartHealthIt, wildflowerHealth }
