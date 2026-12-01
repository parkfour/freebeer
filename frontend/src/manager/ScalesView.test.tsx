// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ScalesView } from "./ScalesView";
import { api } from "../lib/api";
import type { Scale, Tap } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getScales: vi.fn(),
    getTaps: vi.fn(),
    getScaleWifiConfig: vi.fn(),
    updateScaleWifiConfig: vi.fn(),
    triggerScaleOta: vi.fn(),
    triggerAllScalesOta: vi.fn(),
    deleteScale: vi.fn(),
    updateTap: vi.fn(),
  },
}));

vi.mock("../lib/socket", () => ({
  getSocket: () => ({
    on: vi.fn(),
    off: vi.fn(),
  }),
  SOCKET_EVENTS: {
    SCALES_UPDATED: "scales:updated",
    SCALE_ANNOUNCED: "scale:announced",
    TAP_VOLUME_CHANGED: "tap:volume_changed",
  },
}));

const mockTaps: Tap[] = [
  {
    id: "tap-1",
    tapNumber: 1,
    beerName: "Citra Hazy IPA",
    style: "IPA",
    abv: 6.5,
    kegCapacityOz: 1984,
    remainingOz: 1450,
    active: true,
    tareWeightLbs: 30,
    finalGravity: 1.018,
    temperatureC: 2.5,
  },
];

const mockScales: Scale[] = [
  {
    id: "scale-1",
    tapNumber: 1,
    macAddress: "24:6F:28:AA:BB:CC",
    hardwareSpec: "ESP32-WROOM-32 (4MB)",
    firmwareVersion: "1.0.0",
    ipAddress: "192.168.1.120",
    bootReason: "POWERON_RESET",
    rssi: -58,
    lastSeenAt: new Date().toISOString(),
    lastWeightLbs: 125.4,
    calibrationFactor: 2280.0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    tap: {
      id: "tap-1",
      beerName: "Citra Hazy IPA",
      style: "IPA",
      remainingOz: 1450,
      kegCapacityOz: 1984,
      tareWeightLbs: 30,
      finalGravity: 1.018,
      temperatureC: 2.5,
    },
  },
];

describe("ScalesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getScales).mockResolvedValue(mockScales);
    vi.mocked(api.getTaps).mockResolvedValue(mockTaps);
    vi.mocked(api.getScaleWifiConfig).mockResolvedValue({ ssid: "TaproomStaffWiFi", hasPassword: true });
  });

  it("renders configured scales with tap info, hardware spec, weight, and density", async () => {
    render(<ScalesView />);

    expect(await screen.findByText("Tap #1")).toBeInTheDocument();
    expect(screen.getByText("Citra Hazy IPA")).toBeInTheDocument();
    expect(screen.getByText("24:6F:28:AA:BB:CC")).toBeInTheDocument();
    expect(screen.getByText("ESP32-WROOM-32 (4MB)")).toBeInTheDocument();
    expect(screen.getByText("125.4 lbs gross")).toBeInTheDocument();
    expect(screen.getByText(/1450 fl oz/)).toBeInTheDocument();
    expect(screen.getByTestId("scale-keg-settings-1")).toHaveTextContent("30 lbs · FG 1.018 @ 2.5°C");
  });

  it("never fills the password field with the saved password", async () => {
    render(<ScalesView />);
    await screen.findByText("Tap #1");
    const password = screen.getByPlaceholderText("Saved (leave blank to keep)");
    expect(password).toHaveValue("");
  });

  it("saves a tap's empty keg weight, and clears a blank gravity to null", async () => {
    vi.mocked(api.updateTap).mockResolvedValue({} as Tap);
    const user = userEvent.setup();
    render(<ScalesView />);

    await user.click(await screen.findByTestId("scale-keg-settings-1"));
    const emptyKeg = screen.getByLabelText("Empty keg weight (lbs)");
    await user.clear(emptyKeg);
    await user.type(emptyKeg, "29.5");
    await user.clear(screen.getByLabelText("Final gravity"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.type(screen.getByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateTap).toHaveBeenCalledWith(
        "tap-1",
        { finalGravity: null, temperatureC: 2.5, tareWeightLbs: 29.5 },
        { staffUsername: "owner", staffPassword: "pw" }
      )
    );
  });

  it("won't start USB setup until the scales' Wi-Fi is saved", async () => {
    vi.mocked(api.getScaleWifiConfig).mockResolvedValue({ ssid: null, hasPassword: false });
    const user = userEvent.setup();
    render(<ScalesView />);

    await user.click(await screen.findByRole("button", { name: /add scale/i }));
    expect(screen.getByTestId("add-scale-no-wifi")).toBeInTheDocument();
  });

  it("opens the Add Scale modal when clicking Add Scale", async () => {
    const user = userEvent.setup();
    render(<ScalesView />);

    await screen.findByText("Tap #1");
    const addButton = screen.getByRole("button", { name: /add scale/i });
    await user.click(addButton);

    expect(screen.getByRole("dialog", { name: /add keg scale/i })).toBeInTheDocument();
    expect(screen.getByText("Assign to Tap")).toBeInTheDocument();
  });

  it("triggers OTA firmware updates when clicking Update All Firmware", async () => {
    vi.mocked(api.triggerAllScalesOta).mockResolvedValue({ triggered: true, count: 1 });
    const user = userEvent.setup();
    render(<ScalesView />);

    await screen.findByText("Tap #1");
    const otaAllButton = screen.getByRole("button", { name: /update all firmware/i });
    await user.click(otaAllButton);

    await user.type(screen.getByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(api.triggerAllScalesOta).toHaveBeenCalledWith({
        staffUsername: "owner",
        staffPassword: "pw",
      });
    });
  });
});
