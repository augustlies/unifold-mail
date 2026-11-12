// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BrandLogo } from './BrandLogo'

afterEach(cleanup)

describe('BrandLogo', () => {
  it('渲染带 aria-label="归一" 的 svg', () => {
    const { container } = render(<BrandLogo />)
    const svg = screen.getByRole('img', { name: '归一' })
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg.getAttribute('width')).toBe('28')
    expect(svg.getAttribute('height')).toBe('28')
    expect(container.querySelectorAll('svg')).toHaveLength(1)
  })

  it('size 控制图形边长', () => {
    render(<BrandLogo size={40} />)
    const svg = screen.getByRole('img', { name: '归一' })
    expect(svg.getAttribute('width')).toBe('40')
    expect(svg.getAttribute('height')).toBe('40')
  })

  it('信封盖用 --brand-ink 令牌，其余颜色固定', () => {
    const { container } = render(<BrandLogo />)
    const flap = container.querySelector('path[fill="hsl(var(--brand-ink))"]')
    expect(flap).not.toBeNull()
    expect(container.innerHTML).toContain('#C8643F')
    expect(container.innerHTML).toContain('#9DB394')
    expect(container.innerHTML).toContain('#EAB068')
  })

  it('withWordmark 显示衬线字标「归一」', () => {
    const { container } = render(<BrandLogo withWordmark />)
    const wordmark = Array.from(container.querySelectorAll('span')).find(
      (node) => node.textContent === '归一' && node.className.includes('font-serif'),
    )
    expect(wordmark).toBeDefined()
    expect(wordmark?.className).toContain('font-serif')
  })

  it('默认不带字标', () => {
    const { container } = render(<BrandLogo />)
    expect(container.textContent).toBe('')
  })

  it('多个 logo 的 clipPath id 互不冲突', () => {
    const { container } = render(
      <>
        <BrandLogo />
        <BrandLogo />
      </>,
    )
    const ids = Array.from(container.querySelectorAll('clipPath')).map((node) => node.id)
    expect(ids).toHaveLength(4)
    expect(new Set(ids).size).toBe(4)
  })
})
