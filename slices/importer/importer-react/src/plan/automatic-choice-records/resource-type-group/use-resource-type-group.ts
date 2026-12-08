/**
 * A resource type group's logic: how many rows it shows, whether its fold is
 * open, its existing-record picker, its menu, and what it shows.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  RecordChoice,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import type { MenuItem } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type RefObject, useMemo, useRef, useState } from 'react'

import type { ExistingPickerProps } from '../../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../../existing-picker/use-existing-record-picking.ts'
import { useImportActions } from '../../import-actions-context.ts'
import { DONT_ADD_ANY_LABEL, RESET_TO_SUGGESTED_LABEL } from '../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordsContent from '../automatic-choice-records-content.ts'
import * as ResourceTypeGroupContent from './resource-type-group-content.ts'

/** A file set's group's menu: its label and its items, each setting every record of the group. */
interface GroupMenu {
  readonly label: string
  readonly items: readonly MenuItem[]
}

/** What {@link useResourceTypeGroup} gives the group. */
interface ResourceTypeGroup {
  readonly content: ResourceTypeGroupContent.Type
  /** `None` outside a file set's section. */
  readonly menu: Option.Option<GroupMenu>
  /** The group's heading, which takes focus when the picker closes and the row that opened it is no longer shown. */
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  /** Open the existing-record picker for the record under `key`: the same function on every render. */
  readonly openPicker: (key: RecordKey.Type) => void
  /** What the picker shows and does while it is open; `None` while it is closed. */
  readonly picking: Option.Option<ExistingPickerProps>
  readonly handleShowMore: () => void
  readonly handleToggleFold: () => void
}

/**
 * The state and content of `group`, in the section tagged `sectionTag`.
 *
 * @remarks
 * How many listed rows are shown and whether the fold is open are the
 * group's own state, so they survive a choice. The group holds which of its
 * records the existing-record picker is open for
 * (`useExistingRecordPicking`). Its menu sets every record of the group,
 * folded ones included.
 *
 * @param now - The instant a person's name in use is judged at
 * @param plan - The plan under review, which the existing-record picker shows a merge's differences in
 * @param sectionTag - Which section the group is in
 * @param group - The group
 */
const useResourceTypeGroup = (
  now: DateTime.DateTime,
  plan: ImportPlan.Type,
  sectionTag: AutomaticChoiceRecordsContent.Section['_tag'],
  group: AutomaticChoiceRecordsContent.Group
): ResourceTypeGroup => {
  const { makeChoice, resetChoices } = useImportActions()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { openPicker, picking } = useExistingRecordPicking(
    headingRef,
    now,
    plan,
    ResourceTypeGroupContent.entriesOf(group)
  )
  const [shown, setShown] = useState(ResourceTypeGroupContent.FIRST_PAGE_SIZE)
  const [isUnfolded, setUnfolded] = useState(false)
  const content = useMemo(
    () => ResourceTypeGroupContent.of({ group, sectionTag, shown, isUnfolded }),
    [group, sectionTag, shown, isUnfolded]
  )
  const keys = ResourceTypeGroupContent.keysOf(group)
  const menu = Option.map(content.menu, ({ label, createAll }): GroupMenu => ({
    label,
    items: [
      {
        id: 'create-all',
        label: createAll,
        onSelect: () => {
          makeChoice(keys, RecordChoice.SaveAsNewRecord())
        },
      },
      {
        id: 'reset',
        label: RESET_TO_SUGGESTED_LABEL,
        onSelect: () => {
          resetChoices(keys)
        },
      },
      {
        id: 'dont-add-any',
        label: DONT_ADD_ANY_LABEL,
        destructive: true,
        onSelect: () => {
          makeChoice(keys, RecordChoice.DontAdd())
        },
      },
    ],
  }))
  return {
    content,
    menu,
    headingRef,
    openPicker,
    picking,
    handleShowMore: () => {
      setShown((previous) => previous + ResourceTypeGroupContent.PAGE_SIZE)
    },
    handleToggleFold: () => {
      setUnfolded((previous) => !previous)
    },
  }
}

export { useResourceTypeGroup }
