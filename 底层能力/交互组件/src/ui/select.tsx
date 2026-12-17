import * as React from "react"
import { Select as Primitive } from "radix-ui"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "cn"

export function Select({
  value, onValueChange, label, options, disabled, className, id, placeholder, fullWidth,
  "aria-invalid": invalid, "aria-describedby": describedBy,
}: {
  id?: string
  placeholder?: string
  fullWidth?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  value: string; onValueChange: (value: string) => void; label: string
  options: { value: string; label: string; disabled?: boolean; className?: string }[]; disabled?: boolean; className?: string
}) {
  return (
    <Primitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <Primitive.Trigger
        data-slot="select-trigger"
        id={id}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={cn(
          "inline-flex h-9 max-w-[45vw] min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-2xs transition-colors outline-none hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 data-[state=open]:border-primary/50 data-[state=open]:ring-3 data-[state=open]:ring-ring/20 disabled:opacity-50 [&>span:first-child]:truncate [&[data-state=open]_.select-chevron]:rotate-180",
          "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
          fullWidth && "w-full max-w-none",
          className,
          options.find(option => option.value === value)?.className
        )}
      >
        <Primitive.Value placeholder={placeholder ?? label} />
        <Primitive.Icon>
          <ChevronDown className="select-chevron size-4 shrink-0 text-muted-foreground transition-transform duration-150" />
        </Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-80 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-lg shadow-foreground/5 duration-150 data-[side=bottom]:slide-in-from-top-1.5 data-[side=top]:slide-in-from-bottom-1.5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
        >
          <Primitive.ScrollUpButton className="py-1 text-center text-xs text-muted-foreground">向上滚动</Primitive.ScrollUpButton>
          <Primitive.Viewport className="p-1.5">
            {options.map(option => (
              <Primitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className={cn(
                  "relative flex cursor-pointer items-center rounded-lg py-2 pr-8 pl-2.5 text-sm transition-colors outline-none data-highlighted:bg-muted/80 data-highlighted:text-foreground data-[state=checked]:font-medium data-[state=checked]:text-primary data-disabled:pointer-events-none data-disabled:opacity-50",
                  option.className
                )}
              >
                <Primitive.ItemText>{option.label}</Primitive.ItemText>
                <Primitive.ItemIndicator className="absolute right-2.5 text-primary">
                  <Check className="size-4" />
                </Primitive.ItemIndicator>
              </Primitive.Item>
            ))}
          </Primitive.Viewport>
          <Primitive.ScrollDownButton className="py-1 text-center text-xs text-muted-foreground">向下滚动</Primitive.ScrollDownButton>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}

export type SelectOption = React.ComponentProps<typeof Select>["options"][number]
