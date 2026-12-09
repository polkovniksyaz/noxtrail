// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

/** The line icons the toolbars use.
 *
 *  Drawn here rather than pulled from a set, for one reason worth the fifty
 *  lines: an icon library is a dependency that ships hundreds of glyphs to draw
 *  eight, and this application is handed to people who are careful about what
 *  their browser talks to. Everything here is inline and nothing is fetched.
 *
 *  All of them are 24-unit strokes on `currentColor`, so a button decides the
 *  size and the colour and an icon never fights it.
 *
 *  THE RULE FOR USING THEM, because a row of unlabelled glyphs is worse than a
 *  row of long buttons: an icon carries an action somebody already understands
 *  — copy, delete, refresh — and never the one they came to do. The primary
 *  action keeps its words. Every icon button carries `title` and `aria-label`,
 *  so the name is a hover away and a screen reader is given a word rather than
 *  a shape. */
const P = {
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  check: "m5 12 4 4L19 6",
  plus: "M12 5v14M5 12h14",
  play: "M9 5.8a.8.8 0 0 1 1.2-.7l9 6.2a.9.9 0 0 1 0 1.4l-9 6.2A.8.8 0 0 1 9 18.2Z",
  stop: "M7 6.5h10a.5.5 0 0 1 .5.5v10a.5.5 0 0 1-.5.5H7a.5.5 0 0 1-.5-.5V7a.5.5 0 0 1 .5-.5Z",
  loader: "M12 3a9 9 0 1 0 9 9",
  chevron: "m9 5 7 7-7 7",
  grip: "M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01",
  eyeOff: "m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M7 6.3A13 13 0 0 1 12 5c5.5 0 9 7 9 7a18 18 0 0 1-3.1 3.9M5 8a20 20 0 0 0-2 4s3.5 7 9 7a12 12 0 0 0 4-.8",
  minimize: "M5 12h14",
  maximize: "M5 5h14v14H5Z",
  restore: "M8 5V3h13v13h-2M3 8h13v13H3Z",
  search: "M15.5 15.5 21 21M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z",
  browser: "M5 3.5h14A2.5 2.5 0 0 1 21.5 6v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 18V6A2.5 2.5 0 0 1 5 3.5ZM3 8.5h18M6 6h.01M9 6h.01M7 12h10M7 16h6",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8h.01",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  filter: "M3 6h18M6 12h12M9 18h6",
  sliders: "M3 7h5m5 0h8M3 17h8m5 0h5M8 5h5v4H8ZM11 15h5v4h-5Z",
  settings: "m9.5 3-.8 2.2-2.1 1-2.3-.4L2 9.8l1.5 1.8v2.3L2 15.7l2.3 4 2.3-.4 2.1 1 .8 2.2h5l.8-2.2 2.1-1 2.3.4 2.3-4-1.5-1.8v-2.3L22 9.8l-2.3-4-2.3.4-2.1-1L14.5 3Zm6 9.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
  network: "M4 8.5a12 12 0 0 1 16 0M7 12a7.5 7.5 0 0 1 10 0M10 15.5a3 3 0 0 1 4 0M12 19h.01",
  robot: "M12 3v3M10 2h4M7 6h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3ZM8 11v2M16 11v2M8 17h8M1 11v5m22-5v5",
  account: "M16 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 21v-1a7 7 0 0 1 14 0v1",
  plug: "M8 3v5m8-5v5M6 8h12v4a6 6 0 0 1-12 0V8Zm6 10v3",
  folder: "M3 9V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1M3 9h18l-1.7 10a1.5 1.5 0 0 1-1.5 1.3H4.5A1.5 1.5 0 0 1 3 18.8Z",
  bookmark: "M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1Z",
  bolt: "m13 2-8 12h6l-1 8 9-12h-7z",
  spark: "M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z",
  share:
    "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M12 3 8 7M12 3l4 4",
  upload: "M12 20V8M12 4 7 9M12 4l5 5M4 20h16",
  /** Supporting the project (Settings, About). */
  heart:
    "M12 20s-7-4.4-9.2-9A5 5 0 0 1 12 6.1 5 5 0 0 1 21.2 11C19 15.6 12 20 12 20Z",
  copy: "M9 9h10v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9ZM6 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1",
  cookie:
    "M21 12a9 9 0 1 1-9-9 3 3 0 0 0 3 3 3 3 0 0 0 3 3 3 3 0 0 0 3 3ZM9 10h.01M8 15h.01M13 15h.01M15 11h.01",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6",
  close: "M18 6 6 18M6 6l12 12",
  probe: "M4 7h12M12 3l4 4-4 4M20 17H8M12 13l-4 4 4 4",
  refresh: "M20 11a8 8 0 1 0-.6 4M20 5v6h-6",
  pencil: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  /** A puzzle piece: extensions, and what else sits on disk beside the profile. */
  puzzle:
    "M10 4a2 2 0 0 1 4 0v1h3a1 1 0 0 1 1 1v3h1a2 2 0 0 1 0 4h-1v4a1 1 0 0 1-1 1h-3v-1a2 2 0 0 0-4 0v1H7a1 1 0 0 1-1-1v-4H5a2 2 0 0 1 0-4h1V6a1 1 0 0 1 1-1h3V4Z",
  /** This machine. A laptop, because "on this machine" is what it means and a
   *  house would mean home. */
  laptop: "M4 6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v9H4V6ZM2 18h20M9 18h6",
  /** A triangle with a mark: this row contradicts itself (consistency.ts). */
  alert: "M12 3 2 20h20L12 3ZM12 10v4M12 17h.01",
  /** Two people: somebody else holds this too. */
  people:
    "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M18 20a5.5 5.5 0 0 0-2-4.2",
  /** A padlock: who may open this profile -- its access, not its secrets. */
  lock: "M7 11h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2",
  /** Leaving the application: a link that opens in the browser. */
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  mail: "M5 6h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM4.5 7l7.5 6 7.5-6",
  globe:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z",
  /** A paper plane: write to someone (Telegram). */
  tag: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9ZM7.5 7.5h.01",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z",
} as const;

export type IconName = keyof typeof P;

export function Icon({ name, size = 15 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      data-icon={name}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={P[name]} />
    </svg>
  );
}

/** A square button holding one icon, named for people who cannot see it. */
export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  danger,
  title,
}: {
  icon: IconName;
  /** What it does, in words. Shown on hover and read aloud. */
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Overrides the hover text when there is more to say than the name —
   *  usually WHY it is disabled, which is the one thing a greyed button has to
   *  be able to explain. */
  title?: string;
}) {
  return (
    <button
      type="button"
      className={danger ? "icon danger" : "icon"}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
    >
      <Icon name={icon} />
    </button>
  );
}
