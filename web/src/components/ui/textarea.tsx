import * as React from "react"

import { cn } from "@/lib/utils"

// 与 Input 同系的内凹白瓷槽（DESIGN.md「表单」）：10px 圆角、--input 槽边、
// 聚焦 --ring 青花焦点环、占位符 --faint。
const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[60px] w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground transition-colors placeholder:text-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-faint md:text-sm",
        "[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)]",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
