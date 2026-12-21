import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { IdSchema } from '../data-types/base/primitives.ts'
import * as ETag from './e-tag.ts'

describe('ETag', () => {
  it('should read back the version id a weak entity tag was made from', () => {
    fc.assert(
      fc.property(Arbitrary.make(IdSchema), (versionId) => {
        expect(ETag.intoVersionId(ETag.fromVersionId(versionId))).toEqual(Option.some(versionId))
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('should read the version id of a strong entity tag', () => {
    expect(ETag.intoVersionId('"3"')).toEqual(Option.some('3'))
  })

  it.each(['3', 'W/3', 'W/""', '', 'w/"3"'])(
    'should read no version id from %j',
    (written: string) => {
      expect(ETag.intoVersionId(written)).toEqual(Option.none())
    }
  )
})
