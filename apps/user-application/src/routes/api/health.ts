import { env } from "cloudflare:workers";
import { logHealthCheckFailure } from "@repo/data-ops/errors";
import { checkDatabase, type LivenessResponse } from "@repo/data-ops/health";
import { createFileRoute } from "@tanstack/react-router";
import { fetchDataService } from "@/lib/data-service";

interface HealthResponse {
	status: "ok" | "degraded";
	env: string;
	service: string;
	time: string;
	database: string;
	dataServiceBinding: DataServiceStatus;
}

type DataServiceStatus = LivenessResponse | { status: "error"; message: string };

/** A fixed message: the failure's own goes to the log only, redacted (contract point 6). */
async function checkDataService(): Promise<DataServiceStatus> {
	try {
		const response = await fetchDataService("/health/live");
		return (await response.json()) as LivenessResponse;
	} catch (error) {
		logHealthCheckFailure({ check: "dataServiceBinding", error, env });
		return { status: "error", message: "Data service unreachable" };
	}
}

export const Route = createFileRoute("/api/health")({
	server: {
		handlers: {
			GET: async () => {
				const [dbStatus, dsResult] = await Promise.all([checkDatabase(env), checkDataService()]);

				const response: HealthResponse = {
					status: dbStatus === "connected" ? "ok" : "degraded",
					env: env.CLOUDFLARE_ENV,
					service: env.SERVICE_NAME,
					time: new Date().toISOString(),
					database: dbStatus,
					dataServiceBinding: dsResult,
				};

				return Response.json(response, {
					status: dbStatus === "connected" ? 200 : 503,
				});
			},
		},
	},
});
