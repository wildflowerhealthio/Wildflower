import { type ApiKey, BrowserStorage, Claude } from '@wildflowerhealthio/assistant-core-js'
import { decodeFhirBaseUrl, isInProcessBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Layer } from 'effect'

/**
 * What the chat runs against: the browser's storage and the Claude API. An
 * app takes {@link browserEnvironmentFor}; a test passes in-memory storage and
 * a stub client.
 */
interface AssistantEnvironment {
  /**
   * Where the key, the model choice and the chats are kept:
   * `BrowserStorage.layer` in an app, which reads the page's storage each
   * time it is built.
   */
  readonly storage: Layer.Layer<BrowserStorage.Local | BrowserStorage.Session>
  /** The Claude API as `apiKey` reaches it: `Claude.layerForApiKey` in an app. */
  readonly claudeLayerFor: (apiKey: ApiKey.Type) => Layer.Layer<Claude>
}

/** The page's own `window` storage, and the real Claude API. */
const BROWSER_ENVIRONMENT: AssistantEnvironment = {
  storage: BrowserStorage.layer,
  claudeLayerFor: Claude.layerForApiKey,
}

/**
 * {@link BROWSER_ENVIRONMENT} with the chats in the page's memory, one store
 * for as long as the page lasts.
 */
const IN_PROCESS_SERVER_ENVIRONMENT: AssistantEnvironment = {
  ...BROWSER_ENVIRONMENT,
  storage: Layer.merge(
    BrowserStorage.layer,
    Layer.succeed(BrowserStorage.Session, BrowserStorage.memoryStore())
  ),
}

/**
 * The environment of a chat about records on `fhirBaseUrl`. A server inside
 * the page ends with the page, and the next one is at the same address, so a
 * chat about it is kept no longer than it is.
 */
const browserEnvironmentFor = (fhirBaseUrl: string): AssistantEnvironment =>
  isInProcessBaseUrl(decodeFhirBaseUrl(fhirBaseUrl))
    ? IN_PROCESS_SERVER_ENVIRONMENT
    : BROWSER_ENVIRONMENT

export { browserEnvironmentFor }
export type { AssistantEnvironment }
