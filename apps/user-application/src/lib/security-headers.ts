import { dataServiceUrl } from "./data-service-url";

// CSP 3 host-source with a port, the only form the origin can be written in here.
const HTTP_HOST_SOURCE = /^http:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.?(:[0-9]+)?$/;

// Under the dev server the browser API client calls http://localhost:8788 (or
// VITE_DATA_SERVICE_URL), which 'self' and https: do not cover. A built app
// never widens its policy.
const connectSrc = (): string => {
	const sources = "'self' https:";
	if (!import.meta.env.DEV) return sources;
	const origin = URL.parse(dataServiceUrl())?.origin ?? "";
	return HTTP_HOST_SOURCE.test(origin) ? `${sources} ${origin}` : sources;
};

export const applySecurityHeaders = (response: Response): Response => {
	const headers = new Headers(response.headers);
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
	headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	headers.set("X-Frame-Options", "DENY");
	headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
	headers.set(
		"Content-Security-Policy",
		[
			"default-src 'self'",
			"script-src 'self' 'unsafe-inline' 'unsafe-eval'",
			"style-src 'self' 'unsafe-inline'",
			"img-src 'self' data: https:",
			"font-src 'self' data:",
			`connect-src ${connectSrc()}`,
			"frame-ancestors 'none'",
			"base-uri 'self'",
			"form-action 'self'",
		].join("; "),
	);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
};
