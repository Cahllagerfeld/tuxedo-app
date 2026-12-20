# Upstream reference source

`effect/` is a read-only, squashed Git subtree used by the
[Effect patterns skill](../.agents/skills/effect-patterns/SKILL.md). It is reference
material; the application uses its installed packages. Application type checks,
formatting, source scanning, tests, and packaging exclude this directory through
explicit exclusions or application-only input paths.

- Upstream: https://github.com/Effect-TS/effect.git
- Imported commit: `97bb35b0d030a3423dd7ddb3517adfe7a1e4592b`
- Effect package version in this snapshot: `4.2.1`

## Updating

Effect dependencies are pinned once, in the `effect` catalog in
`pnpm-workspace.yaml`. `pnpm check` runs `pnpm check:effect`, which fails unless
every catalog entry shares one version and this snapshot and its metadata match it.
When the catalog moves, choose the upstream `effect@<version>` tag commit. From the
project root with a clean working tree, run:

```sh
git subtree pull --prefix=.repos/effect https://github.com/Effect-TS/effect.git <commit> --squash
```

The subtree command creates a commit. Update the snapshot metadata above in a new
commit, verify the installed APIs against the imported source, and run the
project's required checks. Preserve the upstream license and source unchanged.
