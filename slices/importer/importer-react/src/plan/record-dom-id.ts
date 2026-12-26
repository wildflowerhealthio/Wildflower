/**
 * What a record is known by on the page: the DOM id of its card or row,
 * which the write bar and a list of merged records go to, and its React key.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Match } from 'effect'

/** `key` as text, one text per key: its kind, then what it keys by. */
const recordKeyText = (key: RecordKey.Type): string =>
  Match.value(key).pipe(
    Match.tagsExhaustive({
      ByIdentifier: ({ logicalReferenceKey }) => `identifier:${logicalReferenceKey}`,
      BySourceUrl: ({ sourceUrl }) => `source-url:${sourceUrl}`,
      ByBatchScopedKey: ({ batchScopedKey }) => `importer:${batchScopedKey}`,
    })
  )

/**
 * The DOM id of the card or row of the record under `key`: a record has one
 * or the other, never both. Encoded, since a key's text can hold a space and
 * an id cannot.
 */
const recordDomId = (key: RecordKey.Type): string =>
  `import-plan-record-${encodeURIComponent(recordKeyText(key))}`

export { recordDomId, recordKeyText }
