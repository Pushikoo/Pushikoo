import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "relative flex size-7 shrink-0 items-center justify-center rounded-[26%] bg-gradient-to-br from-primary via-primary to-[color-mix(in_oklch,var(--primary),oklch(0.32_0.09_200)_28%)] text-primary-foreground shadow-[0_1px_2px_0_rgb(0_0_0/0.16),0_1px_0_0_rgb(255_255_255/0.22)_inset]",
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="size-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.12)]">
        <path
          d="M20 51V15"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <path
          d="M30 14.5 L46 24.4 a2.6 2.6 0 0 1 0 4.4 L30 38.7 Z"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
