package imapengine

import "context"

// Trim shrinks the cache back under its cap without a download in flight. It is
// the periodic-maintenance entry point (M5-T05b janitor) and deliberately
// delegates to Reserve instead of re-implementing the LRU walk, so the eviction
// order, the orphan .bin sweep and the bookkeeping stay in one place.
//
// Reserving one byte means "make room for a single byte", i.e. evict until the
// used size is at most maxBytes-1, which is exactly "back under the cap". A
// cache that is already under the cap therefore evicts nothing.
func (c *AttachmentCache) Trim(ctx context.Context) error {
	return c.Reserve(ctx, 1)
}
