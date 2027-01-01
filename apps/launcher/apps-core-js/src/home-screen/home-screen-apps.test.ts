import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  HomeScreen,
  HomeTile,
  makeAppsNotOnHomeScreen,
  makeAppsOfferedForHomeScreen,
  makeFirstHomeScreen,
  makeHomeTiles,
  SERVER_CATALOG_SOFTWARE_IDS,
  type SetUpApp,
  withoutAppsNotSetUp,
} from '../index.ts'

/** An app set up on the server, registered for `softwareId`. */
const setUpAppOf = (softwareId: string, name: string): SetUpApp => ({
  softwareId,
  clientId: `client-${softwareId}`,
  name,
  launchPage: `https://${softwareId}.example/launch`,
  logo: Option.none(),
})

const appCatalog = setUpAppOf(SERVER_CATALOG_SOFTWARE_IDS.appCatalog, 'Wildflower App Catalog')
const serverDocs = setUpAppOf(SERVER_CATALOG_SOFTWARE_IDS.serverDocs, 'Wildflower Server Docs')
const lister = setUpAppOf('lister', 'Lister’s Lab Results')
const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: '0f0e0d0c-0b0a-4908-8706-050403020100',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/',
}

const homeScreen = HomeScreen.make([
  HomeScreen.makeApp(serverDocs.softwareId),
  clinic,
  HomeScreen.makeApp('gone'),
  HomeScreen.makeApp(appCatalog.softwareId),
  { type: 'unknown-entry', json: { type: 'folder' } },
])

describe('makeHomeTiles', () => {
  it('shows every bookmark and each app that is set up, in the home screen’s order', () => {
    expect(makeHomeTiles(homeScreen, [appCatalog, lister, serverDocs])).toEqual([
      HomeTile.AppTile({ app: HomeScreen.makeApp(serverDocs.softwareId), setUpApp: serverDocs }),
      HomeTile.BookmarkTile({ bookmark: clinic }),
      HomeTile.AppTile({ app: HomeScreen.makeApp(appCatalog.softwareId), setUpApp: appCatalog }),
    ])
  })
})

describe('makeAppsNotOnHomeScreen', () => {
  it('lists the set-up apps the home screen doesn’t show, by name as a reader sorts them', () => {
    const zebra = setUpAppOf('zebra', 'Zebra')
    const apple = setUpAppOf('apple', 'apple')
    const eclair = setUpAppOf('eclair', 'Éclair')
    expect(
      makeAppsNotOnHomeScreen(homeScreen, [zebra, serverDocs, eclair, lister, apple, appCatalog])
    ).toEqual([apple, eclair, lister, zebra])
  })
})

describe('makeFirstHomeScreen', () => {
  it('shows the apps the server’s catalog lists that are set up, in the catalog’s order', () => {
    expect(
      makeFirstHomeScreen(
        [serverDocs.softwareId, 'listed-but-not-set-up', appCatalog.softwareId],
        [appCatalog, lister, serverDocs]
      )
    ).toEqual(
      HomeScreen.make([
        HomeScreen.makeApp(serverDocs.softwareId),
        HomeScreen.makeApp(appCatalog.softwareId),
      ])
    )
  })

  it('is empty when the server serves no catalog', () => {
    expect(makeFirstHomeScreen([], [appCatalog])).toEqual(HomeScreen.make([]))
  })
})

describe('makeAppsOfferedForHomeScreen', () => {
  it('offers the set-up apps the home screen neither shows nor keeps off, in the server’s order', () => {
    const zebra = setUpAppOf('zebra', 'Zebra')
    const apple = setUpAppOf('apple', 'apple')
    const keptOffLister = HomeScreen.withAppKeptOff(homeScreen, lister.softwareId)
    expect(
      makeAppsOfferedForHomeScreen(keptOffLister, [zebra, serverDocs, lister, apple, appCatalog])
    ).toEqual([zebra, apple])
  })
})

describe('withoutAppsNotSetUp', () => {
  it('takes off the apps not set up, keeping everything else in place', () => {
    expect(withoutAppsNotSetUp(homeScreen, [appCatalog])).toEqual(
      HomeScreen.make([
        clinic,
        HomeScreen.makeApp(appCatalog.softwareId),
        { type: 'unknown-entry', json: { type: 'folder' } },
      ])
    )
  })

  it('forgets an app kept off it that is no longer set up, so setting it up again offers it', () => {
    const keptOff = HomeScreen.withAppKeptOff(homeScreen, lister.softwareId)
    expect(withoutAppsNotSetUp(keptOff, [appCatalog, serverDocs]).keptOff).toEqual([])
  })

  it('gives back the very home screen when every app on it is set up', () => {
    const allSetUp = HomeScreen.make([HomeScreen.makeApp(appCatalog.softwareId), clinic])
    expect(withoutAppsNotSetUp(allSetUp, [appCatalog, lister])).toBe(allSetUp)
    const keptOffSetUp = HomeScreen.withAppKeptOff(allSetUp, lister.softwareId)
    expect(withoutAppsNotSetUp(keptOffSetUp, [appCatalog, lister])).toBe(keptOffSetUp)
  })
})
