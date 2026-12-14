// Adapted from ShadcnStore Chronicle, MIT; see ../../third-party/chronicle/source-lock.json
"use client"

import { CheckIcon, ChevronDownIcon, PlusCircleIcon } from "lucide-react"
import { cn } from "cn"

import { Badge } from "./badge"
import { Button } from "./button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "./command"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { Separator } from "./separator"

export interface FacetOption {
  value: string
  label: string
  count?: number
  icon?: React.ComponentType
}

/**
 * A toolbar filter with several values: "Payment: Paid, Authorized". The
 * button shows what is chosen, so the active filters read at a glance.
 */
export function FacetedFilter({
  title,
  options,
  value: suppliedValue,
  selected,
  onChange,
  searchable = options.length > 7,
  size = "sm",
}: {
  title: string
  options: FacetOption[]
  value?: string[]
  selected?: string[]
  onChange: (value: string[]) => void
  searchable?: boolean
  size?: "sm" | "default"
}) {
  const value = suppliedValue ?? selected ?? []
  const chosen = options.filter((option) => value.includes(option.value))
  const toggle = (option: string) => onChange(value.includes(option) ? value.filter((entry) => entry !== option) : [...value, option])

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size={size}
          aria-label={title}
          className={cn(
            "bg-card shadow-2xs transition-colors",
            chosen.length > 0
              ? "border-primary/45 bg-primary/5 hover:border-primary/60 hover:bg-primary/10"
              : "border-border/90 hover:border-border hover:bg-muted/60"
          )}
        >
          <PlusCircleIcon className={cn("size-3.5 transition-colors", chosen.length > 0 ? "text-primary" : "text-muted-foreground")} />
          <span>{title}</span>
          {chosen.length > 0 && (
            <>
              <Separator orientation="vertical" className="mx-0.5 h-3.5 bg-border" />
              {chosen.length > 2 ? (
                <Badge variant="default" className="rounded-md border-transparent bg-primary/12 px-1.5 py-0 text-xs font-medium text-primary">
                  {chosen.length} 项
                </Badge>
              ) : (
                chosen.map((option) => (
                  <Badge key={option.value} variant="default" className="rounded-md border-transparent bg-primary/12 px-1.5 py-0 text-xs font-medium text-primary">
                    {option.label}
                  </Badge>
                ))
              )}
            </>
          )}
          <ChevronDownIcon className="ml-0.5 size-3.5 text-muted-foreground/75 transition-transform duration-150 group-aria-expanded/button:rotate-180" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          "overflow-hidden p-0",
          searchable ? "w-56" : "w-max min-w-44 max-w-64"
        )}
      >
        <Command className="rounded-none! bg-transparent p-0">
          {searchable ? (
            <CommandInput placeholder={`搜索${title}…`} />
          ) : (
            <div className="flex items-center justify-between gap-4 border-b border-border/60 bg-muted/25 px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">{title}</span>
              {value.length > 0 ? (
                <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[11px] leading-none font-medium text-primary tabular-nums">
                  已选 {value.length}
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground/75">可多选</span>
              )}
            </div>
          )}
          <CommandList className="p-1.5">
            <CommandEmpty className="py-5 text-center text-xs text-muted-foreground">没有匹配项</CommandEmpty>
            <CommandGroup className="p-0 [&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:gap-0.5">
              {options.map((option) => {
                const Icon = option.icon
                const isSelected = value.includes(option.value)
                return (
                  <CommandItem
                    key={option.value}
                    value={option.label}
                    hideCheck
                    data-checked={isSelected}
                    onSelect={() => toggle(option.value)}
                    className={cn(
                      "gap-2.5 rounded-lg px-2.5 py-2 text-sm",
                      isSelected && "bg-primary/5 font-medium text-foreground data-selected:bg-primary/10"
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                          : "border-input bg-card group-data-selected/command-item:border-primary/50"
                      )}
                    >
                      {isSelected && <CheckIcon className="size-3 stroke-[2.75]" />}
                    </span>
                    {Icon && <Icon />}
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {option.count !== undefined && (
                      <span
                        className={cn(
                          "ml-auto shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums transition-colors",
                          isSelected
                            ? "bg-primary/12 font-medium text-primary"
                            : "bg-muted/75 text-muted-foreground"
                        )}
                      >
                        {option.count}
                      </span>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {value.length > 0 && (
              <>
                <CommandSeparator className="-mx-1.5 my-1.5 bg-border/60" />
                <CommandGroup className="p-0">
                  <CommandItem
                    hideCheck
                    onSelect={() => onChange([])}
                    className="justify-center rounded-lg py-1.5 text-center text-xs font-medium text-muted-foreground data-selected:bg-destructive/10 data-selected:text-destructive"
                  >
                    清除筛选
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
