import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as HttpResponseKind from './http-response-kind.ts'
import * as SourceDescriptor from './source-descriptor.ts'
import { SimpleResponseKind } from './test-helpers.ts'

const display = { title: 'Sample', description: 'A sample source.' }

describe('SourceDescriptor.make', () => {
  it('should keep the merge a source gives, by reference', () => {
    const mergeResources: SourceDescriptor.ResourceMerge<unknown> = (_earlier, later) => later

    const source = SourceDescriptor.make<unknown>({
      name: 'sample',
      display,
      responseKinds: [SimpleResponseKind],
      mergeResources,
      questions: [],
    })

    expect(source.mergeResources).toBe(mergeResources)
  })

  it('should leave the merge absent for a source that gives none', () => {
    const source = SourceDescriptor.make<unknown>({
      name: 'sample',
      display,
      responseKinds: [SimpleResponseKind],
      questions: [],
    })

    expect(source).not.toHaveProperty('mergeResources')
  })

  it('should keep the source’s questions, without freezing their Options or its kinds’', () => {
    const question = DecodeDiagnosticQuestion.answerable(
      DecodeDiagnosticQuestion.make({
        id: 'sample/responses',
        asks: 'How many responses?',
        tells: 'The responses.',
        expecting: { only: [DecodeDiagnosticQuestion.YES] },
      }),
      (responses: readonly SourceDescriptor.ResponseResources<unknown>[]) =>
        DecodeDiagnosticQuestion.countYesOrNo(responses, () => true)
    )
    const bodyQuestion = DecodeDiagnosticQuestion.answerable(
      DecodeDiagnosticQuestion.make({
        id: 'sample/bodies',
        asks: 'How many bodies?',
        tells: 'The bodies.',
        expecting: { only: [DecodeDiagnosticQuestion.YES] },
      }),
      (json: unknown) => DecodeDiagnosticQuestion.countYesOrNo([json], () => true)
    )

    const source = SourceDescriptor.make<unknown>({
      name: 'sample',
      display,
      responseKinds: [
        HttpResponseKind.make({ ...SimpleResponseKind, bodyQuestions: [bodyQuestion] }),
      ],
      questions: [question],
    })

    // A question holds `Option`s, which are shared and must stay unfrozen.
    expect([
      source.questions,
      Object.isFrozen(question.expectation),
      Object.isFrozen(bodyQuestion.expectation),
    ]).toEqual([[question], false, false])
  })
})

describe('SourceDescriptor.findByKindName', () => {
  const sourceOf = (name: string): SourceDescriptor.SourceDescriptor<unknown> =>
    SourceDescriptor.make<unknown>({ name, display, responseKinds: [], questions: [] })
  const people = SourceDescriptor.make<unknown>({
    name: 'people',
    display,
    responseKinds: [SimpleResponseKind],
    questions: [],
  })

  it('should find the source whose kinds hold the named kind', () => {
    expect(
      SourceDescriptor.findByKindName([sourceOf('empty'), people], 'SimpleResponseKind')
    ).toEqual(Option.some(people))
  })

  it('should find none for a kind no source holds', () => {
    expect(SourceDescriptor.findByKindName([people], 'AnotherResponseKind')).toEqual(Option.none())
  })
})
