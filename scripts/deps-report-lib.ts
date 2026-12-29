/**
 * Which installed dependencies have a major upgrade waiting, and what the one
 * tracking issue should say about them. Pure: deps-report.ts talks to pnpm and
 * gh.
 *
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 */

import { createHash } from "node:crypto";

export class DepsReportError extends Error {
	override name = "DepsReportError";
}

/** One entry of `pnpm outdated -r --format json`, as far as the report reads it. */
interface OutdatedEntry {
	current: string;
	latest: string;
	dependentPackages?: { name: string }[];
}

export interface MajorUpgrade {
	name: string;
	current: string;
	latest: string;
	/** The workspace packages that depend on it. */
	packages: string[];
}

export interface Report {
	title: string;
	body: string;
	count: number;
	/** Identifies the outstanding set, so a re-run can tell the same news from new news. */
	fingerprint: string;
}

/** An open issue the job opened earlier. */
export interface OpenReport {
	number: number;
	body: string;
}

export type IssueAction =
	| { action: "none" }
	| { action: "create" }
	| { action: "update"; issue: number }
	| { action: "skip"; issue: number }
	| { action: "close"; issue: number };

export const REPORT_TITLE = "chore(deps): major upgrades available";
const MARKER = "deps-report";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The output of `pnpm outdated -r --format json`. Anything else throws: an unreadable scan is not an empty one. */
export function parseOutdated(json: string): Record<string, OutdatedEntry> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		throw new DepsReportError("pnpm outdated did not print JSON");
	}
	if (!isRecord(parsed)) throw new DepsReportError("pnpm outdated printed JSON of another shape");

	const entries: Record<string, OutdatedEntry> = {};
	for (const [name, entry] of Object.entries(parsed)) {
		if (!isRecord(entry) || typeof entry.current !== "string" || typeof entry.latest !== "string") {
			throw new DepsReportError(`pnpm outdated: ${name} has no current and latest version`);
		}
		const dependents = Array.isArray(entry.dependentPackages) ? entry.dependentPackages : [];
		entries[name] = {
			current: entry.current,
			latest: entry.latest,
			dependentPackages: dependents.filter(
				(dependent): dependent is { name: string } =>
					isRecord(dependent) && typeof dependent.name === "string",
			),
		};
	}
	return entries;
}

function numbersOf(version: string): number[] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
	return match ? match.slice(1).map(Number) : null;
}

/**
 * Whether `latest` is outside the caret range of `current`, which is where the
 * weekly minor-and-patch job stops. Below 1.0 the breaking position moves
 * right: 0.7 → 0.9 counts, and so does 0.0.3 → 0.0.4.
 */
function isMajor(current: string, latest: string): boolean {
	const from = numbersOf(current);
	const to = numbersOf(latest);
	if (!from || !to) return false;
	const leading = from.findIndex((part) => part > 0);
	const width = leading === -1 ? from.length : leading + 1;
	for (let i = 0; i < width; i++) {
		const difference = (to[i] ?? 0) - (from[i] ?? 0);
		if (difference !== 0) return difference > 0;
	}
	return false;
}

/** The dependencies a major behind, by name. */
export function findMajors(outdated: Record<string, OutdatedEntry>): MajorUpgrade[] {
	return Object.entries(outdated)
		.filter(([, entry]) => isMajor(entry.current, entry.latest))
		.map(([name, entry]) => ({
			name,
			current: entry.current,
			latest: entry.latest,
			packages: (entry.dependentPackages ?? []).map((dependent) => dependent.name).sort(),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function fingerprintOf(majors: MajorUpgrade[]): string {
	const canonical = majors.map((major) => `${major.name}@${major.current}->${major.latest}`);
	return createHash("sha256").update(canonical.join("|")).digest("hex").slice(0, 12);
}

/** The rows as a Markdown table, with a "Used by" column only in a repository of several packages. */
export function renderTable(majors: MajorUpgrade[]): string {
	const several = new Set(majors.flatMap((major) => major.packages)).size > 1;
	const cells = (major: MajorUpgrade): string[] => [
		`\`${major.name}\``,
		`\`${major.current}\``,
		`\`${major.latest}\``,
		...(several ? [major.packages.map((name) => `\`${name}\``).join(", ") || "—"] : []),
	];
	const header = ["Package", "Installed", "Latest", ...(several ? ["Used by"] : [])];
	return [header, header.map(() => "---"), ...majors.map(cells)]
		.map((row) => `| ${row.join(" | ")} |`)
		.join("\n");
}

export function renderReport(majors: MajorUpgrade[]): Report {
	const fingerprint = fingerprintOf(majors);
	const body = [
		`<!-- ${MARKER}:${fingerprint} -->`,
		"",
		`${majors.length} ${majors.length === 1 ? "dependency has" : "dependencies have"} a major upgrade available.`,
		"",
		renderTable(majors),
		"",
		"The weekly `Deps update` job takes minor and patch releases only, so these",
		"wait for a person: a major can break the build, and below 1.0 a minor can.",
		"",
		"```bash",
		"pnpm run deps:major          # what a major update would change",
		"pnpm run deps:major:update   # write the new ranges, then read the changelogs",
		"pnpm install",
		"```",
		"",
		"Then run the checks CI runs. The monthly `Deps report` job rewrites this issue",
		"when the list changes and closes it once the list is empty.",
	].join("\n");
	return { title: REPORT_TITLE, body, count: majors.length, fingerprint };
}

/** Whether the job wrote `body`: its issues carry the marker, whatever their label says. */
export function isReport(body: string): boolean {
	return body.includes(`<!-- ${MARKER}:`);
}

function fingerprintIn(body: string): string | undefined {
	return new RegExp(`<!-- ${MARKER}:([0-9a-f]+) -->`).exec(body)?.[1];
}

/** One tracking issue, rewritten in place: a fresh one every month teaches people to ignore it. */
export function planIssueAction(open: OpenReport[], report: Report): IssueAction {
	const [existing] = open;
	if (!existing) return report.count === 0 ? { action: "none" } : { action: "create" };
	if (report.count === 0) return { action: "close", issue: existing.number };
	return fingerprintIn(existing.body) === report.fingerprint
		? { action: "skip", issue: existing.number }
		: { action: "update", issue: existing.number };
}
