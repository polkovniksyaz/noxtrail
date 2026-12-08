# Contributed personas

One real machine per file. The file name is the persona's id.

Serve `tools/detect-suite` locally and open `probe.html` in Chrome.
Press «Снять отпечаток» → «Скачать JSON», then attach the file to the persona
issue form in the Noxtrail repository, if one is configured.
A workflow converts it, checks it and opens the pull request under your handle
(`contributed_by`), with what you said the machine was (`machine`). The other
ways — **Settings → Add this machine to the catalogue** in the desktop, or
`tools/detect-suite/capture-chrome.sh` + `noxtrail-detect persona` — end in the same
form or in a pull request of your own.

**Somebody sent you the file and has no GitHub account?** Drop it into the
form yourself with their name in the machine field — or, without GitHub at
all: `tools/persona-from-file.sh <capture.json> "<what machine>" "<who>"`
converts, redacts, names, checks and leaves the file here ready to commit.

Before opening a pull request, run what CI runs:

```bash
cargo run -p noxtrail-detect -- personas-check
```

It refuses a file that does not parse, fails `validate()`, reuses an id, claims
`source: "measured"` (reserved for the two machines the maintainers dumped and
checked by hand — a contribution says `"capture"`), sits below the rarity floor,
or carries anything network-shaped.

**A persona is a machine's fingerprint.** Publishing one publishes how that
computer looks to every website. Capture from a machine that does not run live
accounts.

Weights are not "how many people sent this": contributors are not a sample of
the population, and a catalogue weighted by them would seat accounts on
enthusiasts' hardware more often than the world does. The converter writes
0.01; a maintainer adjusts it from public distributions (Steam Hardware Survey
for GPUs, StatCounter for screens) when merging.
