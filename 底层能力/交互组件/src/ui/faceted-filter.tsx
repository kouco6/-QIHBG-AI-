// Adapted from ShadcnStore Chronicle, MIT; see ../../third-party/chronicle/source-lock.json
"use client"

import { PlusCircleIcon } from "lucide-react"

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
        <Button variant="outline" size={size} className="border-dashed" aria-label={title}><PlusCircleIcon />
        {title}
        {chosen.length > 0 && (
          <>
            {/* Full height, so the line meets the dashed border top and bottom. */}
            <Separator orientation="vertical" className="mx-1" />
            {chosen.length > 2 ? (
              <Badge variant="secondary" className="rounded-sm px-1 font-normal">
                {chosen.length} 项
              </Badge>
            ) : (
              chosen.map((option) => (
                <Badge key={option.value} variant="secondary" className="rounded-sm px-1 font-normal">
                  {option.label}
                </Badge>
              ))
            )}
          </>
        )}
      </Button></PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          {searchable && <CommandInput placeholder={title} />}
          <CommandList>
            <CommandEmpty>没有匹配项。</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const Icon = option.icon
                return (
                  <CommandItem key={option.value} value={option.label} data-checked={value.includes(option.value)} onSelect={() => toggle(option.value)}>
                    {Icon && <Icon />}
                    {option.label}{option.count !== undefined && <span className="ml-auto text-muted-foreground">{option.count}</span>}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {value.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem onSelect={() => onChange([])} className="justify-center text-center">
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
