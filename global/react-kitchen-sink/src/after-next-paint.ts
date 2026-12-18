/**
 * Resolves once the browser has painted the page as it is when called: in a
 * task queued from the next animation frame.
 *
 * @remarks
 * A frame's animation callbacks run before it paints, and a task they queue
 * runs after it. So DOM committed before the call (React's `flushSync`) is
 * on screen when it resolves, and synchronous work started then runs under
 * it. Awaiting a resolved promise, or `flushSync` alone, does not paint:
 * work started in the same task holds the main thread before the next frame.
 * While the page is hidden no frame comes, so it resolves once it is shown.
 */
const afterNextPaint = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      setTimeout(resolve, 0)
    })
  })

export { afterNextPaint }
