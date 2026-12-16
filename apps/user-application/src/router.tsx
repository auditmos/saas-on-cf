import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import * as TanstackQuery from "./integrations/tanstack-query/root-provider";

// Import the generated route tree
import { routeTree } from "./routeTree.gen";

// Create a new router instance
export const getRouter = () => {
	const rqContext = TanstackQuery.getContext();

	const router = createRouter({
		routeTree,
		context: { ...rqContext },
		defaultPreload: "intent",
		defaultPreloadStaleTime: 0,
	});

	// Also wraps the app in QueryClientProvider for rqContext.queryClient.
	setupRouterSsrQueryIntegration({ router, queryClient: rqContext.queryClient });

	return router;
};
