// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { useStore, MAX_FLIGHT_SELECTIONS } from "./useStore";
import type { Tab } from "../types";

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    tableNumber: 5,
    orderItems: [],
    ...overrides,
  };
}

beforeEach(() => {
  useStore.setState({ tabs: [] });
});

describe("useStore addTab", () => {
  it("appends a new tab", () => {
    useStore.getState().addTab(makeTab());
    expect(useStore.getState().tabs).toHaveLength(1);
  });

  it("does not duplicate a tab whose id is already present", () => {
    // Guards a real regression: a guest opening a table tab now pushes a
    // TAB_CREATED socket event (see BartenderApp.tsx/TableServiceApp.tsx),
    // which can replay after a reconnect or race a page's own initial
    // GET /api/tabs fetch — either way the same tab id must only ever
    // appear once in the list.
    useStore.getState().addTab(makeTab());
    useStore.getState().addTab(makeTab({ tabName: "Replayed" }));

    const tabs = useStore.getState().tabs;
    expect(tabs).toHaveLength(1);
    expect(tabs[0].tabName).toBe("Table 5");
  });
});

describe("toggleFlightBeer", () => {
  beforeEach(() => {
    useStore.getState().openFlightBuilder();
  });

  it("adds and removes a beer from the flight", () => {
    useStore.getState().toggleFlightBeer("tap-1");
    expect(useStore.getState().flightSelectedTapIds).toEqual(["tap-1"]);
    useStore.getState().toggleFlightBeer("tap-1");
    expect(useStore.getState().flightSelectedTapIds).toEqual([]);
  });

  it("ignores a pick past the flight's size limit, but still allows removing one", () => {
    for (let i = 0; i < MAX_FLIGHT_SELECTIONS + 2; i++) useStore.getState().toggleFlightBeer(`tap-${i}`);
    expect(useStore.getState().flightSelectedTapIds).toHaveLength(MAX_FLIGHT_SELECTIONS);

    useStore.getState().toggleFlightBeer("tap-0");
    expect(useStore.getState().flightSelectedTapIds).not.toContain("tap-0");
  });

  it("starts empty every time the builder opens", () => {
    useStore.getState().toggleFlightBeer("tap-1");
    useStore.getState().closeFlightBuilder();
    useStore.getState().openFlightBuilder();
    expect(useStore.getState().flightSelectedTapIds).toEqual([]);
  });
});
