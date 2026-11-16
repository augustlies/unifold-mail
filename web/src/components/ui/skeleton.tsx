import { cn } from "@/lib/utils"

// 加载骨架（DESIGN.md「空状态与加载」）：暖象牙浅釉柔和明暗呼吸，深色自动落墨釉暗槽，
// 不用冷灰闪白；减少动效时静止成一块浅釉，不做闪烁。
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "animate-[pulse_2.4s_cubic-bezier(0.4,0,0.6,1)_infinite] rounded-md bg-muted/85 motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}

export { Skeleton }
