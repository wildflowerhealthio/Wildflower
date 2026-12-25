import {
  answerJson,
  answerStatus,
  dropRequest,
  type StubAnswer,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { describe, expect, it } from 'vite-plus/test'

import { isProcedureStored } from './index.ts'

/** What `isProcedureStored` makes of a server answering the read with `answer`. */
const askedOf = (answer: StubAnswer): Promise<boolean> =>
  stubSmartRuntime({ 'Procedure/p1': answer }).runtime.runSmart(isProcedureStored('p1'))

describe('isProcedureStored', () => {
  it.each([
    ['a stored one', answerJson({ resourceType: 'Procedure', id: 'p1' }), true],
    [
      'one withdrawn since',
      answerJson({ resourceType: 'Procedure', id: 'p1', status: 'entered-in-error' }),
      true,
    ],
    ['one deleted since', answerStatus(410), true],
    ['one it never had', answerStatus(404), false],
  ])('should tell %s', async (_, answer, expected) => {
    expect(await askedOf(answer)).toBe(expected)
  })

  it.each([
    ['refuses', answerStatus(403)],
    ['breaks', answerStatus(500)],
    ['gives no answer', dropRequest],
  ])('should fail, not say it is missing, when the server %s', async (_, answer) => {
    await expect(askedOf(answer)).rejects.toThrow()
  })
})
