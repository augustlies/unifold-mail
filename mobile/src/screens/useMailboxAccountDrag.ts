import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, type LayoutRectangle, type ScrollView } from 'react-native';
import { t } from '../i18n/mobileI18n';
import { MIN_TOUCH_SIZE, space } from '../theme/tokens';

interface Drag {
  id: string;
  target: string;
  delta: number;
}
type ActiveDrag = Drag & { origin: number; pointer: number; scrollStart: number };


/** Home directory drag state; row heights include any expanded folders. */
export function useMailboxAccountDrag(order: string[], move: (id: string, target: string) => boolean) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const positions = useRef(new Map<string, LayoutRectangle>());
  const viewport = useRef({ top: 0, height: 0, offset: 0, content: 0 });
  const orderRef = useRef(order);
  orderRef.current = order;
  const active = useRef<ActiveDrag | null>(null);
  const edgeTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const [drag, setDrag] = useState<Drag | null>(null);

  function stopTimer() {
    if (edgeTimer.current !== undefined) clearInterval(edgeTimer.current);
    edgeTimer.current = undefined;
  }

  function cancel() {
    stopTimer();
    active.current = null;
    setDrag(null);
  }

  useEffect(() => stopTimer, []);
  useEffect(() => {
    if (active.current && !order.includes(active.current.id)) cancel();
  }, [order]);

  function preview(current: ActiveDrag) {
    const metrics = viewport.current;
    current.delta = current.pointer - current.origin + metrics.offset - current.scrollStart;
    const row = positions.current.get(current.id);
    if (!row) return;
    const center = row.y + row.height / 2 + current.delta;
    const ids = orderRef.current;
    const from = ids.indexOf(current.id);
    let target = from;
    for (let i = from + Math.sign(current.delta); i >= 0 && i < ids.length && i !== from; i += Math.sign(current.delta)) {
      const other = positions.current.get(ids[i]!);
      if (!other || (current.delta > 0 ? center < other.y + other.height / 2 : center > other.y + other.height / 2)) break;
      target = i;
    }
    current.target = ids[target] ?? current.id;
    setDrag({ id: current.id, delta: current.delta, target: current.target });
  }

  function start(id: string, pointer: number) {
    if (!positions.current.has(id) || active.current) return;
    const metrics = viewport.current;
    // absoluteY and viewport measurement use the same window coordinate space.
    const current = { id, target: id, delta: 0, origin: pointer, pointer, scrollStart: metrics.offset };
    active.current = current;
    scrollRef.current?.measureInWindow((_x, top, _width, height) => {
      if (active.current === current && height > 0) Object.assign(metrics, { top, height });
    });
    preview(current);
    AccessibilityInfo.announceForAccessibility(t('mobile.home.orderDragging'));
    edgeTimer.current = setInterval(() => {
      if (active.current !== current || current.pointer === current.origin || metrics.height <= 0) return;
      const y = current.pointer - metrics.top;
      const step = y < MIN_TOUCH_SIZE && current.pointer < current.origin ? -space.md
        : y > metrics.height - MIN_TOUCH_SIZE && current.pointer > current.origin ? space.md : 0;
      const next = Math.max(0, Math.min(metrics.content - metrics.height, metrics.offset + step));
      if (step && next !== metrics.offset) {
        metrics.offset = next;
        scrollRef.current?.scrollTo({ y: next, animated: false });
        preview(current);
      }
    }, 32);
  }

  function update(id: string, pointer: number) {
    const current = active.current;
    if (!current || current.id !== id) return;
    current.pointer = pointer;
    preview(current);
  }

  function announceMove(id: string, target: string) {
    if (move(id, target)) AccessibilityInfo.announceForAccessibility(t('mobile.home.orderMoved', {
      position: order.indexOf(target) + 1, total: order.length,
    }));
  }

  function finish(id: string, success: boolean) {
    const current = active.current;
    if (!current || current.id !== id) return;
    cancel();
    if (success && current.target !== id) announceMove(id, current.target);
    else AccessibilityInfo.announceForAccessibility(t('mobile.home.orderEnded'));
  }

  return { drag, scrollRef, viewport, positions, start, update, finish, announceMove };
}
