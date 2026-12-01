// GL-01：Glisse 加载时往 <head> 前插一张 <style id="glisse-styles">（内联在它的 JS 里）。
// 这里把那段 CSS 从已安装的 glisse 包里取出来逐条检查：全局只有 --lg-* 变量、.lg-* 类、lg-* 动画与 @property --lg-*，
// 不改任何元素的默认外观，所以默认皮肤与 Kiroween 不会被它污染（即使切过 glass 再切回去，它已加载）。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const bundle = fs.readFileSync(path.resolve(HERE, '../../../node_modules/glisse/dist/index.js'), 'utf8')

/** 取 `var styles_default = "...";` 里的 CSS 字符串（JSON 字面量）。 */
function injectedCss(): string {
  const m = /var styles_default = ("(?:[^"\\]|\\.)*");/.exec(bundle)
  expect(m, '找不到 glisse 内联样式').not.toBeNull()
  return (JSON.parse(m?.[1] ?? '""') as string).replace(/\/\*[\s\S]*?\*\//g, '')
}

interface Rule { prelude: string; body: string }

/** 很小的 CSS 拆分器：返回所有带声明的规则（at 规则只往里递归，不当成规则）。 */
function rules(source: string, out: Rule[] = []): Rule[] {
  let i = 0
  while (i < source.length) {
    const open = source.indexOf('{', i)
    if (open < 0) break
    const prelude = source.slice(i, open).replace(/^[\s;}]+/, '').trim()
    let depth = 1
    let j = open + 1
    while (j < source.length && depth > 0) {
      if (source[j] === '{') depth += 1
      else if (source[j] === '}') depth -= 1
      j += 1
    }
    const body = source.slice(open + 1, j - 1)
    if (/^@(media|supports|layer|container)\b/.test(prelude)) rules(body, out)
    else out.push({ prelude, body })
    i = j
  }
  return out
}

/** 按顶层逗号拆选择器列表（括号里的逗号不拆）。 */
function selectors(prelude: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let k = 0; k < prelude.length; k += 1) {
    const ch = prelude[k]
    if (ch === '(') depth += 1
    else if (ch === ')') depth -= 1
    else if (ch === ',' && depth === 0) {
      parts.push(prelude.slice(start, k).trim())
      start = k + 1
    }
  }
  parts.push(prelude.slice(start).trim())
  return parts
}

/** 只声明 --lg-* 变量的全局主题块可以挂在这三种根选择器上。 */
const THEME_ROOTS = new Set([':where(:root,[data-theme=light])', ':where([data-theme=dark])', ':where(:root:not([data-theme=light]))'])
const normalize = (selector: string) => selector.replace(/["'\s]/g, '')

describe('Glisse 注入的全局样式不污染其他皮肤', () => {
  const all = rules(injectedCss())

  it('解析到了规则', () => {
    expect(all.length).toBeGreaterThan(100)
  })

  it('每条普通规则都落在 .lg-* 类上，或是只写 --lg-* 变量的主题根块', () => {
    const offenders: string[] = []
    for (const { prelude, body } of all) {
      if (prelude.startsWith('@keyframes')) {
        expect(prelude).toMatch(/^@keyframes lg-/)
        continue
      }
      if (prelude.startsWith('@property')) {
        expect(prelude).toMatch(/^@property --lg-/)
        continue
      }
      if (/^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/.test(prelude)) continue
      for (const selector of selectors(prelude)) {
        if (THEME_ROOTS.has(normalize(selector))) {
          const props = [...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1] ?? '')
          if (!props.every((p) => p.startsWith('--lg-'))) offenders.push(`${selector} 声明了非 --lg-* 属性`)
        } else if (!/\.lg-[\w-]/.test(selector)) {
          offenders.push(selector)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('样式表只插一次、插在 <head> 最前面（应用自己的 CSS 在后面，同特异性时应用赢）', () => {
    expect(bundle).toContain('const id = "glisse-styles";')
    expect(bundle).toContain('document.head.prepend(style);')
  })
})
