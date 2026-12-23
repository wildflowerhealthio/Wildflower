import { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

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

  it('should keep the source’s questions, frozen, without freezing their Options', () => {
    const question = DiagnosticQuestion.answerable(
      DiagnosticQuestion.make({
        id: 'sample/responses',
        asks: 'How many responses?',
        tells: 'The responses.',
        expecting: { only: [DiagnosticQuestion.YES] },
      }),
      (responses: readonly SourceDescriptor.ResponseResources<unknown>[]) =>
        DiagnosticQuestion.countYesOrNo(responses, () => true)
    )

    const source = SourceDescriptor.make<unknown>({
      name: 'sample',
      display,
      responseKinds: [SimpleResponseKind],
      questions: [question],
    })

    // A question holds `Option`s, which are shared and must stay unfrozen.
    expect([
      source.questions,
      source.questions.map(Object.isFrozen),
      Object.isFrozen(question.expectation),
    ]).toEqual([[question], [true], false])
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
