import { Option } from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'

import {
  SERVER_URL,
  stubPage,
  type StubPage,
  stubServer,
  type StubServerOptions,
} from '../stub-server.test-helpers.ts'
import { Boot, bootPage, waitsOnServer } from './boot.ts'
import { APP_CATALOG_CLIENT_ID, APP_CATALOG_SCOPE } from './registration.ts'

const ISS = encodeURIComponent(SERVER_URL)

/** Boots a preview's page at `path` with a launch, and gives the page and the query it left with. */
const launchAt = async (
  path: string,
  options: StubServerOptions = {}
): Promise<{ readonly page: StubPage; readonly boot: Boot; readonly asked: URLSearchParams }> => {
  const page = stubPage(path, stubServer(options))
  const boot = await bootPage(page, '/pr-7/')
  const [signInUrl] = page.left
  return { page, boot, asked: new URL(signInUrl ?? 'https://nowhere.invalid').searchParams }
}

describe('bootPage', () => {
  it('should render the public catalog on a plain visit, asking no server anything', async () => {
    const server = stubServer()
    const page = stubPage('/pr-7/?q=ohif', server)
    const boot = await bootPage(
      { ...page, fetch: () => Promise.reject(new Error('asked')) },
      '/pr-7/'
    )
    expect(boot).toEqual(Boot.SignedOut({ signInProblem: Option.none() }))
    expect({ left: page.left, url: page.url() }).toEqual({ left: [], url: '/pr-7/?q=ohif' })
  })

  it('should keep the fragment of the link it was opened with', async () => {
    const page = stubPage('/pr-7/app/some-id?q=ohif#privacy', stubServer())
    await bootPage(page, '/pr-7/')
    expect(page.url()).toBe('/pr-7/app/some-id?q=ohif#privacy')
  })

  it('should come back from a sign-in with the fragment it was opened with', async () => {
    const { page, asked } = await launchAt(`/pr-7/app/some-id?iss=${ISS}#privacy`)
    expect(page.url()).toBe('/pr-7/app/some-id#privacy')
    page.navigate(`/pr-7/?code=code-1&state=${asked.get('state')}&iss=${ISS}`)
    await bootPage(page, '/pr-7/')
    expect(page.url()).toBe('/pr-7/app/some-id#privacy')
  })

  it('should leave to sign in when a launcher opens it, passing the launch on', async () => {
    const { page, boot, asked } = await launchAt(`/pr-7/?iss=${ISS}&launch=nonce-1`)
    expect(boot).toEqual(Boot.Leaving())
    expect(page.left).toHaveLength(1)
    // Back from the server finds the public catalog.
    expect(page.url()).toBe('/pr-7/')
    expect(Object.fromEntries(asked)).toMatchObject({
      client_id: APP_CATALOG_CLIENT_ID,
      scope: APP_CATALOG_SCOPE,
      redirect_uri: 'https://app-catalog.wildflowerhealth.io/pr-7/',
      aud: SERVER_URL,
      launch: 'nonce-1',
    })
  })

  it('should come back signed in where it was opened, and again on a reload, naming no server in the URL', async () => {
    const { page, asked } = await launchAt(`/pr-7/app/some-id?q=x&iss=${ISS}&launch=nonce-1`)
    page.navigate(`/pr-7/?code=code-1&state=${asked.get('state')}&iss=${ISS}`)
    const boot = await bootPage(page, '/pr-7/')
    expect(boot).toEqual(
      Boot.SignedIn({
        session: {
          serverUrl: SERVER_URL,
          authorizationApiUrl: `${SERVER_URL}/authorization/`,
          accessToken: 'the-token',
        },
      })
    )
    expect(page.url()).toBe('/pr-7/app/some-id?q=x')
    expect([...page.stored.values()].join('')).not.toContain('the-token')

    // A reload signs in to the same server again, with no launch: that is spent.
    expect(waitsOnServer(page)).toBe(true)
    expect(await bootPage(page, '/pr-7/')).toEqual(Boot.Leaving())
    const askedAgain = new URL(page.left.at(-1) ?? '').searchParams
    expect([askedAgain.get('aud'), askedAgain.get('launch')]).toEqual([SERVER_URL, null])

    // Coming Back from the server instead finds the public catalog.
    expect(waitsOnServer(page)).toBe(false)
    expect(page.url()).toBe('/pr-7/app/some-id?q=x')
  })

  it('should say why a sign-in failed where it was started, and not try again on a reload', async () => {
    const { page, asked } = await launchAt(`/pr-7/app/some-id?q=x&iss=${ISS}`)
    page.navigate(`/pr-7/?error=access_denied&state=${asked.get('state')}&iss=${ISS}`)
    const boot = await bootPage(page, '/pr-7/')
    expect(
      boot._tag === 'SignedOut'
        ? Option.map(boot.signInProblem, ({ serverUrl }) => serverUrl)
        : boot._tag
    ).toEqual(Option.some(Option.some(SERVER_URL)))
    expect(page.url()).toBe('/pr-7/app/some-id?q=x')
    expect(waitsOnServer(page)).toBe(false)
  })

  it.each(['/pr-7/?q=x&iss=garbage&launch=l', '/pr-7/?q=x&state=stray'])(
    'should clear the URL of %s, which leads nowhere, so a reload just opens the catalog',
    async (url) => {
      const page = stubPage(url, stubServer())
      const boot = await bootPage(page, '/pr-7/')
      expect(boot).toEqual(Boot.SignedOut({ signInProblem: Option.none() }))
      expect(page.url()).toBe('/pr-7/?q=x')
      expect(waitsOnServer(page)).toBe(false)
    }
  )

  it('should go on without a server that never answers', async () => {
    vi.useFakeTimers()
    const page = stubPage(`/pr-7/?iss=${ISS}&launch=nonce-1`, stubServer())
    const booting = bootPage({ ...page, fetch: () => new Promise(() => undefined) }, '/pr-7/')
    await vi.advanceTimersByTimeAsync(20_000)
    vi.useRealTimers()
    expect(await booting).toEqual(
      Boot.SignedOut({
        signInProblem: Option.some({
          reason: 'It took too long to answer.',
          serverUrl: Option.some(SERVER_URL),
        }),
      })
    )
  })

  it.each([
    ['isn’t a Wildflower server', { capabilities: [] }],
    ['doesn’t say where apps are added', { wildflower_authorization_api: undefined }],
  ])('should refuse a server that %s before leaving for it', async (why, configuration) => {
    const { page, boot } = await launchAt(`/pr-7/?q=x&iss=${ISS}&launch=nonce-1`, { configuration })
    expect(
      boot._tag === 'SignedOut' ? Option.getOrThrow(boot.signInProblem).reason : boot._tag
    ).toContain(why)
    expect({ left: page.left, url: page.url() }).toEqual({ left: [], url: '/pr-7/?q=x' })
  })

  it.each(['//evil.example/x', '/\\evil.example', '/../elsewhere'])(
    'should come back to its own root when the kept route is %s',
    async (returnTo) => {
      const { page, asked } = await launchAt(`/pr-7/?iss=${ISS}`)
      for (const [key, value] of page.stored) {
        page.stored.set(key, JSON.stringify({ ...JSON.parse(value), returnTo }))
      }
      page.navigate(`/pr-7/?code=code-1&state=${asked.get('state')}&iss=${ISS}`)
      const boot = await bootPage(page, '/pr-7/')
      expect(boot._tag).toBe('SignedIn')
      expect(page.url()).toBe('/pr-7/')
    }
  )
})
