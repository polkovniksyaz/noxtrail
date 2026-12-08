// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { useI18n } from "../i18n";

export function DownloadProgress({ received, total, mbps = 0, eta, stage }: {
  received: number; total?: number | null; mbps?: number; eta?: number | null; stage?: string;
}) {
  const { resolved } = useI18n();
  const ru = resolved === "ru";
  const percent = total ? Math.min(100, received * 100 / total) : null;
  const labels: Record<string, string> = {
    starting: ru ? "Подключение…" : "Connecting…",
    retrying: ru ? "Соединение прервалось. Повторяем…" : "Connection interrupted. Retrying…",
    checking: ru ? "Проверка обновлений…" : "Checking for updates…",
    downloading: ru ? "Загрузка" : "Downloading",
    verifying: ru ? "Проверка файла…" : "Verifying…",
    installing: ru ? "Установка…" : "Installing…",
    stopping: ru ? "Подготовка обновления…" : "Preparing update…",
    restarting: ru ? "Перезапуск…" : "Restarting…",
  };
  const remaining = eta == null ? (ru ? "Расчёт времени…" : "Estimating time…")
    : eta < 60 ? `${eta} ${ru ? "с осталось" : "s left"}`
    : `${Math.floor(eta / 60)} ${ru ? "мин" : "min"} ${eta % 60} ${ru ? "с осталось" : "s left"}`;
  return <div className="downloadProgress">
    <div className="downloadProgressHeading"><strong>{labels[stage ?? "downloading"] ?? stage}</strong><span>{percent == null ? "…" : `${percent.toFixed(1)} %`}</span></div>
    <progress max={total || 1} value={total ? Math.min(received, total) : undefined} aria-label={ru ? "Ход загрузки" : "Download progress"} />
    <div className="downloadProgressStats"><span>{(received / 1_048_576).toFixed(1)}{total ? ` / ${(total / 1_048_576).toFixed(1)}` : ""} {ru ? "МиБ" : "MiB"}</span>
      {stage === "downloading" && <><span>{mbps.toFixed(1)} {ru ? "Мбит/с" : "Mbit/s"}</span><span>{remaining}</span></>}
    </div>
  </div>;
}
