import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";

import { i18n } from "../i18n";

import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

export const renderWithI18n = (ui: ReactElement): RenderResult =>
  render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);

const queryMatches = (query: string, width: number): boolean => {
  const min = /min-width:\s*([\d.]+)px/.exec(query)?.[1];
  const max = /max-width:\s*([\d.]+)px/.exec(query)?.[1];
  return (min === undefined || width >= Number(min)) && (max === undefined || width <= Number(max));
};

export const mockViewport = (width: number): (() => void) => {
  const hadOriginal = "matchMedia" in window;
  const original = hadOriginal ? Object.getOwnPropertyDescriptor(window, "matchMedia") : undefined;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: queryMatches(query, width),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  return () => {
    if (original) Object.defineProperty(window, "matchMedia", original);
    else Reflect.deleteProperty(window, "matchMedia");
  };
};
