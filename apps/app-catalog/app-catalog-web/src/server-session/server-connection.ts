import { Data, type Option } from 'effect'
import { createContext, useContext } from 'react'

import type { ServerSession, SignInProblem } from './sign-in.ts'

/** Whether the page is signed in to a server, and to which. */
type ServerConnection = Data.TaggedEnum<{
  /** Only browsing, with why a sign-in failed before the page loaded, if one did. */
  NotConnected: { readonly signInProblem: Option.Option<SignInProblem> }
  Connected: { readonly session: ServerSession }
  /** The server no longer accepts the page's sign-in, which lasts minutes. */
  Expired: { readonly serverUrl: string }
}>
const ServerConnection = Data.taggedEnum<ServerConnection>()

/** The connection, and what a reader can do about it. */
interface ServerConnectionActions {
  readonly connection: ServerConnection
  /**
   * Leaves to sign in to `serverUrl`, to come back to the page being read.
   * `prompt` is `consent` to ask for what the server refused the last sign-in
   * (see `SignInStart`). Resolves to why it can't, or to nothing once the page
   * is leaving or the reader has called it off.
   */
  readonly connect: (serverUrl: string, prompt?: 'consent') => Promise<string | undefined>
  /** Calls off a sign-in still being started, so the page doesn't leave for it. */
  readonly stopConnecting: () => void
  /** Forgets the sign-in, and which server it was to. */
  readonly disconnect: () => void
  /** Records that the server refused the sign-in as no longer valid. */
  readonly expire: () => void
}

/** The host of the server at `serverUrl`, as a reader knows it. */
const hostOf = (serverUrl: string): string => new URL(serverUrl).host

const ServerConnectionContext = createContext<ServerConnectionActions | null>(null)

/** The page's connection to a server, and what to do about it. */
const useServerConnection = (): ServerConnectionActions => {
  const actions = useContext(ServerConnectionContext)
  if (actions === null) {
    throw new Error('useServerConnection is used outside ServerConnectionProvider')
  }
  return actions
}

export { hostOf, ServerConnection, ServerConnectionContext, useServerConnection }
export type { ServerConnectionActions }
