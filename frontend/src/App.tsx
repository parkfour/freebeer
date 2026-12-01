// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { BrowserRouter, Routes, Route } from "react-router-dom";
import BartenderApp from "./bartender/BartenderApp";
import TableServiceApp from "./tableservice/TableServiceApp";
import KitchenApp from "./kitchen/KitchenApp";
import ManagerSettingsApp from "./manager/ManagerSettingsApp";
import GuestMenuPage from "./guest/GuestMenuPage";
import GuestTablePage from "./guest/GuestTablePage";
import GuestCheckoutCompletePage from "./guest/GuestCheckoutCompletePage";
import { ThemeProvider } from "./theme/ThemeProvider";
import { DemoBanner } from "./components/DemoBanner";

export default function App() {
  return (
    <ThemeProvider>
      <DemoBanner />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<BartenderApp />} />
          <Route path="/table-service" element={<TableServiceApp />} />
          <Route path="/kitchen" element={<KitchenApp />} />
          <Route path="/settings" element={<ManagerSettingsApp />} />
          <Route path="/menu" element={<GuestMenuPage />} />
          <Route path="/table/:qrToken" element={<GuestTablePage />} />
          <Route path="/table/:qrToken/checkout-complete" element={<GuestCheckoutCompletePage />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}
