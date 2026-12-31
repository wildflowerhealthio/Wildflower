import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  SERVER_URL,
  stubPage,
  type StubPage,
  stubServer,
  type StubServerOptions,
} from '../stub-server.test-helpers.ts'
import { Boot, bootPage } from './boot.ts'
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

  it('should come back signed in where it was opened, with the server and no launch in the URL', async () => {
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
    expect(page.url()).toBe(`/pr-7/app/some-id?q=x&iss=${ISS}`)
    expect([...page.stored.values()].join('')).not.toContain('the-token')
  })

  it('should say why a sign-in failed, and not try again on a reload', async () => {
    const { page, asked } = await launchAt(`/pr-7/?iss=${ISS}`)
    page.navigate(`/pr-7/?error=access_denied&state=${asked.get('state')}&iss=${ISS}`)
    const boot = await bootPage(page, '/pr-7/')
    expect(
      boot._tag === 'SignedOut'
        ? Option.map(boot.signInProblem, ({ serverUrl }) => serverUrl)
        : boot._tag
    ).toEqual(Option.some(Option.some(SERVER_URL)))
    expect(page.url()).toBe('/pr-7/')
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
      page.navigate(`/pr-7/?code=code-1&state=${asked.get('state')}`)
      await bootPage(page, '/pr-7/')
      expect(page.url()).toBe(`/pr-7/?iss=${ISS}`)
    }
  )
})
