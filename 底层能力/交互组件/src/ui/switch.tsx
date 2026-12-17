import type { ComponentProps } from "react"
import { Switch as Primitive } from "radix-ui"
import { cn } from "cn"

export type SwitchProps = Omit<ComponentProps<typeof Primitive.Root>, "children"> & {
  size?: "default" | "sm"
}

export function Switch({ size = "default", className, ...props }: SwitchProps) {
  return (
    <Primitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-border transition-colors outline-none",
        "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted dark:data-[state=unchecked]:bg-input/50",
        "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-4 w-7" : "h-5 w-9",
        className
      )}
      {...props}
    >
      <Primitive.Thumb
        className={cn(
          "pointer-events-none rounded-full bg-card shadow-xs transition-transform motion-reduce:transition-none data-[state=checked]:bg-primary-foreground",
          size === "sm"
            ? "size-3 -translate-x-1.5 data-[state=checked]:translate-x-1.5"
            : "size-4 -translate-x-2 data-[state=checked]:translate-x-2"
        )}
      />
    </Primitive.Root>
  )
}
