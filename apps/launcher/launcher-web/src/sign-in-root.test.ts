import { basenameOf } from '@wildflowerhealthio/branding-core'
import { describe, expect, it } from 'vite-plus/test'
import appRoots from '../../../host/wildflower-server/authorization-server-rust/tests/fixtures/app-roots.json'
import { signInRegistration } from './sign-in.ts'

// The authorization server registers, at every boot, the redirect the launcher
// the host opens will present (`app_root_of` in its
// `domain/host_ensured_client.rs`). Rust can't run this derivation, so both
// sides read one table: the Rust test holds `app_root_of` to it, and this
// holds the launcher's own sign-in to it.
describe('the launcher served at a page', () => {
  it.each(appRoots)(
    'should return from its sign-in to $root when opened at $page',
    ({ page, root }) => {
      // Arrange — the served base, as `main-web.tsx` reads it
      const basePath = basenameOf(new URL(page).pathname)

      // Act
      const { redirectUri } = signInRegistration(page, basePath)

      // Assert
      expect(redirectUri).toBe(root)
    }
  )
})
