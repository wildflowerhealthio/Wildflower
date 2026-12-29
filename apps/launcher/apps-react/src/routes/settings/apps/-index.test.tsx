import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// `index.tsx` calls `createFileRoute(...)` at import and its rows render
// TanStack `<Link>`s; stub both so the body renders without a `RouterProvider`.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children }: { to?: string; children?: ReactNode }) => <a href={to}>{children}</a>,
  }
})

import { AppsListBody } from './index.tsx'

describe('<AppsListBody>', () => {
  afterEach(() => {
    cleanup()
  })

  test('links to Browse apps', () => {
    render(<AppsListBody apps={[]} />)

    expect(screen.getByRole('link', { name: /Browse apps/ }).getAttribute('href')).toBe(
      '/settings/apps/browse'
    )
  })
})
