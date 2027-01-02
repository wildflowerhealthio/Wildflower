import { Cause, Effect, Exit, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { namingStoredRecordUnreadable, StoredRecordUnreadable } from './stored-record-unreadable.ts'

/**
 * Covers `namingStoredRecordUnreadable`: which stored record a `ParseError`
 * names, over a searchset whose stored records hold contained resources
 * the schema reads strictly, as no narrowed FHIR schema does yet.
 */

/** A resource that holds only a gender FHIR has. */
const Gendered = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.String,
  gender: Schema.Literal('male', 'female', 'other', 'unknown'),
})

/** A searchset of stored records, each read with its contained resources. */
const Searchset = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  id: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      resource: Schema.Struct({
        ...Gendered.fields,
        contained: Schema.Array(Gendered),
      }),
    })
  ),
})

/** What decoding `searchset` fails with, read by `namingStoredRecordUnreadable`. */
const failureOf = (searchset: unknown): Option.Option<unknown> =>
  Exit.match(
    Effect.runSyncExit(namingStoredRecordUnreadable(Schema.decodeUnknown(Searchset)(searchset))),
    { onSuccess: () => Option.none(), onFailure: Cause.failureOption }
  )

describe('namingStoredRecordUnreadable', () => {
  it('should name the stored record a failing contained resource is part of, not the contained resource', () => {
    // Arrange — Ann is readable; the Practitioner she contains is not
    const searchset = {
      resourceType: 'Bundle',
      id: 'searchset',
      entry: [
        {
          resource: {
            resourceType: 'Patient',
            id: 'ann',
            gender: 'female',
            contained: [{ resourceType: 'Practitioner', id: 'brown', gender: 'banana' }],
          },
        },
      ],
    }

    // Act
    const failure = failureOf(searchset)

    // Assert
    expect(failure).toEqual(
      Option.some(new StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }))
    )
  })

  it('should keep the ParseError when the value that failed is part of no stored record', () => {
    // Arrange — the searchset itself has no entries to read
    const searchset = { resourceType: 'Bundle', id: 'searchset', entry: 'none' }

    // Act
    const failure = failureOf(searchset)

    // Assert
    expect(Option.map(failure, ParseResult.isParseError)).toEqual(Option.some(true))
  })
})
