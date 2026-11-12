import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

// shadcn/ui 约定的 class 合并：clsx 处理条件 class，tailwind-merge 让后写的同类工具类覆盖前者。
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
