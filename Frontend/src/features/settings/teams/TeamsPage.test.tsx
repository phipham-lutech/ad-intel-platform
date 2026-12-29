import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { LEADER_USER_ID } from "../access/mocks/seed";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess, signedInAs } from "../access/test-utils";

import { TeamsPage } from "./TeamsPage";

const backend = installAccessServer();
const HOA_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b03";

const openNew = async () => {
  const user = userEvent.setup();
  renderAccess(<TeamsPage />);
  await user.click(await screen.findByRole("button", { name: "Thêm nhóm" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Nhóm mới" }));
  await drawer.findByLabelText("Tên nhóm");
  return { user, drawer };
};

describe("TeamsPage", () => {
  it("lists teams with their leaders and member count", async () => {
    renderAccess(<TeamsPage />);
    const team = within(await screen.findByRole("region", { name: "Puzzle" }));
    expect(team.getByText("1 Leader")).toBeInTheDocument();
    expect(team.getByText("Đỗ Quân")).toBeInTheDocument();
    expect(team.getByText("1 Operator")).toBeInTheDocument();
    expect(team.getByText("Trần Minh")).toBeInTheDocument();
  });

  it("shows who is not in a team yet to those who can place them", async () => {
    renderAccess(<TeamsPage />);
    expect(await screen.findByRole("heading", { name: "Chưa vào nhóm" })).toBeInTheDocument();
    expect(await screen.findByText("Lê Hòa")).toBeInTheDocument();
  });

  it("explains what a team is for when there is none", async () => {
    backend.store().teams = [];
    renderAccess(<TeamsPage />);
    expect(await screen.findByText("Chưa có nhóm")).toBeInTheDocument();
    expect(await screen.findByText(/giao Operator cho một hoặc nhiều Leader/)).toBeInTheDocument();
  });

  it("surfaces a load failure with a retry", async () => {
    const user = userEvent.setup();
    let fail = true;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/teams`, () =>
        fail
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [] }),
      ),
    );
    renderAccess(<TeamsPage />);
    const retry = await screen.findByRole("button", { name: "Thử lại" });
    fail = false;
    await user.click(retry);
    expect(await screen.findByText("Chưa có nhóm")).toBeInTheDocument();
  });

  it("creates a team, offering only fitting people and locking those of another team", async () => {
    const { user, drawer } = await openNew();
    await user.click(drawer.getByRole("button", { name: "Tạo" }));
    expect(drawer.getByText("Nhập tên nhóm")).toBeInTheDocument();
    expect(drawer.queryByRole("checkbox", { name: /Nguyễn Linh|Vũ Mai/ })).not.toBeInTheDocument();
    expect(drawer.getByRole("checkbox", { name: /Trần Minh.*Đang ở nhóm Puzzle/ })).toBeDisabled();

    await user.type(drawer.getByLabelText("Tên nhóm"), "Casual");
    await user.click(drawer.getByRole("checkbox", { name: /Đỗ Quân/ }));
    await user.click(drawer.getByRole("checkbox", { name: /Lê Hòa/ }));
    await user.click(drawer.getByRole("button", { name: "Tạo" }));
    await confirmStepUp(user);
    expect(await screen.findByRole("region", { name: "Casual" })).toBeInTheDocument();
    expect(backend.store().teams[1]).toMatchObject({
      name: "Casual",
      leader_ids: [LEADER_USER_ID],
      member_ids: [HOA_ID],
    });
  });

  it("shows a taken name next to the field and keeps the form open", async () => {
    const { user, drawer } = await openNew();
    await user.type(drawer.getByLabelText("Tên nhóm"), "puzzle");
    await user.click(drawer.getByRole("button", { name: "Tạo" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(drawer.getByLabelText("Tên nhóm")).toHaveAccessibleDescription("Tên nhóm đã tồn tại");
    });
    await user.type(drawer.getByLabelText("Tên nhóm"), " 2");
    expect(drawer.getByLabelText("Tên nhóm")).not.toHaveAttribute("aria-invalid");
  });

  it("edits and deletes a team", async () => {
    const user = userEvent.setup();
    renderAccess(<TeamsPage />);
    await user.click(await screen.findByRole("button", { name: "Sửa nhóm Puzzle" }));
    let drawer = within(await screen.findByRole("dialog", { name: "Nhóm Puzzle" }));
    const save = await drawer.findByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    await user.click(drawer.getByRole("checkbox", { name: /Trần Minh/ }));
    await user.click(save);
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().teams[0]?.member_ids).toEqual([]);
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole("button", { name: "Sửa nhóm Puzzle" }));
    drawer = within(await screen.findByRole("dialog", { name: "Nhóm Puzzle" }));
    await user.click(await drawer.findByRole("button", { name: "Xóa nhóm" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Xóa nhóm Puzzle?" }));
    await user.click(confirm.getByRole("button", { name: "Xóa nhóm" }));
    await waitFor(() => {
      expect(backend.store().teams).toEqual([]);
    });
  });

  it("is read-only for a Leader", async () => {
    backend.server.use(
      signedInAs({ id: LEADER_USER_ID, role_level: "leader", permissions: ["teams.view", "users.view"] }),
    );
    renderAccess(<TeamsPage />);
    const team = within(await screen.findByRole("region", { name: "Puzzle" }));
    expect(team.getByText("Trần Minh")).toBeInTheDocument();
    expect(await screen.findByText(/chỉ có quyền xem/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sửa nhóm|Thêm nhóm/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Chưa vào nhóm" })).not.toBeInTheDocument();
  });
});
