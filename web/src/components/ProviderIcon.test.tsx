// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProviderIcon, providerForEmail } from './ProviderIcon'

afterEach(cleanup)

describe('providerForEmail', () => {
  it.each([
    ['lin.xiao@gmail.com', 'gmail'],
    ['lin.xiao@googlemail.com', 'gmail'],
    ['linxiao@qq.com', 'qq'],
    ['linxiao@vip.qq.com', 'qq'],
    ['linxiao@foxmail.com', 'qq'],
    ['lin.xiao@163.com', '163'],
    ['lin.xiao@vip.163.com', '163'],
    ['lin.xiao@126.com', '126'],
    ['lin.xiao@yeah.net', 'yeah'],
    ['linxiao@seu.edu.cn', 'edu'],
    ['linxiao@x.edu.cn', 'edu'],
    ['linxiao@mit.edu', 'edu'],
  ] as const)('%s → %s', (email, expected) => {
    expect(providerForEmail(email)).toBe(expected)
  })

  it('域名不区分大小写', () => {
    expect(providerForEmail('Lin.Xiao@GMAIL.COM')).toBe('gmail')
    expect(providerForEmail('linxiao@SEU.EDU.CN')).toBe('edu')
    expect(providerForEmail('linxiao@VIP.163.com')).toBe('163')
  })

  it('未知域名、缺域名与空串回 null', () => {
    expect(providerForEmail('lin.xiao@example.com')).toBeNull()
    expect(providerForEmail('lin.xiao@notedu.com')).toBeNull()
    expect(providerForEmail('lin.xiao@edu.cn.example.com')).toBeNull()
    expect(providerForEmail('lin.xiao')).toBeNull()
    expect(providerForEmail('lin.xiao@')).toBeNull()
    expect(providerForEmail('')).toBeNull()
  })

  it('原型链属性名当域名时回 null，不读继承属性', () => {
    for (const domain of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(providerForEmail(`a@${domain}`)).toBeNull()
      expect(providerForEmail(`a@${domain.toUpperCase()}`)).toBeNull()
    }
  })
})

describe('ProviderIcon 原型链域名回退', () => {
  it.each(['constructor', '__proto__', 'toString'])('a@%s 回退首字母头像，title 为域名', (domain) => {
    const { container } = render(<ProviderIcon email={`a@${domain}`} />)
    expect(container.querySelector('svg')).toBeNull()
    const tile = container.querySelector('span')
    expect(tile?.getAttribute('title')).toBe(domain)
    expect(tile?.textContent).toBe('A')
  })
})

describe('ProviderIcon', () => {
  it('已知服务商渲染内联 svg，带品牌名 title', () => {
    const { container } = render(<ProviderIcon email="lin.xiao@gmail.com" />)
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('span')?.getAttribute('title')).toBe('Gmail')
    // 不外链、不用位图
    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toContain('http')
  })

  it.each([
    [24, 16],
    [28, 18],
    [32, 20],
  ] as const)('size=%i 时外框 %ipx、图形 %ipx', (size, glyph) => {
    const { container } = render(<ProviderIcon email="linxiao@qq.com" size={size} />)
    const tile = container.querySelector('span')
    expect(tile?.style.width).toBe(`${size}px`)
    expect(tile?.style.height).toBe(`${size}px`)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('width')).toBe(String(glyph))
    expect(svg?.getAttribute('height')).toBe(String(glyph))
  })

  it('默认 28px（图形 18px）', () => {
    const { container } = render(<ProviderIcon email="lin.xiao@163.com" />)
    expect(container.querySelector('span')?.style.width).toBe('28px')
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('18')
  })

  it('网易系按品牌写字：163 / 126 / yeah', () => {
    const { container: c163 } = render(<ProviderIcon email="a@163.com" />)
    expect(c163.querySelector('text')?.textContent).toBe('163')
    cleanup()
    const { container: c126 } = render(<ProviderIcon email="a@126.com" />)
    expect(c126.querySelector('text')?.textContent).toBe('126')
    cleanup()
    const { container: cyeah } = render(<ProviderIcon email="a@yeah.net" />)
    expect(cyeah.querySelector('text')?.textContent).toBe('yeah')
  })

  it('校园邮箱渲染盾牌图形', () => {
    const { container } = render(<ProviderIcon email="linxiao@seu.edu.cn" />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('span')?.getAttribute('title')).toBe('校园邮箱')
  })

  it('未知域名回退首字母头像，title 为域名', () => {
    const { container } = render(<ProviderIcon email="lin.xiao@example.com" />)
    expect(container.querySelector('svg')).toBeNull()
    const tile = container.querySelector('span')
    expect(tile?.getAttribute('title')).toBe('example.com')
    expect(tile?.textContent).toBe('L')
    expect(tile?.getAttribute('data-avatar')).toBe('initial')
  })

  it('已知服务商图标不带首字母头像标记', () => {
    const { container } = render(<ProviderIcon email="lin.xiao@gmail.com" />)
    expect(container.querySelector('span')?.hasAttribute('data-avatar')).toBe(false)
  })

  it('首字母取地址首字符并大写，中文原样', () => {
    const { container } = render(<ProviderIcon email="zhang@example.org" />)
    expect(container.querySelector('span')?.textContent).toBe('Z')
    cleanup()
    const { container: cn } = render(<ProviderIcon email="张三@example.org" />)
    expect(cn.querySelector('span')?.textContent).toBe('张')
  })

  it('外框用 --logo-tile 圆底与 1px --border 内描边', () => {
    const { container } = render(<ProviderIcon email="lin.xiao@gmail.com" />)
    const cls = container.querySelector('span')?.className ?? ''
    expect(cls).toContain('rounded-full')
    expect(cls).toContain('bg-logo-tile')
    expect(cls).toContain('ring-1')
    expect(cls).toContain('ring-inset')
    expect(cls).toContain('ring-border')
  })
})
