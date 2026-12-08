// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { isDesktop } from "./api";

export const themes = ["light", "dark", "system", "custom"] as const;
export type Theme = (typeof themes)[number];
export const interfaceScales = [80, 90, 100, 110, 125, 150];
export interface Palette { id: string; name: string; bg: string; surface: string; text: string; accent: string; light?: boolean }
export const palettes: Palette[] = [
  { id: "mono", name: "Noxtrail Mono", bg: "#090909", surface: "#151515", text: "#f3f3f3", accent: "#e5e5e5" },
  { id: "tokyo", name: "Tokyo Neon", bg: "#1a1b26", surface: "#24283b", text: "#c0caf5", accent: "#7aa2f7" },
  { id: "dracula", name: "Dracula Velvet", bg: "#282a36", surface: "#343746", text: "#f8f8f2", accent: "#bd93f9" },
  { id: "matcha", name: "Matcha Garden", bg: "#202b27", surface: "#2c3932", text: "#d8e1d8", accent: "#8ab58a" },
  { id: "houston", name: "Houston Orbit", bg: "#17191e", surface: "#23252d", text: "#e5e7eb", accent: "#6366f1" },
  { id: "ayu-dark", name: "Ayu Midnight", bg: "#0b0e14", surface: "#14191f", text: "#bfbdb6", accent: "#39bae6" },
  { id: "ayu-light", name: "Ayu Daylight", bg: "#fafafa", surface: "#f0f0f0", text: "#575f66", accent: "#e69500", light: true },
  { id: "latte", name: "Latte Cream", bg: "#eff1f5", surface: "#e6e9ef", text: "#4c4f69", accent: "#8839ef", light: true },
  { id: "mocha", name: "Mocha Night", bg: "#1e1e2e", surface: "#313244", text: "#cdd6f4", accent: "#cba6f7" },
  { id: "nord", name: "Nord Frost", bg: "#2e3440", surface: "#3b4252", text: "#eceff4", accent: "#88c0d0" },
  { id: "gruvbox-dark", name: "Gruvbox Ember", bg: "#282828", surface: "#3c3836", text: "#ebdbb2", accent: "#fe8019" },
  { id: "gruvbox-light", name: "Gruvbox Sand", bg: "#fbf1c7", surface: "#ebdbb2", text: "#3c3836", accent: "#af3a03", light: true },
  { id: "solarized-dark", name: "Solar Deep", bg: "#002b36", surface: "#073642", text: "#93a1a1", accent: "#268bd2" },
  { id: "solarized-light", name: "Solar Paper", bg: "#fdf6e3", surface: "#eee8d5", text: "#586e75", accent: "#268bd2", light: true },
  { id: "one-dark", name: "One Graphite", bg: "#21252b", surface: "#282c34", text: "#abb2bf", accent: "#61afef" },
  { id: "monokai", name: "Monokai Studio", bg: "#221f22", surface: "#2d2a2e", text: "#fcfcfa", accent: "#a9dc76" },
  { id: "rose-pine", name: "Rosé Forest", bg: "#191724", surface: "#26233a", text: "#e0def4", accent: "#c4a7e7" },
  { id: "rose-dawn", name: "Rosé Dawn", bg: "#faf4ed", surface: "#fffaf3", text: "#575279", accent: "#907aa9", light: true },
  { id: "github-dark", name: "Code Night", bg: "#0d1117", surface: "#161b22", text: "#e6edf3", accent: "#58a6ff" },
  { id: "github-light", name: "Code Day", bg: "#ffffff", surface: "#f6f8fa", text: "#1f2328", accent: "#0969da", light: true },
];
export interface Appearance { theme: Theme; palette: string; scale: number; animations: boolean; customPalettes: Palette[] }
const KEY = "noxtrail.appearance";
const EVENT = "noxtrail-appearance-changed";
function read(): Appearance {
  let value: Partial<Appearance> = {};
  try { value = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { /* Retain legacy preferences. */ }
  const theme = value.theme ?? localStorage.getItem("noxtrail.theme");
  const customPalettes = Array.isArray(value.customPalettes) ? value.customPalettes.filter(isLocalPalette) : [];
  return {
    theme: themes.includes(theme as Theme) ? theme as Theme : "dark",
    palette: [...palettes, ...customPalettes].some(p => p.id === value.palette) ? value.palette! : "mono",
    scale: interfaceScales.includes(value.scale!) ? value.scale! : 100,
    animations: value.animations !== false,
    customPalettes,
  };
}
function isLocalPalette(value: unknown): value is Palette {
  if (!value || typeof value !== "object") return false;
  const p = value as Palette;
  return typeof p.id === "string" && /^local-[a-z0-9-]+$/.test(p.id) && typeof p.name === "string" && p.name.trim().length > 0 && p.name.length <= 60
    && (p.light === undefined || typeof p.light === "boolean")
    && [p.bg, p.surface, p.text, p.accent].every(c => typeof c === "string" && /^#[a-f0-9]{6}$/i.test(c));
}
function primaryInk(hex: string) {
  const rgb = hex.slice(1).match(/../g)!.map(x => {
    const c = parseInt(x, 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179 ? "#101114" : "#ffffff";
}
/** Local appearance preferences shared by the shell and settings page. */
export function useAppearance() {
  const [appearance, setAppearance] = useState(read);
  useEffect(() => {
    const sync = () => setAppearance(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const palette = [...palettes, ...appearance.customPalettes].find(p => p.id === appearance.palette)!;
    const apply = () => {
      const mode = appearance.theme === "custom" ? (palette.light ? "light" : "dark")
        : appearance.theme === "system" ? (media.matches ? "light" : "dark") : appearance.theme;
      root.dataset.theme = mode;
      root.dataset.motion = appearance.animations && !reduced.matches ? "on" : "off";
      root.style.setProperty("--ui-scale", String(appearance.scale / 100));
      root.style.setProperty("zoom", String(appearance.scale / 100));
      const mix = (n: number) => `color-mix(in srgb, ${palette.text} ${n}%, ${palette.surface})`;
      const values: Record<string, string> = {
        bg: palette.bg, surface: palette.surface, text: palette.text, accent: palette.accent,
        raised: mix(6), hover: mix(11), line: mix(9), "line-strong": mix(25),
        "text-dim": mix(65), "text-faint": mix(50),
        "accent-dim": `color-mix(in srgb, ${palette.accent} 16%, ${palette.surface})`,
        "accent-hover": `color-mix(in srgb, ${palette.accent} 85%, ${palette.text})`,
        "active-text": palette.accent, "primary-ink": primaryInk(palette.accent),
      };
      Object.entries(values).forEach(([key, value]) => {
        if (appearance.theme === "custom") root.style.setProperty(`--${key}`, value);
        else root.style.removeProperty(`--${key}`);
      });
      if (isDesktop) void getCurrentWindow().setTheme(appearance.theme === "system" ? null : mode).catch(() => {});
    };
    apply();
    media.addEventListener("change", apply);
    reduced.addEventListener("change", apply);
    return () => { media.removeEventListener("change", apply); reduced.removeEventListener("change", apply); };
  }, [appearance]);
  const update = (patch: Partial<Appearance>) => {
    const next = { ...read(), ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    localStorage.setItem("noxtrail.theme", next.theme);
    window.dispatchEvent(new Event(EVENT));
  };
  return [appearance, update] as const;
}
export function useTheme(): [Theme, (t: Theme) => void] {
  const [appearance, update] = useAppearance();
  return [appearance.theme, theme => update({ theme })];
}
