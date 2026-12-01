// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { DemoBanner } from "./DemoBanner";

afterEach(() => {
  cleanup();
  import.meta.env.VITE_DEMO_MODE = undefined;
});

describe("DemoBanner", () => {
  it("renders nothing for a normal (non-demo) build", () => {
    import.meta.env.VITE_DEMO_MODE = undefined;
    render(<DemoBanner />);
    expect(screen.queryByTestId("demo-banner")).not.toBeInTheDocument();
  });

  it("renders the banner text when built with VITE_DEMO_MODE=true", () => {
    import.meta.env.VITE_DEMO_MODE = "true";
    render(<DemoBanner />);
    expect(screen.getByTestId("demo-banner")).toHaveTextContent("Demo mode");
    expect(screen.getByTestId("demo-banner")).toHaveTextContent("owner / demo1234");
  });
});
