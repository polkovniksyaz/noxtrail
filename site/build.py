#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build the static Noxtrail site and optionally include a local installer."""

import argparse
from html import escape
from pathlib import Path
import re
import shutil

SITE = Path(__file__).resolve().parent
SOURCE = SITE.parent
COPY = {
    "ru": {
        "TAGLINE": "Браузер с отдельными профилями",
        "DESCRIPTION": "Управляйте профилями, прокси и расширениями в одном окне.",
        "FEATURES": "Возможности Noxtrail",
        "PROFILES": "Профили",
        "PROFILES_DESCRIPTION": "Храните сеансы и настройки раздельно и запускайте нужный профиль из списка.",
        "LINKS": "Ссылки из приложений",
        "LINKS_DESCRIPTION": "Назначьте Noxtrail браузером по умолчанию в Windows и выбирайте профиль при открытии ссылки.",
        "NETWORK": "Прокси и расширения",
        "NETWORK_DESCRIPTION": "Назначайте сеть и расширения для каждого профиля.",
        "FORK": "Форк сделал",
        "SOURCE": "Исходный проект Fury Browser",
        "AUTHOR": "Богдан Шаповалов",
        "download": "Скачать для Windows",
        "unavailable": "Установщик ещё не опубликован.",
    },
    "en": {
        "TAGLINE": "A browser with separate profiles",
        "DESCRIPTION": "Manage profiles, proxies, and extensions in one window.",
        "FEATURES": "Noxtrail features",
        "PROFILES": "Profiles",
        "PROFILES_DESCRIPTION": "Keep sessions and settings separate and launch the profile you need from the list.",
        "LINKS": "Links from other apps",
        "LINKS_DESCRIPTION": "Set Noxtrail as the Windows default browser and choose a profile when opening a link.",
        "NETWORK": "Proxies and extensions",
        "NETWORK_DESCRIPTION": "Assign network and extension settings to each profile.",
        "FORK": "Fork by",
        "SOURCE": "Original Fury Browser project",
        "AUTHOR": "Bogdan Shapovalov",
        "download": "Download for Windows",
        "unavailable": "The installer has not been published yet.",
    },
}


def build(output, installer, check):
    manifest = (SOURCE / "Cargo.toml").read_text(encoding="utf-8")
    match = re.search(r'^\[workspace\.package\][^\[]*?^version\s*=\s*"([\w.+-]+)"', manifest, re.M)
    if not match:
        raise SystemExit("No workspace version in Cargo.toml.")
    version = match[1]
    filename = f"Noxtrail_{version}_x64-setup.exe"
    if installer and (not installer.is_file() or installer.name != filename):
        raise SystemExit(f"Expected a Windows installer named {filename}.")

    template = (SITE / "index.html").read_text(encoding="utf-8")
    pages = {}
    for language, words in COPY.items():
        russian = language == "ru"
        download = (
            f'<a class="download" href="{filename}" download>{escape(words["download"])}</a>'
            if installer else f'<p class="availability">{escape(words["unavailable"])}</p>'
        )
        name = "index.html" if russian else "en.html"
        values = {key: escape(value) for key, value in words.items()}
        values.update(LANG=language, HOME=name, OTHER_LANG="en" if russian else "ru",
                      OTHER_PAGE="en.html" if russian else "index.html",
                      OTHER_LABEL="English" if russian else "Русский", VERSION=version,
                      DOWNLOAD=download)
        pages[name] = re.sub(r"\{\{([A-Z_]+)\}\}", lambda token: values[token[1]], template)

    if not check:
        output.mkdir(parents=True, exist_ok=True)
        for name, page in pages.items():
            (output / name).write_text(page, encoding="utf-8")
        shutil.copyfile(SITE / "style.css", output / "style.css")
        shutil.copyfile(SOURCE / "desktop/src-tauri/icons/128x128.png", output / "icon.png")
        shutil.copyfile(SOURCE / "LICENSE", output / "LICENSE")
        shutil.copyfile(SOURCE / "NOTICE", output / "NOTICE")
        if installer:
            shutil.copyfile(installer, output / filename)
    print(f"Noxtrail {version}: Russian and English pages ready.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=SITE / "dist")
    parser.add_argument("--installer", type=Path)
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args()
    build(options.output, options.installer, options.check)
