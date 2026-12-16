import {
	type Client,
	type ClientCreateInput,
	type ClientListResponse,
	type ClientUpdateInput,
	createClient as createClientQuery,
	deleteClient as deleteClientQuery,
	getClient,
	getClients as getClientsQuery,
	type PaginationRequest,
	updateClient as updateClientQuery,
} from "@repo/data-ops/client";
import { AppError, isUniqueViolation, type Result } from "@repo/data-ops/errors";

const clientNotFound = () => new AppError("Client not found", "NOT_FOUND", 404);
const emailTaken = () => new AppError("Email already exists", "CONFLICT", 409, "email");

export async function getClients(params: PaginationRequest): Promise<Result<ClientListResponse>> {
	const data = await getClientsQuery(params);
	return { ok: true, data };
}

export async function getClientById(id: string): Promise<Result<Client>> {
	const client = await getClient(id);
	if (!client) return { ok: false, error: clientNotFound() };
	return { ok: true, data: client };
}

export async function createClient(data: ClientCreateInput): Promise<Result<Client>> {
	try {
		const client = await createClientQuery(data);
		return { ok: true, data: client };
	} catch (error) {
		if (isUniqueViolation(error)) return { ok: false, error: emailTaken() };
		throw error;
	}
}

export async function updateClient(id: string, data: ClientUpdateInput): Promise<Result<Client>> {
	try {
		const client = await updateClientQuery(id, data);
		if (!client) return { ok: false, error: clientNotFound() };
		return { ok: true, data: client };
	} catch (error) {
		if (isUniqueViolation(error)) return { ok: false, error: emailTaken() };
		throw error;
	}
}

export async function deleteClient(id: string): Promise<Result<null>> {
	const deleted = await deleteClientQuery(id);
	if (!deleted) return { ok: false, error: clientNotFound() };
	return { ok: true, data: null };
}
