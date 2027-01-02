import { AuthenticationError } from '@anthropic-ai/sdk'
import { render, type RenderResult } from '@testing-library/react'
import { ApiKey, Chat, ClaudeModel } from '@wildflowerhealthio/assistant-core-js'
import {
  type HeldReply,
  type MemoryStorage,
  memoryStorage,
  modelInfoOf,
  onePatientChat,
  type StubClaude,
  stubClaude,
} from '@wildflowerhealthio/assistant-core-js/test-helpers'
import {
  STUB_FHIR_BASE,
  type StubAnswers,
  type StubFhirServer,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Scope } from '@wildflowerhealthio/scopes-core'
import { Effect, Layer, Option, Redacted } from 'effect'
import { createElement } from 'react'
import { vi } from 'vite-plus/test'

import { AssistantChat } from './assistant-chat.tsx'
import type { AssistantEnvironment } from './assistant-environment.ts'

/** The key every stub accepts unless a test says otherwise. */
const GOOD_KEY = 'sk-ant-good'

/** The models every stub lists: Sonnet 5 (the default) and Opus 5. */
const LISTED_MODELS = [
  modelInfoOf({
    id: ClaudeModel.DEFAULT_ID,
    displayName: 'Claude Sonnet 5',
    createdAt: '2026-05-01T00:00:00Z',
  }),
  modelInfoOf({
    id: 'claude-opus-5',
    displayName: 'Claude Opus 5',
    createdAt: '2026-08-01T00:00:00Z',
  }),
]

const PATIENT = onePatientChat({
  id: 'p1',
  given: 'Ada',
  family: 'Lovelace',
  birthDate: '1815-12-10',
})

const PLACE: Chat.Place = { fhirBaseUrl: STUB_FHIR_BASE, patient: PATIENT }

/** A rendered chat over in-memory storage, the stub client its good key reaches, and its FHIR server. */
interface RenderedChat {
  readonly rendered: RenderResult
  readonly storage: MemoryStorage
  readonly claude: StubClaude
  readonly fhir: StubFhirServer
}

/**
 * Render `AssistantChat` at {@link PLACE} over `storage`, with `keptKey` kept:
 * {@link GOOD_KEY} reaches a stub listing {@link LISTED_MODELS} and
 * answering with `replies` in turn; the API rejects any other key. The
 * sign-in was granted `grantedScopes` (`system/*.cruds` unless given), and
 * the FHIR server answers from `fhirAnswers`.
 */
const renderChat = ({
  replies = [],
  keptKey = Option.none(),
  storage = memoryStorage(),
  grantedScopes = ['system/*.cruds'],
  fhirAnswers = {},
}: {
  readonly replies?: readonly HeldReply[]
  readonly keptKey?: Option.Option<string>
  readonly storage?: MemoryStorage
  readonly grantedScopes?: readonly string[]
  readonly fhirAnswers?: StubAnswers
} = {}): RenderedChat => {
  Option.map(keptKey, (key) =>
    Effect.runSync(storage.local.set(ApiKey.STORAGE_KEY, JSON.stringify(key)))
  )
  const claude = stubClaude({ models: LISTED_MODELS, replies })
  const rejecting = stubClaude({
    modelsThrow: new AuthenticationError(401, undefined, 'invalid x-api-key', new Headers()),
  })
  const environment: AssistantEnvironment = {
    storage: storage.layer,
    claudeLayerFor: (apiKey) =>
      Redacted.value(apiKey) === GOOD_KEY ? claude.layer : rejecting.layer,
  }
  const fhir = stubSmartRuntime(fhirAnswers)
  const rendered = render(
    createElement(AssistantChat, {
      fhirBaseUrl: PLACE.fhirBaseUrl,
      patient: PLACE.patient,
      grantedScopes: grantedScopes.map(Scope.parse),
      runSmart: fhir.runtime.runSmart,
      environment,
    })
  )
  return { rendered, storage, claude, fhir }
}

/** The chat kept at {@link PLACE} in `storage`; `None` when there is none. */
const keptChatIn = (storage: MemoryStorage): Option.Option<Chat.Type> =>
  Effect.runSync(Chat.read(PLACE).pipe(Effect.provide(Layer.provide(Chat.layer, storage.layer))))

/** Keep `chat` at {@link PLACE} in `storage`. */
const keepChatIn = (storage: MemoryStorage, chat: Chat.Type): void => {
  Effect.runSync(
    Chat.write(PLACE, chat).pipe(Effect.provide(Layer.provide(Chat.layer, storage.layer)))
  )
}

/** `showModal` as a stand-in: the dialog is open. */
function showModal(this: HTMLDialogElement): void {
  this.setAttribute('open', '')
}

