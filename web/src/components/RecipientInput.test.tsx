// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecipientInput, isValidEmail, splitRecipientText } from './RecipientInput'

afterEach(cleanup)

/** 受控包装：模拟 ComposeModal 里 value/onChange 的真实用法。 */
function Controlled({ initial = [] as string[], onChange }: { initial?: string[]; onChange?: (next: string[]) => void }) {
  const [value, setValue] = useState<string[]>(initial)
  return (
    <RecipientInput
      label="收件人"
      placeholder="输入邮箱后回车"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
    />
  )
}

/** 输入框的 placeholder 只在没有标签时显示，因此按 role 定位。 */
function input(): HTMLInputElement {
  return screen.getByRole('textbox') as HTMLInputElement
}

function chips(): string[] {
  return screen.queryAllByTestId('recipient-chip').map((chip) => chip.textContent?.replace('×', '').trim() ?? '')
}

describe('RecipientInput 邮箱格式与文本拆分纯函数', () => {
  it('isValidEmail 接受常见邮箱并拒绝缺域名、含空格与空串', () => {
    expect(isValidEmail('me@163.com')).toBe(true)
    expect(isValidEmail(' first.last@school.edu.cn ')).toBe(true)
    expect(isValidEmail('me@localhost')).toBe(false)
    expect(isValidEmail('me@@163.com')).toBe(false)
    expect(isValidEmail('me @163.com')).toBe(false)
    expect(isValidEmail('')).toBe(false)
  })

  it('splitRecipientText 按逗号、分号、空白与换行拆分并丢弃空项', () => {
    expect(splitRecipientText('a@x.com, b@x.com;c@x.com\nd@x.com')).toEqual([
      'a@x.com', 'b@x.com', 'c@x.com', 'd@x.com',
    ])
    expect(splitRecipientText('  , ; ')).toEqual([])
  })
})

