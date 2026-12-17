import { cloneElement, Fragment, isValidElement, useId, type AriaAttributes, type ReactNode } from "react"
import { Label } from "radix-ui"
import { cn } from "cn"

export interface FormFieldProps {
  label: ReactNode
  htmlFor?: string
  required?: boolean
  hint?: ReactNode
  error?: ReactNode
  extra?: ReactNode
  className?: string
  children: ReactNode
}

export function FormField({ label, htmlFor, required, hint, error, extra, className, children }: FormFieldProps) {
  const uid = useId()
  const field = htmlFor === undefined && isValidElement<AriaAttributes & { id?: string }>(children)
    && children.type !== Fragment ? children : null
  const id = htmlFor ?? (field && (field.props.id || uid)) ?? undefined
  const hintId = hint ? uid + "-hint" : undefined
  const errorId = error ? uid + "-error" : undefined
  const describedBy = [field?.props["aria-describedby"], hintId, errorId].filter(Boolean).join(" ")

  return (
    <div data-slot="form-field" className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <Label.Root className="font-medium" htmlFor={id}>
          {label}{required && <span aria-hidden="true" className="ml-1 text-destructive">*</span>}
        </Label.Root>
        {extra}
      </div>
      {field ? cloneElement(field, {
        id,
        "aria-required": required || field.props["aria-required"],
        "aria-invalid": Boolean(error) || field.props["aria-invalid"],
        "aria-describedby": describedBy || undefined,
      }) : children}
      {hintId && <div id={hintId} className="text-xs text-muted-foreground">{hint}</div>}
      {errorId && <div id={errorId} className="text-xs font-medium text-destructive">{error}</div>}
    </div>
  )
}

export interface FormSectionProps {
  columns?: 1 | 2
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  className?: string
}

export function FormSection({ columns = 2, title, description, children, className }: FormSectionProps) {
  return (
    <section data-slot="form-section" className={cn("min-w-0 space-y-4", className)}>
      {(title || description) && (
        <header className="space-y-1">
          {title && <h3 className="text-sm font-semibold">{title}</h3>}
          {description && <div className="text-sm text-muted-foreground">{description}</div>}
        </header>
      )}
      <div className={cn("grid grid-cols-1 gap-4", columns === 2 && "sm:grid-cols-2")}>{children}</div>
    </section>
  )
}
