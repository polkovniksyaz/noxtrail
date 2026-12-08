// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export function WorkspaceEmpty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return <div className="workspaceEmpty"><Icon name={icon} size={22} /><p>{children}</p></div>;
}
