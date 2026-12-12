import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";

import { i18n } from "../i18n";

import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

export const renderWithI18n = (ui: ReactElement): RenderResult =>
  render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
