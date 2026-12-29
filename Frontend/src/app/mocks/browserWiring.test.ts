import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { authHandlers, MOCK_PASSWORD, resetAuthMock } from "../../features/auth/mocks/handlers";

import { handlers, stepUpBridge } from "./handlers";

import type { Schemas } from "../../api/client";

const server = setupServer(stepUpBridge, ...authHandlers, ...handlers);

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

const post = (path: string, body: object): Promise<Response> =>
  fetch(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const roleBody = { name: "qa", level: "member", require_2fa: false, permissions: ["overview.view"] };

describe("browser mock wiring used by the end-to-end flows", () => {
  it("signs an admin email in with the Settings permissions", async () => {
    const reply = await post("/auth/login", { email: "admin@lutech.vn", password: MOCK_PASSWORD });
    const session = (await reply.json()) as Schemas["Session"];
    expect(session.user.roles).toEqual(["System Admin"]);
    expect(session.user.permissions).toContain("connections.manage");
  });

  it("signs an operator email in with the review and recommendation permissions", async () => {
    const reply = await post("/auth/login", { email: "operator@lutech.vn", password: MOCK_PASSWORD });
    const session = (await reply.json()) as Schemas["Session"];
    expect(session.user.roles).toEqual(["Operator"]);
    expect(session.user.permissions).toContain("insights.review");
    expect(session.user.permissions).toContain("campaigns.request_recommendation");
  });

  it("keeps any other email on the read-only analyst permissions", async () => {
    const reply = await post("/auth/login", { email: "minh.tran@lutech.vn", password: MOCK_PASSWORD });
    const session = (await reply.json()) as Schemas["Session"];
    expect(session.user.permissions).not.toContain("insights.review");
  });

  it("unlocks access settings writes after a successful step-up and not after a failed one", async () => {
    const locked = await post("/roles", roleBody);
    expect(locked.status).toBe(401);

    const failed = await post("/auth/step-up", { password: "wrong" });
    expect(failed.status).toBe(401);
    expect((await post("/roles", roleBody)).status).toBe(401);

    const granted = await post("/auth/step-up", { password: MOCK_PASSWORD });
    expect(granted.status).toBe(200);
    expect((await post("/roles", roleBody)).status).toBe(201);
  });
});
