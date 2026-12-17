import { afterEach, describe, expect, it, vi } from "vitest";
import { applySecurityHeaders } from "./security-headers";

// The rule (#83): under the dev server, connect-src also allows the origin the
// browser API client calls (VITE_DATA_SERVICE_URL, else http://localhost:8788).
// Only an absolute http: URL whose origin CSP can express as a host-source adds
// anything: https: is already allowed, and anything else adds nothing. A built
// app keeps today's policy whatever the URL. `DEV` is stubbed because Vitest
// sets it to true; a built app sees false.

const BASE = "'self' https:";

const csp = (connectSrc: string): string =>
	[
		"default-src 'self'",
		"script-src 'self' 'unsafe-inline' 'unsafe-eval'",
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' data: https:",
		"font-src 'self' data:",
		`connect-src ${connectSrc}`,
		"frame-ancestors 'none'",
		"base-uri 'self'",
		"form-action 'self'",
	].join("; ");

const OTHER_HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"Strict-Transport-Security": "max-age=31536000; includeSubDomains",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"X-Frame-Options": "DENY",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

interface Row {
	build: "dev server" | "built app";
	url: string | undefined;
	connectSrc: string;
}

const ROWS: Row[] = [
	// The issue's table.
	{ build: "dev server", url: undefined, connectSrc: `${BASE} http://localhost:8788` },
	{ build: "dev server", url: "", connectSrc: `${BASE} http://localhost:8788` },
	{
		build: "dev server",
		url: "http://127.0.0.1:9000",
		connectSrc: `${BASE} http://127.0.0.1:9000`,
	},
	{
		build: "dev server",
		url: "http://localhost:9000/api/",
		connectSrc: `${BASE} http://localhost:9000`,
	},
	{ build: "dev server", url: "https://api.example.com", connectSrc: BASE },
	{ build: "dev server", url: "not a url", connectSrc: BASE },
	{ build: "built app", url: undefined, connectSrc: BASE },
	{ build: "built app", url: "http://localhost:8788", connectSrc: BASE },
	// Further forms of the same rule.
	{ build: "built app", url: "", connectSrc: BASE },
	{ build: "built app", url: "http://127.0.0.1:9000", connectSrc: BASE },
	{
		build: "dev server",
		url: "HTTP://LOCALHOST:9000",
		connectSrc: `${BASE} http://localhost:9000`,
	},
	{
		build: "dev server",
		url: "http://user:secret@localhost:9000/api?x=1#y",
		connectSrc: `${BASE} http://localhost:9000`,
	},
	{ build: "dev server", url: "http://localhost:80", connectSrc: `${BASE} http://localhost` },
	{ build: "dev server", url: "https://localhost:8788", connectSrc: BASE },
	{ build: "dev server", url: "/api", connectSrc: BASE },
	{ build: "dev server", url: "//localhost:9000", connectSrc: BASE },
	{ build: "dev server", url: "localhost:9000", connectSrc: BASE },
	{ build: "dev server", url: "ws://localhost:9000", connectSrc: BASE },
	{ build: "dev server", url: "ftp://localhost:9000", connectSrc: BASE },
	// An origin CSP cannot express as a host-source would break the header or be ignored.
	{ build: "dev server", url: "http://a;b.example:9000", connectSrc: BASE },
	{ build: "dev server", url: "http://a,b.example", connectSrc: BASE },
	{ build: "dev server", url: "http://a'b.example", connectSrc: BASE },
	{ build: "dev server", url: "http://[::1]:9000", connectSrc: BASE },
	{ build: "dev server", url: "http://my_host:9000", connectSrc: BASE },
];

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("applySecurityHeaders connect-src", () => {
	it.each(ROWS)("$build, VITE_DATA_SERVICE_URL=$url: connect-src $connectSrc", async (row) => {
		vi.stubEnv("DEV", row.build === "dev server");
		vi.stubEnv("VITE_DATA_SERVICE_URL", row.url);

		const res = applySecurityHeaders(new Response("ok", { status: 200 }));

		expect(res.status).toBe(200);
		expect(await res.text()).toBe("ok");
		expect(res.headers.get("Content-Security-Policy")).toBe(csp(row.connectSrc));
		for (const [name, value] of Object.entries(OTHER_HEADERS)) {
			expect(res.headers.get(name)).toBe(value);
		}
	});
});
