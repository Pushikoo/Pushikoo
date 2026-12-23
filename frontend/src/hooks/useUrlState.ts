import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Reads and updates a single string URL query parameter with `replace` semantics.
 * Removes the query param when set to `defaultValue` or empty string.
 */
export function useUrlState(
  key: string,
  defaultValue: string,
  options?: { resetParams?: string[] },
): [string, (next: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const value = searchParams.get(key) ?? defaultValue;
  const resetParams = options?.resetParams;

  const setValue = useCallback(
    (next: string) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (!next || next === defaultValue) {
            params.delete(key);
          } else {
            params.set(key, next);
          }
          if (resetParams) {
            for (const rp of resetParams) {
              params.delete(rp);
            }
          }
          return params;
        },
        { replace: true },
      );
    },
    [key, defaultValue, resetParams, setSearchParams],
  );

  return [value, setValue];
}
