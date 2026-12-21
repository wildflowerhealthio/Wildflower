/** The labels a control can show in one place, for {@link widestLabel}. */
interface WidestLabelArgs {
  /** Every label the control shows as words alone: "Show", "Hide". */
  readonly labels: readonly string[]
  /** The label it shows after an `InlineSpinner` while busy: "Importing…". */
  readonly busyLabel?: string
}

/** What {@link widestLabel} puts on a control, for its stylesheet to read. */
interface WidestLabelProps {
  /** Every label of words alone, one to a line. */
  readonly 'data-widest-labels': string
  /** The busy label, absent from a control that has none. */
  readonly 'data-widest-busy-label': string | undefined
}

/**
 * The props that hold a control at the width of the widest label it can
 * show, to spread onto it, so it keeps its width as its label changes in
 * place and what sits beside it stays put. The control's stylesheet lays
 * every label out, unseen and unread, in a `::before` of no height, so the
 * control gains no element and its children are the shown label alone.
 *
 * @remarks
 * Give every label the control can show, without judging which is widest:
 * that is the font's and the language's to say. A label with a count is
 * given once per wording, the plural at {@link widestCountUpTo} the most it
 * can count.
 *
 * @example
 * ```tsx
 * <button {...widestLabel({ labels: ['Import'], busyLabel: 'Importing…' })}>
 *   {isImporting ? <><InlineSpinner />Importing…</> : 'Import'}
 * </button>
 * ```
 */
const widestLabel = ({ labels, busyLabel }: WidestLabelArgs): WidestLabelProps => ({
  'data-widest-labels': labels.join('\n'),
  'data-widest-busy-label': busyLabel,
})

/**
 * The widest count a label counting up to `most` can show: as many digits
 * as `most`, each an 8. 888 for 240, 8 for 0.
 *
 * @remarks
 * Any digit would do: a control with {@link widestLabel} sets its digits
 * tabular, so each is as wide as an 8.
 */
const widestCountUpTo = (most: number): number => Number('8'.repeat(String(most).length))

export { widestCountUpTo, widestLabel }
export type { WidestLabelArgs, WidestLabelProps }
