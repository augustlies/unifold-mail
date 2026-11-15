// containsFilter is the cmdk `filter` for search boxes: every word of the
// search must appear as a substring of the item's value or keywords
// (case-insensitive). cmdk's default fuzzy score lets "deep" match
// "BytePlus ModelArk" (letters scattered in order), which reads as "not
// filtering" to users.
export function containsFilter(value: string, search: string, keywords?: string[]): number {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 1
  const haystack = [value, ...(keywords ?? [])].join(' ').toLowerCase()
  return words.every((w) => haystack.includes(w)) ? 1 : 0
}
