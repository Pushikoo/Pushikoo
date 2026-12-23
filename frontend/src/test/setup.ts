import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}

if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "language", {
    value: "zh-CN",
    configurable: true,
  });
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  // jsdom lacks PointerEvent; Base UI Switch dispatches synthetic pointer clicks
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

if (typeof window !== "undefined" && typeof globalThis.Request === "function") {
  // Data routers build a Request with jsdom's AbortSignal, which Node's undici
  // Request rejects. Drop the signal in tests; navigation does not depend on it.
  const NodeRequest = globalThis.Request;
  globalThis.Request = class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if (init?.signal) {
        const { signal: _signal, ...rest } = init;
        void _signal;
        super(input, rest);
      } else {
        super(input, init);
      }
    }
  } as typeof Request;
}
