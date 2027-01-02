/**
 * Colour scheme type: the two values `data-color-scheme` can take. The
 * stylesheet keys its dark palette solely off
 * `:root[data-color-scheme='dark']`, so this attribute is the single
 * trigger for it. Until it is written, `prefers-color-scheme` picks the page
 * canvas alone, so a page load doesn't flash the light one.
 */
type ColorScheme = 'light' | 'dark'

/**
 * Write a colour scheme onto the document root as the authoritative
 * `data-color-scheme` attribute. The stylesheet keys its dark palette solely
 * off `:root[data-color-scheme='dark']`, so this attribute is the single
 * trigger for it.
 *
 * Both runtimes funnel through here: the embedded WebView relays the device
 * scheme over the Navigation bridge (WKWebView reports `light` for
 * `loadHTMLString` content regardless of device appearance, so it can't read
 * `prefers-color-scheme` itself), and the plain web build derives it from
 * `prefers-color-scheme` via {@link addOsColorSchemeListener}.
 */
const applyColorScheme = (scheme: ColorScheme): void => {
  document.documentElement.dataset.colorScheme = scheme
}

/**
 * Mirror the browser's OS colour preference onto the document root as the
 * authoritative `data-color-scheme` attribute, and keep it in sync as the
 * preference changes.
 *
 * The stylesheet keys its dark palette solely off
 * `:root[data-color-scheme='dark']`; `prefers-color-scheme` picks only the
 * page canvas, and only until this runs. The plain web build therefore has to
 * translate the OS media query into the attribute itself, which is what this
 * does: `matchMedia('(prefers-color-scheme: dark)')` gives the current
 * preference and fires on change. The embedded WebView never calls this — its
 * host relays the real scheme over the Navigation bridge instead (WKWebView
 * reports `light` for `loadHTMLString` content regardless of device
 * appearance), so the two paths converge on the same attribute writer.
 *
 * Returns an unsubscribe function that removes the change listener.
 */
const addOsColorSchemeListener = (): (() => void) => {
  const query = window.matchMedia('(prefers-color-scheme: dark)')
  const apply = (): void => {
    applyColorScheme(query.matches ? 'dark' : 'light')
  }
  apply()
  query.addEventListener('change', apply)
  return () => {
    query.removeEventListener('change', apply)
  }
}

export { addOsColorSchemeListener, applyColorScheme }
export type { ColorScheme }
