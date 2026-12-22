import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router-dom";

export const DEFAULT_PAGE_SIZE = 50;
export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

function parsePage(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function parsePageSize(raw: string | null): number {
  const n = Number(raw);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n)
    ? n
    : DEFAULT_PAGE_SIZE;
}

/**
 * Syncs `page` and `size` with URL query params using an optional prefix so
 * multiple tabs on the same page keep independent pagination state while
 * preserving unrelated query parameters.
 */
export function usePaginationParams(prefix = "") {
  const [searchParams, setSearchParams] = useSearchParams();
  const pageKey = prefix ? `${prefix}_page` : "page";
  const sizeKey = prefix ? `${prefix}_size` : "size";

  const page = parsePage(searchParams.get(pageKey));
  const pageSize = parsePageSize(searchParams.get(sizeKey));

  const setPage = useCallback(
    (nextPage: number, replace = false) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const safe = Math.max(1, Math.floor(nextPage));
          if (safe === 1) {
            next.delete(pageKey);
          } else {
            next.set(pageKey, String(safe));
          }
          return next;
        },
        { replace },
      );
    },
    [pageKey, setSearchParams],
  );

  const setPageSize = useCallback(
    (nextSize: number) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextSize === DEFAULT_PAGE_SIZE) {
            next.delete(sizeKey);
          } else {
            next.set(sizeKey, String(nextSize));
          }
          next.delete(pageKey);
          return next;
        },
        { replace: true },
      );
    },
    [pageKey, sizeKey, setSearchParams],
  );

  const resetPage = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has(pageKey)) return prev;
        const next = new URLSearchParams(prev);
        next.delete(pageKey);
        return next;
      },
      { replace: true },
    );
  }, [pageKey, setSearchParams]);

  return {
    page,
    pageSize,
    limit: pageSize,
    offset: (page - 1) * pageSize,
    setPage,
    setPageSize,
    resetPage,
  };
}

/**
 * Steps back to the last valid page when the current page becomes empty while
 * `total > 0` (for example after filtering/deleting/pruning).
 */
export function useClampPage(
  page: number,
  pageSize: number,
  total: number | undefined,
  enabled: boolean,
  onClamp: (nextPage: number, replace: boolean) => void,
) {
  useEffect(() => {
    if (!enabled || total === undefined || total <= 0) return;
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    if (page > maxPage) {
      onClamp(maxPage, true);
    }
  }, [enabled, onClamp, page, pageSize, total]);
}
