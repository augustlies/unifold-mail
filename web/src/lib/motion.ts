/**
 * 白瓷/墨釉动效参数中枢（M8-P01）。
 *
 * 数值权威源：docs/design/porcelain/TOKENS.md 第 3.6 节「动效命题与动效令牌」。
 * 铁律：只动画化 transform 与 opacity，绝不动画化 width/height/top/margin 等触发布局的属性；
 * 每个参数都带 prefers-reduced-motion 降级路径（去掉位移、旋转与流光，保留有意义的明暗反馈）。
 */
import { useReducedMotion } from 'motion/react'
import type { Transition } from 'motion/react'
import { useSyncExternalStore } from 'react'

/** 自信收束的指数缓出曲线（animate.md：不用回弹/弹性曲线当默认）。 */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]

/** 弹窗、抽屉、写信窗与磨砂下拉的弹簧入场。 */
export const SPRING_PANEL: Transition = { type: 'spring', stiffness: 420, damping: 34, mass: 0.85 }
/** 顶部灵动岛胶囊（M8-P05 暂不启用，令牌保留）。 */
export const SPRING_ISLAND: Transition = { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 }
/** 状态筛选/标签页凸起白瓷滑块。 */
export const SPRING_TAB_PILL: Transition = { type: 'spring', stiffness: 460, damping: 36 }

export interface WobbleKeyframes {
  rotate: number[]
  transition: { duration: number; ease: [number, number, number, number] }
}

/** 待批准卡悬停单次极微幅轻晃（峰值 0.45deg，不循环）。 */
export const WOBBLE_APPROVAL: WobbleKeyframes = {
  rotate: [0, -0.45, 0.45, -0.2, 0],
  transition: { duration: 0.32, ease: EASE_OUT_EXPO },
}

/** 主角时刻「批准 · 青花落款」单次釉光掠过时长（秒）。 */
export const SEAL_SWEEP_DURATION = 0.42
/** 釉光掠过的缓动：近乎匀速地横向扫过，不在开头就冲完（与入场用的 EASE_OUT_EXPO 区分）。 */
export const SEAL_SWEEP_EASE: [number, number, number, number] = [0.4, 0, 0.2, 1]
/** 釉光层 translateX 行程（百分比）：-120% → 120%。 */
export const SEAL_SWEEP_TRAVEL = 120

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function canMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
}

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  if (!canMatchMedia()) return () => {}
  const query = window.matchMedia(REDUCED_MOTION_QUERY)
  query.addEventListener?.('change', onStoreChange)
  return () => query.removeEventListener?.('change', onStoreChange)
}

function getReducedMotionSnapshot(): boolean {
  return canMatchMedia() ? window.matchMedia(REDUCED_MOTION_QUERY).matches : false
}

/** 媒体查询兜底：motion 的 useReducedMotion 在 SSR 或旧浏览器可能返回 null。 */
function useMediaReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotionSnapshot, () => false)
}

export interface PorcelainMotion {
  /** 是否走减少动效路径。 */
  reduced: boolean
  panel: Transition
  island: Transition
  tabPill: Transition
  /** 减少动效时为 null：禁止旋转晃动。 */
  wobble: WobbleKeyframes | null
  /** 减少动效时为 null：关闭流光扫描。 */
  sealSweep: { duration: number; ease: [number, number, number, number] } | null
  /** 按钮按下微缩（110ms）。 */
  press: { duration: number; ease: [number, number, number, number] }
  /** 选中瓷砖轻浮起（180ms）。 */
  lift: { duration: number; ease: [number, number, number, number] }
}

const PRESS_EASE: [number, number, number, number] = [0.2, 0, 0, 1]

const REDUCED_PRESETS: PorcelainMotion = {
  reduced: true,
  panel: { duration: 0.12 },
  island: { duration: 0.12 },
  tabPill: { duration: 0 },
  wobble: null,
  sealSweep: null,
  press: { duration: 0.1, ease: PRESS_EASE },
  lift: { duration: 0.01, ease: EASE_OUT_EXPO },
}

const FULL_PRESETS: PorcelainMotion = {
  reduced: false,
  panel: SPRING_PANEL,
  island: SPRING_ISLAND,
  tabPill: SPRING_TAB_PILL,
  wobble: WOBBLE_APPROVAL,
  sealSweep: { duration: SEAL_SWEEP_DURATION, ease: SEAL_SWEEP_EASE },
  press: { duration: 0.11, ease: PRESS_EASE },
  lift: { duration: 0.18, ease: EASE_OUT_EXPO },
}

/** 统一读取减少动效偏好并返回本仓动效令牌；组件一律经此取参数。 */
export function usePorcelainMotion(): PorcelainMotion {
  const prefersReduced = useReducedMotion()
  const mediaReduced = useMediaReducedMotion()
  return Boolean(prefersReduced) || mediaReduced ? REDUCED_PRESETS : FULL_PRESETS
}
