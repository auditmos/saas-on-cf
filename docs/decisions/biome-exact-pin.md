# Keep Biome pinned exactly

2026-12-16, revised 2026-12-29

## Decision

`@biomejs/biome` stays an exact pin in the root `package.json`, bumped by hand.

**(2026-12-29)** Nothing reminds anyone that the pin has fallen behind. The monthly `Deps report` workflow (`.github/workflows/deps-report.yml`, `scripts/deps-report.ts`) lists major upgrades only, so it names Biome when a new major ships and says nothing of a minor or a patch. The report it replaced (`Deps major report`) also listed every exact pin that had fallen behind; the one shared by the four templates does not.

## Context

taze skips any specifier that starts with a digit, in every mode, so the weekly `Deps update` job never touched Biome. It sat on 2.4.4 while 2.6 shipped, and nothing said so.

**(2026-12-29)** The weekly job runs no check itself: it opens its pull request, and CI (`lint:ci` included) runs on that branch.

## Alternatives considered

- Loosen the pin to `^2.x`, so the weekly job takes Biome bumps itself.
- Set `includeLocked: true` in `taze.config.ts`, so taze bumps every exact pin.
- Leave it as it was.

## Reasoning

A Biome minor can change formatting (2.6 sorts `export { }` names and re-lays out `it.each` tables) and add recommended rules (2.6 added `noComponentHookFactories`). Either fails `lint:ci` on the weekly pull request, and that holds back every other bump in it until someone reformats the tree. The `$schema` URL in `biome.json` also names one exact version, and `biome migrate --write` is what updates it. A pin keeps the weekly pull request green.

## Trade-offs accepted

Biome updates arrive by hand, and only when someone thinks to look: `pnpm outdated @biomejs/biome` says whether the pin is behind. Then bump the pin, `pnpm install`, `pnpm exec biome migrate --write`, `pnpm run lint:fix`, and the usual checks.
