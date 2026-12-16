import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { exampleMiddlewareWithContext } from "@/core/middleware/example-middleware";
import { parseInput } from "@/core/middleware/server-fn-errors";

// import { env } from "cloudflare:workers";

const baseFunction = createServerFn().middleware([exampleMiddlewareWithContext]);

const ExampleInputSchema = z.object({
	exampleKey: z.string().min(1),
});

type ExampleInput = z.infer<typeof ExampleInputSchema>;

export const examplefunction = baseFunction
	.validator((data: ExampleInput) => parseInput(ExampleInputSchema, data))
	.handler(async (_ctx) => {
		// console.log(`The Cloudflare Worker Environment: ${JSON.stringify(env)}`);
		return "Function executed successfully";
	});
