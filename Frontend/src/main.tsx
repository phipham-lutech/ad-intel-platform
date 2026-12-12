import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AppProviders } from "./app/AppProviders";
import { enableMocksIfNeeded } from "./app/bootstrap";
import { createAppRouter } from "./app/router";
import "./styles/index.css";

const router = createAppRouter();
const container = document.getElementById("root");

if (container) {
  void enableMocksIfNeeded().then(() => {
    createRoot(container).render(
      <StrictMode>
        <AppProviders>
          <RouterProvider router={router} />
        </AppProviders>
      </StrictMode>,
    );
  });
}
