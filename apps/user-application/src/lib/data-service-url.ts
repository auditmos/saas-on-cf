// The data-service URL the browser API client calls, and the CSP allows under the
// dev server. The one place that reads VITE_DATA_SERVICE_URL and its fallback.
export const dataServiceUrl = (): string =>
	import.meta.env.VITE_DATA_SERVICE_URL || "http://localhost:8788";
