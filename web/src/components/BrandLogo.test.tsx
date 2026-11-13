// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BrandLogo } from './BrandLogo'

afterEach(cleanup)

describe('BrandLogo', () => {
  it('withWordmark 时渲染 lockup-horizontal，深色版带 dark:block 且高度至少 24', () => {
    const { container } = render(<BrandLogo withWordmark size={16} />)
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs).toHaveLength(2)

    const light = screen.getByRole('img', { name: '归一 Unifold' })
    expect(light.getAttribute('src')).toBe('/brand/lockup-horizontal.svg')
    expect(light.getAttribute('height')).toBe('24')
    expect(light.className).toContain('dark:hidden')

    const dark = imgs.find((img) => img.getAttribute('src') === '/brand/lockup-horizontal-ondark.svg')
    expect(dark).toBeDefined()
    expect(dark?.className).toContain('dark:block')
    expect(dark?.getAttribute('aria-hidden')).toBe('true')
    expect(dark?.getAttribute('height')).toBe('24')
  })

  it('size=20 不带字时使用 favicon.svg 简化版', () => {
    const { container } = render(<BrandLogo size={20} />)
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs).toHaveLength(1)
    const img = screen.getByRole('img', { name: '归一 Unifold' })
    expect(img.getAttribute('src')).toBe('/brand/favicon.svg')
    expect(img.getAttribute('width')).toBe('20')
    expect(img.getAttribute('height')).toBe('20')
  })

  it('size=40 不带字时使用 mark-color.svg 与 mark-ondark.svg', () => {
    const { container } = render(<BrandLogo size={40} />)
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs).toHaveLength(2)

    const light = screen.getByRole('img', { name: '归一 Unifold' })
    expect(light.getAttribute('src')).toBe('/brand/mark-color.svg')
    expect(light.getAttribute('width')).toBe('40')
    expect(light.className).toContain('dark:hidden')

    const dark = imgs.find((img) => img.getAttribute('src') === '/brand/mark-ondark.svg')
    expect(dark).toBeDefined()
    expect(dark?.className).toContain('dark:block')
    expect(dark?.getAttribute('aria-hidden')).toBe('true')
  })
})
