import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PAGE_SIZE_OPTIONS } from "@/hooks/usePaginationParams";
import { cn } from "@/lib/utils";

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  disabled?: boolean;
  className?: string;
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
  className,
}: PaginationBarProps) {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);
  const showPager = total > pageSize;

  const sizeItems = PAGE_SIZE_OPTIONS.map((size) => ({
    value: String(size),
    label: t("pagination.perPage", { count: size }),
  }));

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground",
        className,
      )}
    >
      <span className="tabular-nums">
        {total === 0
          ? t("pagination.emptyTotal")
          : t("pagination.rangeTotal", { start, end, total })}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          items={sizeItems}
          value={String(pageSize)}
          onValueChange={(v) => {
            const parsed = Number(v);
            if (!Number.isNaN(parsed)) onPageSizeChange(parsed);
          }}
          disabled={disabled}
        >
          <SelectTrigger
            size="sm"
            className="h-7 w-28 rounded-md bg-card text-xs"
            aria-label={t("pagination.pageSizeLabel")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {sizeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {showPager && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled || safePage <= 1}
              onClick={() => onPageChange(safePage - 1)}
            >
              <ChevronLeft data-icon="inline-start" />
              {t("common.prev")}
            </Button>
            <span className="px-1.5 font-mono text-[11px] text-foreground tabular-nums">
              {safePage} / {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled || safePage >= totalPages}
              onClick={() => onPageChange(safePage + 1)}
            >
              {t("common.next")}
              <ChevronRight data-icon="inline-end" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
