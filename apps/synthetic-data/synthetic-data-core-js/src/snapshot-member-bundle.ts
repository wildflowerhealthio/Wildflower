import { Array as Arr, Either, ParseResult, Schema } from 'effect'

import * as Entry from './snapshot-entry.ts'
import * as SnapshotFile from './snapshot-file.ts'

/**
 * A member's resources as one file: a FHIR `Bundle` of type `collection` at
 * `people/<member key>.json`, so a reader loads a person in one request rather
 * than one per resource.
 *
 * @remarks
 * Each Bundle entry's `resource` is the JSON the resource's own file holds
 * (`Entry.encodeResourceJson`), a source file still linking its attachment by
 * its path from the snapshot's root. A resource two members share is in each
 * one's bundle.
 */

/** The top-level directory every member's bundle sits in. */
const PEOPLE_DIRECTORY = 'people'

const MEMBER_KEY_PATTERN = '[a-z0-9][a-z0-9-]*'

/** A member's handle: lower-case letters, digits and hyphens, so it can name their file. */
const MemberKeySchema = Schema.String.pipe(Schema.pattern(new RegExp(`^${MEMBER_KEY_PATTERN}$`)))

/** A member bundle's path, as its file sits and the header lists it. */
const PathSchema = Schema.String.pipe(
  Schema.pattern(new RegExp(`^${PEOPLE_DIRECTORY}/${MEMBER_KEY_PATTERN}\\.json$`))
).annotations({
  identifier: 'SnapshotMemberBundlePath',
  description: "A member's resources in a snapshot: people/<member key>.json",
})

/** A member bundle's path read as the member's key. */
const PathPartsSchema = Schema.compose(
  PathSchema,
  Schema.TemplateLiteralParser(`${PEOPLE_DIRECTORY}/`, MemberKeySchema, '.json'),
  { strict: false }
)

const MemberBundleSchema = Schema.Struct({
  memberKey: MemberKeySchema,
  resources: Schema.Array(Entry.ResourceSchema),
}).annotations({ identifier: 'SnapshotMemberBundle' })

/** A member's key, and every resource entry that is theirs. */
type MemberBundle = typeof MemberBundleSchema.Type

/** `people/<memberKey>.json`, for a key {@link MemberKeySchema} accepts. */
const pathOf = (memberKey: string): string => `${PEOPLE_DIRECTORY}/${memberKey}.json`

/**
 * The FHIR `Bundle` a member's file holds: the parts of one a list of resources
 * needs. FHIR JSON has no empty arrays, so a member with no resources has no
 * `entry`.
 */
const CollectionSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  type: Schema.Literal('collection'),
  entry: Schema.optional(Schema.NonEmptyArray(Schema.Struct({ resource: Schema.Unknown }))),
})

const MemberBundleTextSchema = Schema.TaggedStruct('Text', {
  path: PathPartsSchema,
  text: SnapshotFile.jsonTextOf(CollectionSchema),
})

/**
 * A {@link MemberBundle} ⇄ its file: a `collection` Bundle of its resources,
 * in the order it holds them, two-space indented with a trailing newline.
 */
const FileSchema: Schema.Schema<MemberBundle, SnapshotFile.Text> = Schema.transformOrFail(
  MemberBundleTextSchema,
  Schema.typeSchema(MemberBundleSchema),
  {
    strict: true,
    decode: ({ path: [, memberKey], text: { entry = [] } }) =>
      Either.all(
        entry.map(({ resource }, index) =>
          Entry.decodeResourceJson(resource).pipe(
            Either.mapLeft(
              (issue) => new ParseResult.Pointer(['entry', index, 'resource'], resource, issue)
            )
          )
        )
      ).pipe(Either.map((resources) => ({ memberKey, resources }))),
    encode: ({ memberKey, resources }) =>
      Either.all(resources.map((resource) => Entry.encodeResourceJson(resource))).pipe(
        Either.map(
          (resourceJsons) =>
            ({
              _tag: 'Text',
              path: [`${PEOPLE_DIRECTORY}/`, memberKey, '.json'],
              text: {
                resourceType: 'Bundle',
                type: 'collection',
                ...(Arr.isNonEmptyReadonlyArray(resourceJsons) && {
                  entry: Arr.map(resourceJsons, (resource) => ({ resource })),
                }),
              },
            }) as const
        )
      ),
  }
)

export { FileSchema, MemberKeySchema, pathOf, PathSchema }
export type { MemberBundle }
