import type { Schema } from 'effect'
// Import needed for module extension
import 'vite-plus/test'

declare module 'vite-plus/test' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toSchemaEqual: <A, I>(schema: Schema.Schema<A, I>, expected: A) => R
  }
}
