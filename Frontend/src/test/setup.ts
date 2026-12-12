import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const polyfill = (target: object, key: string, value: unknown): void => {
  if (!(key in target)) Object.defineProperty(target, key, { value, configurable: true, writable: true });
};

polyfill(globalThis, "ResizeObserver", ResizeObserverStub);
if (typeof Element !== "undefined") {
  polyfill(Element.prototype, "hasPointerCapture", () => false);
  polyfill(Element.prototype, "setPointerCapture", () => undefined);
  polyfill(Element.prototype, "releasePointerCapture", () => undefined);
  polyfill(Element.prototype, "scrollIntoView", () => undefined);
}
