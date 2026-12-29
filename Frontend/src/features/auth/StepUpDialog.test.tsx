import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setupServer } from "msw/node";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ApiError } from "../../api/client";
import { ToastProvider } from "../../components/Toast";
import { i18n } from "../../i18n";

import { ME_KEY } from "./api";
import { MOCK_PASSWORD, MOCK_TOTP, authHandlers, resetAuthMock } from "./mocks/handlers";
import { StepUpProvider, useStepUpAuth } from "./StepUpProvider";

import type { Schemas } from "../../api/client";

const server = setupServer(...authHandlers);
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
  resetAuthMock();
});
afterAll(() => {
  server.close();
});

const user = (patch: Partial<Schemas["CurrentUser"]>): Schemas["CurrentUser"] => ({
  id: "u1",
  email: "a@lutech.vn",
  display_name: "A",
  avatar: null,
  is_super_admin: false,
  roles: [],
  permissions: [],
  app_scope: { all: true, app_ids: [] },
  two_factor_enabled: true,
  two_factor_required: false,
  step_up_expires_at: null,
  ...patch,
});

function Probe({ action }: { action?: () => Promise<string> }) {
  const { ensureStepUp, withStepUp } = useStepUpAuth();
  const [log, setLog] = useState("idle");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void ensureStepUp().then((ok) => {
            setLog(ok ? "granted" : "cancelled");
          });
        }}
      >
        ensure
      </button>
      <button
        type="button"
        onClick={() => {
          void withStepUp(action ?? (() => Promise.resolve("noop")))
            .then((value) => {
              setLog(value);
            })
            .catch(() => {
              setLog("rejected");
            });
        }}
      >
        wrap
      </button>
      <output>{log}</output>
    </>
  );
}

const mount = (me: Schemas["CurrentUser"], action?: () => Promise<string>) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(ME_KEY, me);
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <StepUpProvider>
            <Probe {...(action ? { action } : {})} />
          </StepUpProvider>
        </ToastProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
  return client;
};

describe("Step-up dialog", () => {
  it("opens, validates the TOTP code and resolves true on success", async () => {
    const client = mount(user({}));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    expect(await screen.findByRole("dialog", { name: "Xác thực lại" })).toBeInTheDocument();
    await actor.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(screen.getByText("Mã gồm đúng 6 chữ số")).toBeInTheDocument();
    await actor.type(screen.getByLabelText("Mã 2FA"), MOCK_TOTP);
    await actor.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByText("granted")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(client.getQueryData<Schemas["CurrentUser"]>(ME_KEY)?.step_up_expires_at).not.toBeNull();
  });

  it("shows an inline error for a wrong code and keeps the dialog open", async () => {
    mount(user({}));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    await actor.type(await screen.findByLabelText("Mã 2FA"), "000000");
    await actor.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Mã xác thực chưa đúng");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("resolves false when cancelled and restores focus to the trigger", async () => {
    mount(user({}));
    const actor = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "ensure" });
    await actor.click(trigger);
    await actor.click(await screen.findByRole("button", { name: "Hủy" }));
    expect(await screen.findByText("cancelled")).toBeInTheDocument();
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });

  it("closes on Escape as a cancellation", async () => {
    mount(user({}));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    await screen.findByRole("dialog");
    await actor.keyboard("{Escape}");
    expect(await screen.findByText("cancelled")).toBeInTheDocument();
  });

  it("falls back to password when 2FA is not enabled, and can switch methods when it is", async () => {
    mount(user({ two_factor_enabled: false }));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    await actor.type(await screen.findByLabelText("Mật khẩu"), MOCK_PASSWORD);
    expect(screen.queryByRole("button", { name: "Dùng mã 2FA" })).not.toBeInTheDocument();
    await actor.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByText("granted")).toBeInTheDocument();
  });

  it("lets a 2FA user switch to the password method", async () => {
    mount(user({}));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    await actor.click(await screen.findByRole("button", { name: "Dùng mật khẩu" }));
    expect(screen.getByLabelText("Mật khẩu")).toBeInTheDocument();
  });

  it("skips the dialog while a previous step-up is still valid", async () => {
    mount(user({ step_up_expires_at: new Date(Date.now() + 5 * 60_000).toISOString() }));
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "ensure" }));
    expect(await screen.findByText("granted")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks again once the step-up window has expired", async () => {
    mount(user({ step_up_expires_at: new Date(Date.now() - 1000).toISOString() }));
    await userEvent.setup().click(screen.getByRole("button", { name: "ensure" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("retries the wrapped action after STEP_UP_REQUIRED and a successful step-up", async () => {
    let calls = 0;
    const action = (): Promise<string> => {
      calls += 1;
      return calls === 1 ? Promise.reject(new ApiError("STEP_UP_REQUIRED", {}, 401)) : Promise.resolve("saved");
    };
    mount(user({}), action);
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "wrap" }));
    await actor.type(await screen.findByLabelText("Mã 2FA"), MOCK_TOTP);
    await actor.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByText("saved")).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("rejects the wrapped action when the step-up is cancelled", async () => {
    const action = (): Promise<string> => Promise.reject(new ApiError("STEP_UP_REQUIRED", {}, 401));
    mount(user({}), action);
    const actor = userEvent.setup();
    await actor.click(screen.getByRole("button", { name: "wrap" }));
    await actor.click(await screen.findByRole("button", { name: "Hủy" }));
    expect(await screen.findByText("rejected")).toBeInTheDocument();
  });

  it("rethrows other errors without prompting", async () => {
    const action = (): Promise<string> => Promise.reject(new ApiError("VALIDATION_FAILED", {}, 400));
    mount(user({}), action);
    await userEvent.setup().click(screen.getByRole("button", { name: "wrap" }));
    expect(await screen.findByText("rejected")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
