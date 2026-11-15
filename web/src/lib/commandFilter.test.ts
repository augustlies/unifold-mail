import { describe, expect, it } from 'vitest'
import { containsFilter } from './commandFilter'

describe('containsFilter', () => {
  it('keeps only items whose value contains the search', () => {
    expect(containsFilter('DeepSeek deepseek', 'deep')).toBe(1)
    expect(containsFilter('Deep Infra deepinfra', 'deep')).toBe(1)
    for (const v of ['BytePlus ModelArk byteplus-modelark', 'ModelScope modelscope', 'OpenCode opencode', 'Poolside poolside']) {
      expect(containsFilter(v, 'deep')).toBe(0)
    }
  })
  it('is case-insensitive, needs every word, and reads keywords', () => {
    expect(containsFilter('DeepSeek deepseek', 'DEEP')).toBe(1)
    expect(containsFilter('DeepSeek deep-seek', 'deep seek')).toBe(1)
    expect(containsFilter('DeepSeek deepseek', 'deep infra')).toBe(0)
    expect(containsFilter('Foo', 'bar', ['Bar baz'])).toBe(1)
    expect(containsFilter('anything', '   ')).toBe(1)
  })
})
