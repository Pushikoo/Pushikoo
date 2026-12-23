import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Debounces a search input value while deferring updates during IME composition.
 */
export function useDebouncedSearch(
  initialValue: string,
  delayMs = 300,
  onCommit?: (value: string) => void,
) {
  const [inputValue, setInputValue] = useState(initialValue);
  const [debouncedValue, setDebouncedValue] = useState(initialValue);
  const composingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const scheduleCommit = useCallback(
    (next: string) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setDebouncedValue(next);
        onCommitRef.current?.(next);
      }, delayMs);
    },
    [delayMs],
  );

  useEffect(() => {
    setInputValue(initialValue);
    setDebouncedValue(initialValue);
  }, [initialValue]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleChange = useCallback(
    (next: string) => {
      setInputValue(next);
      if (!composingRef.current) {
        scheduleCommit(next);
      }
    },
    [scheduleCommit],
  );

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleCompositionEnd = useCallback(
    (finalValue: string) => {
      composingRef.current = false;
      setInputValue(finalValue);
      scheduleCommit(finalValue);
    },
    [scheduleCommit],
  );

  const reset = useCallback((value = "") => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    composingRef.current = false;
    setInputValue(value);
    setDebouncedValue(value);
    onCommitRef.current?.(value);
  }, []);

  return {
    inputValue,
    debouncedValue,
    handleChange,
    handleCompositionStart,
    handleCompositionEnd,
    reset,
  };
}
