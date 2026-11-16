import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

// 白瓷开关（DESIGN.md「表单」）：关闭态是暖釉内凹凹槽（--muted 底 + 内凹釉影），
// 开启态换青花蓝 --accent 轨道，圆珠是带顶光的白瓷珠（shadow-porcelain-btn 单次令牌阴影），焦点环用 --ring。
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-input bg-muted",
      "transition-[background-color,border-color] duration-150 ease-out motion-reduce:transition-none",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      "disabled:cursor-not-allowed disabled:border-input/60 disabled:bg-muted/60 disabled:opacity-50",
      "data-[state=checked]:border-accent data-[state=checked]:bg-accent",
      "[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)]",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none block h-4 w-4 rounded-full bg-[hsl(var(--primary-foreground))] shadow-porcelain-btn ring-0",
        "transition-transform duration-150 ease-out motion-reduce:transition-none",
        "data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0"
      )}
    />
  </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
