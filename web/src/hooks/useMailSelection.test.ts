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

  it('智能分类之间连续切换每次都通知并更新 URL cat 参数', () => {
    const { result } = renderHook(() => useMailSelection())

    act(() => {
      result.current[1]({ accountId: 'all', folderRole: '', folderId: '', category: 'important' })
    })
    expect(result.current[0]).toEqual({
      accountId: 'all',
      folderRole: '',
      folderId: '',
      category: 'important',
    })
    expect(window.location.search).toBe('?box=all&role=&cat=important')

    act(() => {
      result.current[1]({ accountId: 'all', folderRole: '', folderId: '', category: 'promo' })
    })
    expect(result.current[0]).toEqual({
      accountId: 'all',
      folderRole: '',
      folderId: '',
      category: 'promo',
    })
    expect(window.location.search).toBe('?box=all&role=&cat=promo')

    act(() => {
      result.current[1]({ accountId: 'all', folderRole: '', folderId: '', category: 'billing' })
    })
    expect(result.current[0]).toEqual({
      accountId: 'all',
      folderRole: '',
      folderId: '',
      category: 'billing',
    })
    expect(window.location.search).toBe('?box=all&role=&cat=billing')

    act(() => {
      result.current[1]({ accountId: 'all', folderRole: 'sent', folderId: '' })
    })
    expect(result.current[0]).toEqual({
      accountId: 'all',
      folderRole: 'sent',
      folderId: '',
    })
    expect(window.location.search).toBe('?box=all&role=sent')

    act(() => {
      result.current[1](DEFAULT_MAIL_SELECTION)
    })
    expect(window.location.search).toBe('')
  })

  it('readMailSelectionFromUrl 保留合法 cat（含 otp/other）并忽略非法 cat', () => {
    expect(readMailSelectionFromUrl('?box=all&role=&cat=promo')).toEqual({
      accountId: 'all',
      folderRole: '',
      folderId: '',
      category: 'promo',
    })
    expect(readMailSelectionFromUrl('?box=all&role=&cat=other')).toEqual({
      accountId: 'all',
      folderRole: '',
      folderId: '',
      category: 'other',
    })
    expect(readMailSelectionFromUrl('?box=acc-1&role=inbox&fid=f-1&cat=otp')).toEqual({
      accountId: 'acc-1',
      folderRole: 'inbox',
      folderId: 'f-1',
      category: 'otp',
    })
    expect(readMailSelectionFromUrl('?cat=invalid')).toEqual({
      accountId: 'all',
      folderRole: 'inbox',
      folderId: '',
    })
  })
})
