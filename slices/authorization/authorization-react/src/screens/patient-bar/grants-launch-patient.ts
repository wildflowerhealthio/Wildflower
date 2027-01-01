/**
 * Whether `scopes` hold `launch/patient`, which asks for a patient in the
 * token's launch context and confines nothing to them.
 */
const grantsLaunchPatient = (scopes: {
  readonly known: readonly { readonly name: string }[]
}): boolean => scopes.known.some((known) => known.name === 'launch/patient')

export { grantsLaunchPatient }
