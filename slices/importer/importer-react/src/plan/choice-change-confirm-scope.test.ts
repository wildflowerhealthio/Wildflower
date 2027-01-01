import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ChoiceChangeConfirmScope, makeConfirmScope } from './choice-change-confirm-scope.ts'
import { incomingRecordOf, tyraWire } from './plan.test-helpers.ts'

/** The key of Tyra's record from the file named `fileName`. */
const keyFrom = (fileName: string): RecordKey.Type =>
  RecordKeyed.keyOf(incomingRecordOf(tyraWire(), 'Tyra Banks', fileName))

const lab = keyFrom('lab.har')
const clinic = keyFrom('clinic.har')
const pharmacy = keyFrom('pharmacy.har')

/** What an answer that ticks `onePerson` asks about before it removes the edits of `editsRemoved`. */
const scopeOfAnswer = (
  onePerson: readonly RecordKey.Type[],
  editsRemoved: readonly RecordKey.Type[]
): Option.Option<ChoiceChangeConfirmScope> =>
  makeConfirmScope(
    ReviewMachine.Event.SamePersonQuestionAnswered({
      key: lab,
      answer: { onePerson, editOfCombined: Option.none() },
    }),
    editsRemoved
  )

describe('makeConfirmScope: a same-person question answered', () => {
  it('should ask about the records the answer combines only while every edit removed is of one of them, and ask nothing when none is removed', () => {
    expect({
      ofCombined: scopeOfAnswer([lab, clinic], [clinic]),
      ofRecordLeftOut: scopeOfAnswer([lab, clinic], [clinic, pharmacy]),
      ofOneTickedAlone: scopeOfAnswer([lab], [lab]),
      noneRemoved: scopeOfAnswer([lab, clinic], []),
    }).toEqual({
      ofCombined: Option.some(ChoiceChangeConfirmScope.SamePersonAnswer({ editsRemoved: 1 })),
      ofRecordLeftOut: Option.some(
        ChoiceChangeConfirmScope.RecordsAndLaterRecords({ editsRemoved: 2 })
      ),
      ofOneTickedAlone: Option.some(
        ChoiceChangeConfirmScope.RecordsAndLaterRecords({ editsRemoved: 1 })
      ),
      noneRemoved: Option.none(),
    })
  })
})
