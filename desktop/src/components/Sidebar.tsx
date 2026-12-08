// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { useI18n, type Key } from "../i18n";
import type { Me, Shell } from "../api";
import { Icon, type IconName } from "./Icon";
import mark from "../../src-tauri/icons/64x64.png";
import { workspaceSectionLabels } from "../profileLayout";

export type View = "profiles" | "sharedWithMe" | "proxies" | "extensions" | "bookmarks" | "automations" | "assistants" | "trash" | "users" | "account" | "integrations" | "settings";

export const viewIcon: Record<View, IconName> = {
  profiles: "browser",
  sharedWithMe: "share",
  proxies: "network",
  extensions: "puzzle",
  bookmarks: "bookmark",
  automations: "bolt",
  assistants: "robot",
  users: "people",
  trash: "trash",
  account: "account",
  integrations: "plug",
  settings: "settings",
};

export function viewLabel(view: View, t: (key: Key) => string, language: string): string {
  if (view === "account" || view === "integrations") return workspaceSectionLabels(language)[view];
  if (view === "settings") return t("set.title");
  return t(`nav.${view}`);
}

const localSections: View[] = ["profiles", "proxies", "extensions", "bookmarks", "automations", "assistants", "users", "integrations", "account", "trash"];
const teamSections: View[] = ["profiles", "sharedWithMe", ...localSections.slice(1)];

export function Sidebar({
  shell,
  me,
  onSelect,
  view,
  onView,
  onSettings,
}: {
  shell: Shell;
  me: Me | null;
  onSelect: (p: null) => void;
  view: View;
  onView: (v: View) => void;
  onSettings: () => void;
  /** Settings at the About tab, scrolled to the donation address. */
}) {
  const { t, resolved } = useI18n();
  const local = shell.mode === "local";
  return (
    <aside className="sidebar">
      <div className="brand" title="Noxtrail">
        <img src={mark} alt="Noxtrail" width={32} height={32} />
      </div>

      <nav>
        {/* The same four everywhere. Working alone and working with a team
                are the same application doing the same job — one of them simply
                has other people in it — and an interface that rearranges itself
                around that makes the operator relearn where things are the day
                their team grows. */}
        {/* "Shared with me" only when there is a server to be shared from.
            On a machine working alone it would be a permanently empty room. */}
        {(local ? localSections : teamSections).map((v) => {
          const current = view === v;
          const label = viewLabel(v, t, resolved);
          return (
              <button
                key={v}
                className={current ? "nav active" : "nav"}
                aria-current={current ? "page" : undefined}
                aria-label={label}
                title={label}
                onClick={() => {
                  // Choosing Profiles clears the filter. It is the master list:
                  // every profile on this machine, whatever project it is in.
                  if (v === "profiles") onSelect(null);
                  onView(v);
                }}
              >
                <Icon name={viewIcon[v]} size={17} />
              </button>
          );
        })}
      </nav>

      <div className="foot">
        {/* docs/12 wants connection state permanently visible. Who and where
            matter for the same reason: on a machine that can reach two
            organisations, sending work to the wrong one is a mistake that only
            surfaces much later. */}
        {me && <div className="who ellipsis">{me.email}</div>}
        <div className="muted small ellipsis" title={shell.server_url ?? ""}>
          {local ? t("app.workingLocally") : shell.server_url}
        </div>
        <div className="footRow">
          <div className="muted small ellipsis" title={shell.machine_name}>
            {shell.machine_name}
            {!shell.native && ` · ${t("app.browserDev")}`}
          </div>
        {/* An icon, not a word: it sits under the machine name where a label
            competes with information, and a gear is the one glyph nobody has to
            learn. The accessible name carries the word instead. */}
        <button
          className="iconBtn"
          onClick={onSettings}
          aria-current={view === "settings" ? "page" : undefined}
          title={t("app.settings")}
          aria-label={t("app.settings")}
        >
          <Icon name="settings" size={18} />
        </button>
        </div>
      </div>
    </aside>
  );
}
