import DOMPurify from 'dompurify'
import { Bold, Eraser, Italic, Link2, List, ListOrdered, Quote, Underline, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { t } from '../appI18n'
import { Button } from './ui/button'
import { Input } from './ui/input'

export interface RichTextEditorProps {
  /** 初始正文 HTML（只在挂载时写入一次，之后编辑区自己管理内容）。 */
  initialHtml?: string
  /** 内容变动时回调：html 为编辑区 innerHTML，text 为 innerText。 */
  onChange?: (value: { html: string; text: string }) => void
  /** 编辑区的无障碍名称。 */
  label: string
  disabled?: boolean
}

/** 粘贴 HTML 的白名单：只留排版标签与链接，图片、脚本、事件属性、样式一律去掉。 */
const ALLOWED_TAGS = ['p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'blockquote', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'pre', 'code']
const PURIFY = { ALLOWED_TAGS, ALLOWED_ATTR: ['href'], ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i }

/** 链接只许 http / https / mailto。 */
export function isAllowedLink(raw: string): boolean {
  const value = raw.trim()
  if (!/^(https?:\/\/|mailto:)/i.test(value)) return false
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

type ToolId = 'bold' | 'italic' | 'underline' | 'insertUnorderedList' | 'insertOrderedList' | 'quote' | 'link' | 'clear'
const TOOLS: Array<[ToolId, LucideIcon, string]> = [
  ['bold', Bold, 'bold'], ['italic', Italic, 'italic'], ['underline', Underline, 'underline'],
  ['insertUnorderedList', List, 'bulletList'], ['insertOrderedList', ListOrdered, 'orderedList'],
  ['quote', Quote, 'quote'], ['link', Link2, 'link'], ['clear', Eraser, 'clearFormat'],
]
const TAG_OF: Partial<Record<ToolId, string>> = { quote: 'BLOCKQUOTE', link: 'A' } // 按选区所在标签判断按下状态

/**
 * `document.execCommand` 已标注为过时，但各浏览器仍支持，够写信用；
 * 不存在（如 jsdom）或执行失败时回 false，由调用方手动插入 DOM。
 */
function exec(command: string, value?: string): boolean {
  try { return typeof document.execCommand === 'function' && document.execCommand(command, false, value) } catch { return false }
}
function queryState(command: string): boolean {
  try { return typeof document.queryCommandState === 'function' && document.queryCommandState(command) } catch { return false }
}

/** 富文本正文编辑：contentEditable + 工具栏，不引入任何编辑器依赖。 */
export function RichTextEditor({ initialHtml = '', onChange, label, disabled = false }: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const savedRange = useRef<Range | null>(null)
  const [pressed, setPressed] = useState<Partial<Record<ToolId, boolean>>>({})
  const [focusIndex, setFocusIndex] = useState(0)
  const [link, setLink] = useState<{ value: string; error: boolean } | null>(null)

  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = DOMPurify.sanitize(initialHtml, PURIFY)
    // 只在挂载时写入初始内容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 当前选区（仅限编辑区内）。 */
  function currentRange(): Range | null {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || !editorRef.current) return null
    const range = selection.getRangeAt(0)
    return editorRef.current.contains(range.commonAncestorContainer) ? range : null
  }

  function inside(tag: string): boolean {
    for (let node = currentRange()?.commonAncestorContainer ?? null; node && node !== editorRef.current; node = node.parentNode) {
      if (node.nodeName === tag) return true
    }
    return false
  }

  function emit() {
    const editor = editorRef.current
    if (!editor) return
    onChange?.({ html: editor.innerHTML, text: editor.innerText ?? editor.textContent ?? '' })
    refreshState()
  }

  function refreshState() {
    const next: Partial<Record<ToolId, boolean>> = {}
    for (const [id] of TOOLS) if (id !== 'clear') next[id] = TAG_OF[id] ? inside(TAG_OF[id]) : queryState(id)
    setPressed(next)
  }

  /** 把安全片段插到选区（无选区时追加到末尾）。 */
  function insertNodes(fragment: DocumentFragment) {
    const range = currentRange()
    if (!range) {
      editorRef.current?.appendChild(fragment)
      return
    }
    range.deleteContents()
    range.insertNode(fragment)
    range.collapse(false)
  }

  /** 粘贴只取纯文本，或经 DOMPurify 白名单清洗后的 HTML。 */
  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault()
    const html = event.clipboardData.getData('text/html')
    const text = event.clipboardData.getData('text/plain')
    if (html) {
      if (!exec('insertHTML', DOMPurify.sanitize(html, PURIFY))) {
        insertNodes(DOMPurify.sanitize(html, { ...PURIFY, RETURN_DOM_FRAGMENT: true }) as DocumentFragment)
      }
    } else if (text && !exec('insertText', text)) {
      const fragment = document.createDocumentFragment()
      fragment.appendChild(document.createTextNode(text))
      insertNodes(fragment)
    }
    emit()
  }

  function runTool(id: ToolId) {
    if (disabled) return
    if (id === 'link') {
      savedRange.current = currentRange()?.cloneRange() ?? null
      setLink({ value: '', error: false })
      return
    }
    editorRef.current?.focus()
    if (id === 'quote') exec('formatBlock', inside('BLOCKQUOTE') ? 'p' : 'blockquote')
    else if (id === 'clear') {
      exec('removeFormat')
      exec('unlink')
    } else exec(id)
    emit()
  }

  function applyLink() {
    const url = link?.value.trim() ?? ''
    if (!isAllowedLink(url)) {
      setLink({ value: link?.value ?? '', error: true })
      return
    }
    editorRef.current?.focus()
    const range = savedRange.current
    const selection = window.getSelection()
    if (range && selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
    if (!exec('createLink', url)) {
      const anchor = document.createElement('a')
      anchor.href = url
      if (range && !range.collapsed) anchor.appendChild(range.extractContents())
      else anchor.textContent = url
      const fragment = document.createDocumentFragment()
      fragment.appendChild(anchor)
      insertNodes(fragment)
    }
    setLink(null)
    emit()
  }

  /** 工具栏只占一个 Tab 停靠点，左右方向键与 Home/End 在按钮间移动。 */
  function handleToolbarKey(event: KeyboardEvent<HTMLDivElement>) {
    const last = TOOLS.length - 1
    const map: Record<string, number> = {
      ArrowRight: focusIndex === last ? 0 : focusIndex + 1, ArrowLeft: focusIndex === 0 ? last : focusIndex - 1, Home: 0, End: last,
    }
    const next = map[event.key]
    if (next === undefined) return
    event.preventDefault()
    setFocusIndex(next)
    toolbarRef.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={toolbarRef} role="toolbar" aria-label={t('compose.toolbar.label')} onKeyDown={handleToolbarKey}
        className="flex flex-wrap items-center gap-1 border-b border-border/70 bg-muted/40 px-1 py-1.5">
        {TOOLS.map(([id, Icon, key], index) => (
          <Button key={id} type="button" variant="ghost" size="icon"
            aria-label={t(`compose.toolbar.${key}`)} title={t(`compose.toolbar.${key}`)}
            aria-pressed={id === 'clear' ? undefined : Boolean(pressed[id])} aria-disabled={disabled || undefined}
            tabIndex={index === focusIndex ? 0 : -1}
            onMouseDown={(event) => event.preventDefault()} onFocus={() => setFocusIndex(index)} onClick={() => runTool(id)}
            className="h-8 w-8 rounded-md text-muted-foreground hover:bg-porcelain-raised hover:text-foreground aria-pressed:bg-porcelain-raised aria-pressed:text-foreground aria-pressed:shadow-porcelain-btn">
            <Icon aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
          </Button>
        ))}
      </div>

      {link ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 bg-muted/40 px-2 py-2 text-sm">
          <Input type="url" autoFocus placeholder="https://" aria-label={t('compose.toolbar.linkPrompt')}
            value={link.value} aria-invalid={link.error}
            onChange={(event) => setLink({ value: event.target.value, error: false })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                applyLink()
              } else if (event.key === 'Escape') setLink(null)
            }}
            className="h-8 w-auto min-w-[12rem] flex-1" />
          <Button type="button" size="sm" variant="secondary" onClick={applyLink}>{t('compose.toolbar.linkApply')}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setLink(null)}>{t('compose.toolbar.linkCancel')}</Button>
          {link.error ? <p role="alert" className="w-full text-xs text-destructive">{t('compose.toolbar.linkInvalid')}</p> : null}
        </div>
      ) : null}

      <div ref={editorRef} role="textbox" aria-multiline="true" aria-label={label} aria-disabled={disabled || undefined}
        contentEditable={!disabled} suppressContentEditableWarning
        onInput={emit} onPaste={handlePaste} onKeyUp={refreshState} onMouseUp={refreshState}
        className="min-h-[200px] flex-1 overflow-y-auto bg-porcelain-reading px-3 py-4 text-[15px] leading-[26px] text-foreground focus-visible:outline-none [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6" />
    </div>
  )
}