/** `close` as a stand-in: the dialog is closed, and says so. */
function close(this: HTMLDialogElement): void {
  this.removeAttribute('open')
  this.dispatchEvent(new Event('close'))
}

/** Stand in for the `<dialog>` methods jsdom lacks; returns what puts the originals back. */
const stubDialogMethods = (): (() => void) => {
  const saved = (['showModal', 'close'] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)] as const
  )
  HTMLDialogElement.prototype.showModal = showModal
  HTMLDialogElement.prototype.close = close
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, name)
      else Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    }
  }
}

/** Stand-ins for the `ResizeObserver` jsdom lacks, and the way to fire them. */
interface StubResizeObservers {
  /** `resized` changed size: every stand-in observing it is told, as a browser would tell it. */
  readonly resize: (resized: Element) => void
}

/**
 * Stand in for `ResizeObserver` as a global, until `vi.unstubAllGlobals()`;
 * nothing changes size in jsdom, so a test calls `resize` where a browser
 * would.
 */
const stubResizeObservers = (): StubResizeObservers => {
  const observers = new Set<{
    readonly observed: Set<Element>
    readonly tell: (resized: Element) => void
  }>()
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      readonly #observed = new Set<Element>()
      readonly #self = {
        observed: this.#observed,
        tell: (resized: Element): void => {
          this.#callback(
            [
              {
                target: resized,
                contentRect: new DOMRectReadOnly(),
                borderBoxSize: [],
                contentBoxSize: [],
                devicePixelContentBoxSize: [],
              },
            ],
            this
          )
        },
      }
      readonly #callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.#callback = callback
        observers.add(this.#self)
      }
      observe(target: Element): void {
        this.#observed.add(target)
      }
      unobserve(target: Element): void {
        this.#observed.delete(target)
      }
      disconnect(): void {
        this.#observed.clear()
        observers.delete(this.#self)
      }
    }
  )
  return {
    resize: (resized) => {
      for (const { observed, tell } of observers) if (observed.has(resized)) tell(resized)
    },
  }
}

/**
 * Stand in for the `Element.scrollIntoView` jsdom lacks, recording each
 * element it is called on; `restore` puts the original back.
 */
const stubScrollIntoView = (): {
  readonly scrolledIntoView: readonly Element[]
  readonly restore: () => void
} => {
  const scrolledIntoView: Element[] = []
  const saved = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Element.prototype.scrollIntoView = function (this: Element): void {
    scrolledIntoView.push(this)
  }
  return {
    scrolledIntoView,
    restore: () => {
      if (saved === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
      else Object.defineProperty(Element.prototype, 'scrollIntoView', saved)
    },
  }
}

/** A scrolling region's layout, as a test moves it. */
interface ScrollLayout {
  /**
   * The content becomes `scrollHeight` tall, as a streamed reply or an opened
   * fold makes it; nothing scrolls, unless the content shrinks past the
   * view, which the browser then brings to the new bottom.
   */
  readonly growTo: (scrollHeight: number) => void
  /** The reader scrolls to `scrollTop`. */
  readonly readerScrollsTo: (scrollTop: number) => void
}

/**
 * Give `region` the layout jsdom leaves at zero: `clientHeight` tall showing
 * content `scrollHeight` tall, scrolled to the top, with a `scrollTop` kept
 * within the content as a browser keeps it. Every change of `scrollTop`,
 * the page's or the reader's, is reported by a `scroll` event at once, where
 * a browser reports it by the next frame.
 */
const layOutScrolling = (
  region: HTMLElement,
  { clientHeight, scrollHeight }: { readonly clientHeight: number; readonly scrollHeight: number }
): ScrollLayout => {
  let contentHeight = scrollHeight
  let scrollTop = 0
  Object.defineProperties(region, {
    clientHeight: { configurable: true, get: () => clientHeight },
    scrollHeight: { configurable: true, get: () => contentHeight },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (requested: number) => {
        const scrolled = Math.min(Math.max(0, requested), Math.max(0, contentHeight - clientHeight))
        if (scrolled === scrollTop) return
        scrollTop = scrolled
        region.dispatchEvent(new Event('scroll'))
      },
    },
  })
  return {
    growTo: (grown) => {
      contentHeight = grown
      region.scrollTop = scrollTop
    },
    readerScrollsTo: (requested) => {
      region.scrollTop = requested
    },
  }
}

export {
  GOOD_KEY,
  keepChatIn,
  keptChatIn,
  layOutScrolling,
  PLACE,
  renderChat,
  stubDialogMethods,
  stubResizeObservers,
  stubScrollIntoView,
}
export type { RenderedChat, ScrollLayout, StubResizeObservers }
