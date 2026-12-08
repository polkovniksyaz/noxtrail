// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef } from "react";
import { Icon, type IconName } from "./Icon";

export interface RowMenuPosition { x: number; y: number }

export interface ProfileRowAction {
  icon: IconName;
  label: string;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export function ProfileRowMenu({ name, position, actions, onClose }: {
  name: string;
  position: RowMenuPosition;
  actions: ProfileRowAction[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = menu.current;
    if (!panel) return;
    if (!panel.matches(":popover-open")) panel.showPopover();
    const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
    const margin = 8;
    panel.style.left = `${Math.max(margin, Math.min(position.x / zoom, innerWidth / zoom - panel.offsetWidth - margin))}px`;
    panel.style.top = `${Math.max(margin, Math.min(position.y / zoom, innerHeight / zoom - panel.offsetHeight - margin))}px`;
    panel.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
  }, [position]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true); };
  }, [onClose]);

  return (
    <div
      ref={menu}
      className="workspacePopover profileRowMenu"
      popover="manual"
      role="menu"
      aria-label={name}
      onKeyDown={(event) => {
        const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
        if (!keys.includes(event.key)) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
        if (!items.length) return;
        event.preventDefault();
        const current = items.findIndex((button) => button === document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : event.key === "ArrowDown" ? (current + 1) % items.length
            : (current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length);
        items[next]?.focus();
      }}
    >
      <div className="profileRowMenuName ellipsis" title={name}>{name}</div>
      {actions.map(({ icon, label, run, disabled, danger }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          className={danger ? "menuDanger" : undefined}
          disabled={disabled}
          onClick={() => { onClose(); run(); }}
        >
          <Icon name={icon} /> {label}
        </button>
      ))}
    </div>
  );
}
