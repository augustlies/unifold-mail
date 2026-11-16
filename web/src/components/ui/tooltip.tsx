"use client"

import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

const TooltipProvider = TooltipPrimitive.Provider

const Tooltip = TooltipPrimitive.Root

const TooltipTrigger = TooltipPrimitive.Trigger

// 白瓷提示浮片（DESIGN.md「层级与阴影」）：浅色是墨玉小片（--foreground 底 + --background 字），
// 墨釉主题自动反成白瓷片；柔和暖灰落影带偏移与模糊，不用零偏移彩色光晕。
const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-50 max-w-[18rem] overflow-hidden rounded-md bg-foreground px-2.5 py-1.5 text-xs font-medium leading-snug text-background",
        "[box-shadow:0_6px_16px_-6px_rgb(var(--porcelain-shadow-rgb)/0.45),0_1px_3px_0_rgb(var(--porcelain-shadow-rgb)/0.18)]",
        "animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 data-[state=open]:[animation-duration:150ms] data-[state=closed]:[animation-duration:100ms] motion-reduce:animate-none origin-[--radix-tooltip-content-transform-origin]",
        className
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
))
TooltipContent.displayName = TooltipPrimitive.Content.displayName

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
