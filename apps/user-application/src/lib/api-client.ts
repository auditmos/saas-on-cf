// Browser-only data-service client — example of the public-HTTP access pattern.
//
// SSR / server functions: use core/functions/clients/binding.ts (service binding, no public hop).
// This module exists for the "browser → public API" demo (routes/_auth/dashboard/api/*).
//
// Auth: relies entirely on the Better Auth session cookie (credentials: "include").
// No bundled bearer token — re-introducing import.meta.env.VITE_API_TOKEN here would
// ship the gate to every browser. api-client.test.ts pins both invariants
// (credentials: include, no Authorization header), and api-token-not-in-bundle.test.ts
// pins the bundle-level guarantee.

import type {
	Client,
	ClientCreateInput,
	ClientListResponse,
	ClientUpdateInput,
	PaginationRequest,
} from "@repo/data-ops/client/schema";
import { toApiError } from "@/core/errors";
import { dataServiceUrl } from "./data-service-url";

const API_URL = dataServiceUrl();

const JSON_HEADERS: HeadersInit = { "Content-Type": "application/json" };
const CREDENTIALS: RequestCredentials = "include";

const handleResponse = async <T>(response: Response): Promise<T> => {
	if (!response.ok) throw await toApiError(response, "Request failed");
	return response.json();
};

// GET Client
export async function fetchClient(id: string): Promise<Client | null> {
	const response = await fetch(`${API_URL}/clients/${id}`, {
		method: "GET",
		headers: JSON_HEADERS,
		credentials: CREDENTIALS,
	});
	if (response.status === 404) return null;
	return handleResponse<Client>(response);
}

// GET Clients (paginated)
export async function fetchClients(params: PaginationRequest): Promise<ClientListResponse> {
	const searchParams = new URLSearchParams({
		limit: String(params.limit ?? 10),
		offset: String(params.offset ?? 0),
	});

	const response = await fetch(`${API_URL}/clients?${searchParams}`, {
		method: "GET",
		headers: JSON_HEADERS,
		credentials: CREDENTIALS,
	});

	return handleResponse<ClientListResponse>(response);
}

// CREATE Client
export async function createClientApi(data: ClientCreateInput): Promise<Client> {
	const response = await fetch(`${API_URL}/clients`, {
		method: "POST",
		headers: JSON_HEADERS,
		credentials: CREDENTIALS,
		body: JSON.stringify(data),
	});

	return handleResponse<Client>(response);
}

// UPDATE Client
export async function updateClientApi(id: string, data: ClientUpdateInput): Promise<Client> {
	const response = await fetch(`${API_URL}/clients/${id}`, {
		method: "PUT",
		headers: JSON_HEADERS,
		credentials: CREDENTIALS,
		body: JSON.stringify(data),
	});

	return handleResponse<Client>(response);
}

// DELETE Client
export async function deleteClientApi(id: string): Promise<void> {
	const response = await fetch(`${API_URL}/clients/${id}`, {
		method: "DELETE",
		headers: JSON_HEADERS,
		credentials: CREDENTIALS,
	});

	if (!response.ok) throw await toApiError(response, "Failed to delete client");
}
