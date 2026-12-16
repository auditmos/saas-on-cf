# Keep Biome pinned exactly and report it monthly

2026-12-16

## Decision

`@biomejs/biome` stays an exact pin in the root `package.json`. The monthly `Deps major report` workflow (`scripts/major-update-report.ts`) lists every exact pin that has fallen behind, as kind "exact pin", in the same tracking issue as majors and pre-1.0 minors.

## Context

taze skips any specifier that starts with a digit, in every mode, so the weekly `Deps update` job never touched Biome. It sat on 2.4.4 while 2.6 shipped, and nothing said so. That job runs `lint:ci` before it opens its PR.

## Alternatives considered

- Loosen the pin to `^2.x`, so the weekly job takes Biome bumps itself.
- Set `includeLocked: true` in `taze.config.ts`, so taze bumps every exact pin.
- Leave it as it was.

## Reasoning

A Biome minor can change formatting (2.6 sorts `export { }` names and re-lays out `it.each` tables) and add recommended rules (2.6 added `noComponentHookFactories`). Either fails `lint:ci` in the weekly job, and that blocks the PR for every other bump in the same run. The `$schema` URL in `biome.json` also names one exact version, and `biome migrate --write` is what updates it. A pin plus a report keeps the weekly job green and still says when Biome is behind.

## Trade-offs accepted

Biome updates arrive by hand, at most a month after the report names them: bump the pin, `pnpm install`, `pnpm exec biome migrate --write`, `pnpm run lint:fix`, then the usual checks. The report opens no PR.
