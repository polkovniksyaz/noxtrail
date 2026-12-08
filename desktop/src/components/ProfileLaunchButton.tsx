// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { Icon } from "./Icon";

/** Pending stays visible even when polling has already acquired the profile lock. */
export function ProfileLaunchButton({ starting, open, disabled, label, title, onLaunch, onStop }: {
  starting: boolean; open: boolean; disabled: boolean; label: string; title: string;
  onLaunch: () => void; onStop: () => void;
}) {
  return <button type="button" className={`profileRun${starting ? " starting" : open ? " stop" : ""}`}
    disabled={disabled || starting} aria-label={label} title={title} aria-busy={starting || undefined}
    onClick={open ? onStop : onLaunch}>
    {starting ? <span className="launchSpinner" aria-hidden="true"><Icon name="loader" size={17} /></span> : <Icon name={open ? "stop" : "play"} size={15} />}
  </button>;
}
