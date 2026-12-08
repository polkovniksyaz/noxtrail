// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { BrowserLinks } from "./components/BrowserLinks";
import { AppLockGate } from "./components/AppLock";
import { TitleBar } from "./components/TitleBar";
import "./styles.css";
import "./profileWorkspace.css";

// Our profile/folder menus handle right click; suppress the WebView's own menu.
document.addEventListener("contextmenu", event => event.preventDefault());

for (const storage of [localStorage, sessionStorage]) {
  for (const key of Object.keys(storage).filter((key) => key.startsWith("fury."))) {
    const renamed = "noxtrail." + key.slice("fury.".length);
    const value = storage.getItem(key);
    if (value !== null && storage.getItem(renamed) === null) storage.setItem(renamed, value);
    storage.removeItem(key);
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TitleBar />
    <AppLockGate><App /><BrowserLinks /></AppLockGate>
  </StrictMode>,
);
