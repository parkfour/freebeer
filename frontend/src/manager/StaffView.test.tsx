// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StaffView } from "./StaffView";
import { api } from "../lib/api";
import type { StaffOverview } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getStaffOverview: vi.fn(),
    createStaffAccount: vi.fn(),
    updateStaffAccount: vi.fn(),
    addStaffRole: vi.fn(),
    removeStaffRole: vi.fn(),
    createRole: vi.fn(),
    addRolePrivilege: vi.fn(),
    removeRolePrivilege: vi.fn(),
  },
}));

const creds = { staffUsername: "owner", staffPassword: "pw" };
const voidPrivilege = { id: "p1", key: "VOID_TAB", description: "Close a tab without payment" };
const reportsPrivilege = { id: "p2", key: "VIEW_REPORTS", description: "View reports" };

function overview(): StaffOverview {
  return {
    staffUsers: [{ id: "u1", username: "owner", active: true, createdAt: "2026-10-14T00:00:00Z", categories: [{ id: "r1", name: "Owner" }] }],
    categories: [
      { id: "r1", name: "Owner", privileges: [voidPrivilege, reportsPrivilege] },
      { id: "r2", name: "Manager", privileges: [voidPrivilege] },
    ],
    privileges: [voidPrivilege, reportsPrivilege],
  };
}

/** Pastes rather than types: one input event instead of one per key, so these long multi-sign-in flows stay fast on a slow CI runner. */
// A whole multi-sign-in flow in one test: locally under a second, but the
// shared CI runner has been ~30x slower under load (run 248 timed out at
// the 20 s default). A real hang still fails.
const LONG_FLOW_TIMEOUT_MS = 60_000;

async function fill(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await fill(user, screen.getByLabelText("Username"), creds.staffUsername);
  await fill(user, screen.getByLabelText("Password"), creds.staffPassword);
  await user.click(screen.getByRole("button", { name: "Confirm" }));
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  render(<StaffView />);
  await user.click(screen.getByTestId("staff-load"));
  await confirm(user);
  await screen.findByTestId("staff-user-owner");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getStaffOverview).mockResolvedValue(overview());
});

describe("StaffView", () => {
  it("adds a manager account with a role, in one sign-in", async () => {
    vi.mocked(api.createStaffAccount).mockResolvedValue({ id: "u2", username: "sam", active: true, createdAt: "2026-10-14T00:00:00Z" });
    vi.mocked(api.addStaffRole).mockResolvedValue(undefined);
    const user = userEvent.setup();
    await open(user);

    await fill(user, screen.getByTestId("staff-new-username"), "sam");
    await fill(user, screen.getByTestId("staff-new-password"), "longenough");
    await user.selectOptions(screen.getByTestId("staff-new-role"), "r2");
    await user.click(screen.getByTestId("staff-create"));
    await confirm(user);

    expect(await screen.findByTestId("staff-user-sam")).toHaveTextContent("Manager");
    expect(api.createStaffAccount).toHaveBeenCalledWith("sam", "longenough", creds);
    expect(api.addStaffRole).toHaveBeenCalledWith("u2", "r2", creds);
  }, LONG_FLOW_TIMEOUT_MS);

  it("deactivates an account", async () => {
    vi.mocked(api.updateStaffAccount).mockResolvedValue({ id: "u1", username: "owner", active: false, createdAt: "" });
    const user = userEvent.setup();
    await open(user);
    await user.click(screen.getByTestId("staff-toggle-active-owner"));
    await confirm(user);
    await waitFor(() => expect(screen.getByTestId("staff-user-owner")).toHaveTextContent("deactivated"));
  });

  it("shows the server's refusal when a change would lock everyone out", async () => {
    vi.mocked(api.updateStaffAccount).mockRejectedValue(new Error("That would leave nobody able to manage staff."));
    const user = userEvent.setup();
    await open(user);
    await user.click(screen.getByTestId("staff-toggle-active-owner"));
    await confirm(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("nobody able to manage staff");
  });

  it("lets a role do more with a checkbox", async () => {
    vi.mocked(api.addRolePrivilege).mockResolvedValue(undefined);
    const user = userEvent.setup();
    await open(user);
    const manager = screen.getByTestId("staff-role-Manager");
    await user.click(within(manager).getByLabelText("Manager: See reports"));
    await confirm(user);
    expect(api.addRolePrivilege).toHaveBeenCalledWith("r2", "VIEW_REPORTS", creds);
    await waitFor(() => expect(within(manager).getByLabelText("Manager: See reports")).toBeChecked());
  });
});
