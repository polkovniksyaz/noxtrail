// SPDX-License-Identifier: AGPL-3.0-or-later

import { useI18n } from "../i18n";
import { defaultProfileLayout, profileColumns, profileLayoutLabels, type ProfileLayout } from "../profileLayout";
import { Icon } from "./Icon";

export function ProfileViewOptions({ layout, onChange, showProject }: {
  layout: ProfileLayout;
  onChange: (layout: ProfileLayout) => void;
  showProject: boolean;
}) {
  const { t, resolved } = useI18n();
  const copy = profileLayoutLabels(resolved);
  const labels = { lastOpened: t("col.lastOpened"), status: t("col.status"), tags: t("pd.tags"), notes: t("pd.notes"), proxy: t("col.proxy"), project: t("col.project") };

  return (
    <div className="viewOptions">
      <button type="button" className="workspaceControl" popoverTarget="profile-view-options">
        <Icon name="sliders" /> {copy.layout}
      </button>
      <div id="profile-view-options" popover="auto" className="workspacePopover viewOptionsPanel">
        <fieldset>
          <legend>{copy.columns}</legend>
          {profileColumns.filter((column) => column !== "project" || showProject).map((column) => (
            <label className="row" key={column}>
              <input
                type="checkbox"
                checked={!layout.hidden.includes(column)}
                onChange={(event) => onChange({
                  ...layout,
                  hidden: event.target.checked ? layout.hidden.filter((item) => item !== column) : [...layout.hidden, column],
                })}
              />
              {labels[column]}
            </label>
          ))}
        </fieldset>
        <label className="viewDensity">
          {copy.density}
          <select
            value={layout.density}
            onChange={(event) => onChange({ ...layout, density: event.target.value === "compact" ? "compact" : "comfortable" })}
          >
            <option value="compact">{copy.compact}</option>
            <option value="comfortable">{copy.comfortable}</option>
          </select>
        </label>
        <button type="button" className="ghost" onClick={() => onChange(defaultProfileLayout)}>{copy.reset}</button>
      </div>
    </div>
  );
}
