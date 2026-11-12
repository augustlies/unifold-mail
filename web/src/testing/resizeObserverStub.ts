/**
 * 仅供测试：jsdom 没有 ResizeObserver，而 shadcn Checkbox（Radix）渲染隐藏表单输入时
 * 用它量按钮尺寸。这里装一个什么都不做的替身，浏览器里本来就有，不进生产构建。
 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const scope = globalThis as unknown as { ResizeObserver?: unknown }
if (typeof scope.ResizeObserver === 'undefined') {
  scope.ResizeObserver = ResizeObserverStub
}

export {}
