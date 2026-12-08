// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz

import { useEffect, useState } from "react";
import { api, type StartupState } from "../api";
import { useI18n } from "../i18n";

export function StartupSettings() {
  const { resolved, say } = useI18n();
  const ru = resolved === "ru";
  const [state, setState] = useState<StartupState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.startupState().then(setState, e => setError(say(e))); }, []);
  const change = async (enabled: boolean, minimized: boolean) => {
    setBusy(true); setError(null);
    try { setState(await api.setStartup(enabled, minimized)); }
    catch (e) { setError(say(e)); }
    finally { setBusy(false); }
  };
  return <div className="settingsGroup preferencesGroup">
    <div className="preferencesRow">
      <div className="motionSetting">
        <div><strong>{ru ? "Запускать при входе в Windows" : "Start when signing in to Windows"}</strong>
          <p>{ru ? "Noxtrail откроется автоматически после входа в вашу учётную запись." : "Open Noxtrail automatically when you sign in to your account."}</p></div>
        <label className="settingsSwitch"><input type="checkbox" aria-label={ru ? "Запускать при входе в Windows" : "Start when signing in to Windows"} checked={state?.enabled ?? false} disabled={!state?.supported || busy}
          onChange={e => void change(e.target.checked, state?.start_minimized ?? false)} /><span aria-hidden="true" /></label>
      </div>
    </div>
    <div className="preferencesRow">
      <div className="motionSetting">
        <div><strong>{ru ? "Запускать свёрнутым" : "Start minimized"}</strong>
          <p>{ru ? "При запуске окно будет свёрнуто на панель задач. Входящие ссылки по-прежнему откроют выбор профиля." : "Start with the window minimized to the taskbar. Incoming links still open the profile chooser."}</p></div>
        <label className="settingsSwitch"><input type="checkbox" aria-label={ru ? "Запускать свёрнутым" : "Start minimized"} checked={state?.start_minimized ?? false} disabled={!state || busy}
          onChange={e => void change(state?.enabled ?? false, e.target.checked)} /><span aria-hidden="true" /></label>
      </div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
