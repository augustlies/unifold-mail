// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MAIL_SELECTION,
  readMailSelectionFromUrl,
  setMailSelection,
  useMailSelection,
} from './useMailSelection'

describe('useMailSelection', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    setMailSelection(DEFAULT_MAIL_SELECTION)
  })

  it('readMailSelectionFromUrl 默认回落到全部收件箱', () => {
    expect(readMailSelectionFromUrl('')).toEqual({
      accountId: 'all',
      folderRole: 'inbox',
      folderId: '',
    })
    expect(readMailSelectionFromUrl('?box=acc-1&role=sent&fid=f-sent')).toEqual({
      accountId: 'acc-1',
      folderRole: 'sent',
      folderId: 'f-sent',
    })
  })

  it('更新选中状态时用 replaceState 同步地址栏，默认全部收件箱时保持地址干净', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    const { result } = renderHook(() => useMailSelection())

    expect(result.current[0]).toEqual(DEFAULT_MAIL_SELECTION)

    act(() => {
      result.current[1]({ accountId: 'acc-1', folderRole: 'sent', folderId: 'f-sent' })
    })
    expect(result.current[0]).toEqual({ accountId: 'acc-1', folderRole: 'sent', folderId: 'f-sent' })
    expect(window.location.search).toBe('?box=acc-1&role=sent&fid=f-sent')
    expect(replaceSpy).toHaveBeenCalled()

    act(() => {
      result.current[1](DEFAULT_MAIL_SELECTION)
    })
    expect(window.location.search).toBe('')
    replaceSpy.mockRestore()
  })

  it('从地址栏参数恢复初始选中状态', () => {
    window.history.replaceState({}, '', '/?box=acc-2&role=drafts&fid=f-drafts')
    const { result } = renderHook(() => useMailSelection())
    expect(result.current[0]).toEqual({
      accountId: 'acc-2',
      folderRole: 'drafts',
      folderId: 'f-drafts',
    })
  })
})
