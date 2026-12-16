import {
	type Client,
	type ClientCreateInput,
	ClientCreateRequestSchema,
	type ClientListResponse,
	ClientSchema,
	ClientUpdateRequestSchema,
	createClient,
	deleteClient,
	getClient,
	getClients,
	PaginationRequestSchema,
	updateClient,
} from "@repo/data-ops/client";
import { AppError, isUniqueViolation } from "@repo/data-ops/errors";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const clientNotFound = (): AppError => new AppError("Client not found", "NOT_FOUND", 404);

/** `write`'s result; a taken email becomes `CONFLICT`, anything else propagates to `serverFnErrors`. */
async function rejectTakenEmail<T>(write: Promise<T>): Promise<T> {
	try {
		return await write;
	} catch (error) {
		if (isUniqueViolation(error)) {
			throw new AppError("Email already exists", "CONFLICT", 409, "email");
		}
		throw error;
	}
}

// GET Client
const GetClientInput = z.object({ id: z.string().min(1) });

export const getClientDirect = createServerFn()
	.validator((data: z.infer<typeof GetClientInput>) => GetClientInput.parse(data))
	.handler(async (ctx): Promise<Client | null> => {
		const client = await getClient(ctx.data.id);
		return client ? ClientSchema.parse(client) : null;
	});

// GET Clients (paginated)
export const getClientsDirect = createServerFn()
	.validator((data: z.infer<typeof PaginationRequestSchema>) => PaginationRequestSchema.parse(data))
	.handler(async (ctx): Promise<ClientListResponse> => {
		return getClients(ctx.data);
	});

// CREATE Client
export const createClientDirect = createServerFn({ method: "POST" })
	.validator((data: unknown): ClientCreateInput => ClientCreateRequestSchema.parse(data))
	.handler(async (ctx): Promise<Client> => {
		const client = await rejectTakenEmail(createClient(ctx.data));
		return ClientSchema.parse(client);
	});

// UPDATE Client
const UpdateClientInput = z.object({
	id: z.string().min(1),
	data: ClientUpdateRequestSchema,
});

export const updateClientDirect = createServerFn({ method: "POST" })
	.validator((data: unknown) => UpdateClientInput.parse(data))
	.handler(async (ctx): Promise<Client> => {
		const { id, data: updateData } = ctx.data;

		if (!(await getClient(id))) throw clientNotFound();

		// Nothing back: the row went between the check and the write.
		const updated = await rejectTakenEmail(updateClient(id, updateData));
		if (!updated) throw clientNotFound();

		return ClientSchema.parse(updated);
	});

// DELETE Client
const DeleteClientInput = z.object({ id: z.string().min(1) });

export const deleteClientDirect = createServerFn({ method: "POST" })
	.validator((data: unknown) => DeleteClientInput.parse(data))
	.handler(async (ctx): Promise<void> => {
		const { id } = ctx.data;

		if (!(await getClient(id))) throw clientNotFound();

		// False: the row went between the check and the delete.
		if (!(await deleteClient(id))) throw clientNotFound();
	});
