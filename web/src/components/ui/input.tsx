import * as React from "react"

import { cn } from "@/lib/utils"

// 暖画布输入框（DESIGN.md「表单」）：8px 圆角的奶白输入槽、发丝 --input 边，
// 聚焦浮现 --ring 珊瑚焦点环；占位符用 --faint（对比度 ≥ 4.5:1）。
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-9 min-h-[2.5rem] w-full rounded-md border border-input bg-card px-3 py-1 text-base text-foreground transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-faint md:text-sm",
          "[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)]",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