describe('RecipientInput 标签生成与删除', () => {
  it('回车、逗号、失焦三种方式都能生成标签', () => {
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />)

    fireEvent.change(input(), { target: { value: 'a@x.com' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(chips()).toEqual(['a@x.com'])

    fireEvent.change(input(), { target: { value: 'b@x.com' } })
    fireEvent.keyDown(input(), { key: ',' })
    expect(chips()).toEqual(['a@x.com', 'b@x.com'])

    fireEvent.change(input(), { target: { value: 'c@x.com' } })
    fireEvent.blur(input())
    expect(chips()).toEqual(['a@x.com', 'b@x.com', 'c@x.com'])
    expect(onChange).toHaveBeenLastCalledWith(['a@x.com', 'b@x.com', 'c@x.com'])
    // 生成标签后输入框被清空
    expect(input().value).toBe('')
  })

  it('一次粘贴多个地址会拆成多个标签', () => {
    render(<Controlled />)
    fireEvent.change(input(), { target: { value: 'a@x.com, b@x.com' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(chips()).toEqual(['a@x.com', 'b@x.com'])
  })

  it('非法邮箱被标红且不进入 value', () => {
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />)

    fireEvent.change(input(), { target: { value: 'not-an-email' } })
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(chips()).toEqual([])
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('not-an-email')
    expect(input().getAttribute('aria-invalid')).toBe('true')
  })

  it('重复邮箱自动去重并提示', () => {
    const onChange = vi.fn()
    render(<Controlled initial={['a@x.com']} onChange={onChange} />)

    fireEvent.change(input(), { target: { value: 'A@X.com' } })
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(chips()).toEqual(['a@x.com'])
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('重复')
  })

  it('Backspace 删除最后一个标签，点击 × 删除指定标签', () => {
    const onChange = vi.fn()
    render(<Controlled initial={['a@x.com', 'b@x.com', 'c@x.com']} onChange={onChange} />)

    fireEvent.keyDown(input(), { key: 'Backspace' })
    expect(chips()).toEqual(['a@x.com', 'b@x.com'])
    expect(onChange).toHaveBeenLastCalledWith(['a@x.com', 'b@x.com'])

    fireEvent.click(screen.getByLabelText('移除 a@x.com'))
    expect(chips()).toEqual(['b@x.com'])
    expect(onChange).toHaveBeenLastCalledWith(['b@x.com'])
  })

  it('× 删除按钮点击区域至少 24×24（h-6 w-6），图标仍 12px', () => {
    render(<Controlled initial={['a@x.com']} />)
    const remove = screen.getByLabelText('移除 a@x.com')
    expect(remove.className).toContain('h-6')
    expect(remove.className).toContain('w-6')
    expect(remove.querySelector('svg')?.getAttribute('class')).toContain('h-3 w-3')
  })

  it('输入框有内容时 Backspace 只删字符不删标签', () => {
    render(<Controlled initial={['a@x.com']} />)
    fireEvent.change(input(), { target: { value: 'b' } })
    fireEvent.keyDown(input(), { key: 'Backspace' })
    expect(chips()).toEqual(['a@x.com'])
  })
})

describe('RecipientInput 受控同步与外部校验', () => {
  it('受控 value 变化会同步渲染，onChange 回传完整列表', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <RecipientInput label="抄送" value={['a@x.com']} onChange={onChange} />,
    )
    expect(chips()).toEqual(['a@x.com'])

    rerender(<RecipientInput label="抄送" value={['a@x.com', 'b@x.com']} onChange={onChange} />)
    expect(chips()).toEqual(['a@x.com', 'b@x.com'])

    fireEvent.click(screen.getByLabelText('移除 b@x.com'))
    expect(onChange).toHaveBeenCalledWith(['a@x.com'])
  })

  it('外部 invalid 时展示错误文案并标记 aria-invalid', () => {
    render(
      <RecipientInput
        label="密送"
        value={[]}
        onChange={() => {}}
        invalid
        errorMessage="请至少填写一位收件人"
      />,
    )
    expect(screen.getByRole('alert').textContent).toBe('请至少填写一位收件人')
    expect(screen.getByLabelText('密送').getAttribute('aria-invalid')).toBe('true')
  })

  it('disabled 时输入框与删除按钮不可用', () => {
    render(<RecipientInput label="收件人" value={['a@x.com']} onChange={() => {}} disabled />)
    expect((screen.getByLabelText('收件人') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('移除 a@x.com') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('RecipientInput 联系人建议下拉', () => {
  const contacts = [
    { name: 'Alice', address: 'alice@example.org' },
    { name: '', address: 'alan@example.com' },
    { name: 'Already', address: 'already@example.com' },
  ]

  function SuggestControlled({ suggest, onChange }: { suggest: (q: string) => Promise<typeof contacts>; onChange?: (n: string[]) => void }) {
    const [value, setValue] = useState<string[]>(['already@example.com'])
    return (
      <RecipientInput
        label="收件人"
        value={value}
        suggest={suggest}
        onChange={(next) => {
          setValue(next)
          onChange?.(next)
        }}
      />
    )
  }

  async function typeAndWait(text: string) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
  }

  afterEach(() => vi.useRealTimers())

  it('输入后防抖 200ms 才请求，列出「名字 <地址>」并排除已选地址', async () => {
    vi.useFakeTimers()
    const suggest = vi.fn().mockResolvedValue(contacts)
    render(<SuggestControlled suggest={suggest} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'a' } })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'al' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(199)
    })
    expect(suggest).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(suggest).toHaveBeenCalledWith('al')
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Alice <alice@example.org>', 'alan@example.com'])
    expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('true')
  })

  it('方向键上下选，回车选中成为标签', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<SuggestControlled suggest={vi.fn().mockResolvedValue(contacts)} onChange={onChange} />)
    await typeAndWait('al')
    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true')
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]!.id)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(['already@example.com', 'alice@example.org'])
    expect(screen.queryByRole('listbox')).toBeNull()
    expect((input as HTMLInputElement).value).toBe('')
  })

  it('Tab 也能选中当前建议；Escape 关闭下拉', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<SuggestControlled suggest={vi.fn().mockResolvedValue(contacts)} onChange={onChange} />)
    await typeAndWait('al')
    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()

    await typeAndWait('ala')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Tab' })
    expect(onChange).toHaveBeenLastCalledWith(['already@example.com', 'alan@example.com'])
  })

  it('没有高亮项时回车按原样提交输入文字', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<SuggestControlled suggest={vi.fn().mockResolvedValue(contacts)} onChange={onChange} />)
    await typeAndWait('new@example.org')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(['already@example.com', 'new@example.org'])
  })

  it('鼠标点建议同样选中', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<SuggestControlled suggest={vi.fn().mockResolvedValue(contacts)} onChange={onChange} />)
    await typeAndWait('al')
    fireEvent.mouseDown(screen.getByText('alan@example.com'))
    expect(onChange).toHaveBeenLastCalledWith(['already@example.com', 'alan@example.com'])
  })

  it('聚焦空输入框立即调 suggest(\'\') 显示最近联系人，已填地址不重复，Esc 关闭', async () => {
    const suggest = vi.fn().mockResolvedValue(contacts)
    render(<SuggestControlled suggest={suggest} />)
    const box = screen.getByRole('combobox')
    await act(async () => {
      fireEvent.focus(box)
    })
    expect(suggest).toHaveBeenCalledWith('')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Alice <alice@example.org>', 'alan@example.com'])
    expect(box.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()

    await act(async () => {
      fireEvent.blur(box)
      fireEvent.focus(box)
    })
    expect(suggest).toHaveBeenCalledTimes(2)
    fireEvent.blur(box)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('聚焦后的最近联系人请求晚于失焦返回时丢弃；已有输入时聚焦不调 suggest(\'\')', async () => {
    let resolve: (list: typeof contacts) => void = () => {}
    const suggest = vi.fn(() => new Promise<typeof contacts>((r) => { resolve = r }))
    render(<SuggestControlled suggest={suggest} />)
    const box = screen.getByRole('combobox')
    fireEvent.focus(box)
    fireEvent.blur(box)
    await act(async () => resolve(contacts))
    expect(screen.queryByRole('listbox')).toBeNull()

    vi.useFakeTimers()
    fireEvent.change(box, { target: { value: 'zz' } })
    suggest.mockClear()
    fireEvent.focus(box)
    expect(suggest).not.toHaveBeenCalledWith('')
  })

  it('不传 suggest 时仍是普通文本框，不出现下拉', () => {
    render(<Controlled />)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(input().getAttribute('aria-expanded')).toBeNull()
  })
})
