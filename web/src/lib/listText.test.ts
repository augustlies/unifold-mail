// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { joinDisplayList } from './listText'

afterEach(() => {
  setLocalePreference('zh-CN')
})

describe('joinDisplayList', () => {
  it('joins with 、 in Chinese', () => {
    setLocalePreference('zh-CN')
    expect(joinDisplayList(['a@x.example', 'b@x.example'])).toBe('a@x.example、b@x.example')
  })

  it('joins with ", " in English', () => {
    setLocalePreference('en-US')
    expect(joinDisplayList(['a@x.example', 'b@x.example'])).toBe('a@x.example, b@x.example')
  })

  it('returns an empty string for an empty list', () => {
    setLocalePreference('en-US')
    expect(joinDisplayList([])).toBe('')
  })
})
