// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LabelChip, LabelSection } from './LabelSection'

afterEach(() => {
  cleanup()
})

describe('LabelSection', () => {
  it('renders empty state description without calling any API', () => {
    render(<LabelSection />)
    expect(screen.getByRole('heading', { name: '标签' })).toBeTruthy()
    expect(screen.getByText('标签功能还没开放，以后可以给邮件打标签分类')).toBeTruthy()
  })
})

describe('LabelChip', () => {
  it('renders label name and optional color dot', () => {
    const { container } = render(<LabelChip name="重要" color="#2E2963" />)
    expect(screen.getByText('重要')).toBeTruthy()
    const dot = container.querySelector('span[style]') as HTMLElement | null
    expect(dot).not.toBeNull()
    expect(dot?.style.backgroundColor).toBe('rgb(46, 41, 99)')
  })
})
