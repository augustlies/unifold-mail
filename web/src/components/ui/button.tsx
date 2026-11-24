import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// 暖画布按钮（DESIGN.md「按钮」）：珊瑚实底只给当前区域唯一确认动作，
// 其余操作走奶白奶底 + 发丝线次级按钮。高度 40px 由 min-height 落地（旧 h-9 类名保留，
// 避免既有排版断言重排）；按下 scale(0.985) 110ms，减少动效时只保留明暗反馈。
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[transform,background-color,color,box-shadow] duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.985] motion-reduce:active:scale-100 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-cobalt hover:bg-primary-hover active:bg-primary-active disabled:bg-primary-disabled disabled:text-primary-disabled-foreground disabled:shadow-none",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:bg-destructive-soft disabled:text-destructive disabled:shadow-none",
        outline:
          "border border-input bg-card text-foreground shadow-porcelain-btn hover:bg-muted hover:text-foreground disabled:border-input/60 disabled:bg-muted disabled:text-faint disabled:shadow-none",
        // DESIGN.md 把 outline 与 secondary 定为同一种「白瓷厚边次级按钮」，两者刻意保持同款。
        secondary:
          "border border-input bg-card text-foreground shadow-porcelain-btn hover:bg-muted hover:text-foreground disabled:border-input/60 disabled:bg-muted disabled:text-faint disabled:shadow-none",
        ghost: "hover:bg-muted hover:text-foreground disabled:text-faint",
        link: "text-primary underline-offset-4 hover:underline disabled:text-faint",
      },
      // 胶囊按钮复用（审批卡「批准/驳回」、复制按钮等），默认仍是 8px 控件圆角。
      shape: {
        default: "",
        pill: "rounded-full",
      },
      size: {
        // 40px 控件：min-height 兜住 height，按钮与输入框在同一行时基线一致。
        default: "h-9 min-h-[2.5rem] px-5 py-2",
        sm: "h-8 min-h-8 rounded-md px-3 text-xs",
        lg: "h-10 px-7",
        icon: "h-9 min-h-[2.5rem] w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, shape, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        data-slot="button"
        data-variant={variant ?? "default"}
        className={cn(buttonVariants({ variant, size, shape, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
