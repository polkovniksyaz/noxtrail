// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { isDesktop } from "../api";
import { useI18n } from "../i18n";
import { Icon } from "./Icon";
import mark from "../../src-tauri/icons/32x32.png";

/** Custom chrome follows every local palette, including on Windows 10. */
export function TitleBar() {
  const { resolved } = useI18n(); const ru = resolved === "ru";
  const [maximized, setMaximized] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!isDesktop) return;
    document.documentElement.dataset.desktopChrome = "true";
    const appWindow = getCurrentWindow();
    let active = true;
    const refresh = () => void appWindow.isMaximized().then(value => { if (active) setMaximized(value); }).catch(() => {});
    refresh();
    const unlisten = appWindow.onResized(refresh);
    return () => { active = false; void unlisten.then(stop => stop()).catch(() => {}); };
  }, []);
  if (!isDesktop) return null;
  const run = async (action: "minimize" | "maximize" | "close" | "drag") => {
    try {
      const appWindow = getCurrentWindow(); setError("");
      if (action === "minimize") await appWindow.minimize();
      if (action === "maximize") { await appWindow.toggleMaximize(); setMaximized(await appWindow.isMaximized()); }
      if (action === "close") await appWindow.close();
      if (action === "drag") await appWindow.startDragging();
    } catch { setError(ru ? "Не удалось выполнить действие с окном." : "Could not control the window."); }
  };
  const directions = ["North", "NorthEast", "East", "SouthEast", "South", "SouthWest", "West", "NorthWest"] as const;
  return <><header className="noxTitleBar" aria-label={ru ? "Окно Noxtrail" : "Noxtrail window"}>
    <div className="titleBarDrag" onMouseDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); void run(event.detail === 2 ? "maximize" : "drag");
    }}><img src={mark} width={16} height={16} alt="" draggable={false} /><span>Noxtrail</span></div>
    {error && <span className="titleBarError" role="alert">{error}</span>}
    <div className="titleBarControls">
      <button type="button" title={ru ? "Свернуть" : "Minimize"} aria-label={ru ? "Свернуть" : "Minimize"} onClick={() => void run("minimize")}><Icon name="minimize" size={14} /></button>
      <button type="button" title={maximized ? (ru ? "Восстановить окно" : "Restore window") : (ru ? "Развернуть" : "Maximize")} aria-label={maximized ? (ru ? "Восстановить окно" : "Restore window") : (ru ? "Развернуть" : "Maximize")} onClick={() => void run("maximize")}><Icon name={maximized ? "restore" : "maximize"} size={13} /></button>
      <button className="titleBarClose" type="button" title={ru ? "Закрыть Noxtrail" : "Close Noxtrail"} aria-label={ru ? "Закрыть Noxtrail" : "Close Noxtrail"} onClick={() => void run("close")}><Icon name="close" size={16} /></button>
    </div>
  </header>
    {!maximized && <div className="noxResizeHandles" aria-hidden="true">
      {directions.map(direction => <div key={direction} data-direction={direction} onMouseDown={event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        void getCurrentWindow().startResizeDragging(direction).catch(() => setError(ru ? "Не удалось изменить размер окна." : "Could not resize the window."));
      }} />)}
    </div>}
  </>;
}
