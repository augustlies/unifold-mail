"use client"

import * as React from "react"
import * as CheckboxPrimitive from "@radix-ui/react-checkbox"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"

// 白瓷勾选框（DESIGN.md「表单」）：未勾选是温润内凹白瓷小方框（--input 槽边 + 内凹釉影），
// 勾选换青花蓝 --accent 底与反白对勾，焦点环用 --ring；减少动效时只切底色不做过渡。
const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "peer grid h-4 w-4 shrink-0 place-content-center rounded-sm border border-input bg-card text-accent-foreground",
      "transition-[background-color,border-color,color] duration-100 ease-out motion-reduce:transition-none",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      "disabled:cursor-not-allowed disabled:border-input/60 disabled:bg-muted disabled:text-faint",
      "data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground",
      "[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.1)]",
      "data-[state=checked]:[box-shadow:inset_0_1px_0_0_rgb(255_255_255/0.22)]",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator
      className={cn("grid place-content-center text-current")}
    >
      <Check className="h-3 w-3" strokeWidth={3} />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = CheckboxPrimitive.Root.displayName

export { Checkbox }
