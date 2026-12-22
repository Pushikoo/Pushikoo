import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-lg border border-l-[3px] px-3.5 py-2.5 text-left text-[13px] has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-20 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2.5 *:[svg]:row-span-2 *:[svg]:mt-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground border-l-foreground/25 shadow-card",
        warning:
          "border-border/80 border-l-warning bg-warning-subtle/75 text-foreground *:data-[slot=alert-title]:text-warning-subtle-foreground *:data-[slot=alert-description]:text-muted-foreground *:[svg]:text-warning-subtle-foreground dark:border-warning/20 dark:border-l-warning dark:bg-warning-subtle/55",
        info:
          "border-border/80 border-l-info bg-info/6 text-foreground *:data-[slot=alert-title]:text-info *:data-[slot=alert-description]:text-muted-foreground *:[svg]:text-info dark:border-info/20 dark:border-l-info dark:bg-info/10",
        destructive:
          "border-border/80 border-l-destructive bg-destructive/6 text-foreground *:data-[slot=alert-title]:text-destructive *:data-[slot=alert-description]:text-muted-foreground *:[svg]:text-destructive dark:border-destructive/20 dark:border-l-destructive dark:bg-destructive/10",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-xs leading-relaxed text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
        className
      )}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-action"
      className={cn("absolute top-1/2 right-3 -translate-y-1/2", className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, AlertAction }
