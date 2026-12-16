export {
	createClient,
	deleteClient,
	getClient,
	getClients,
	updateClient,
} from "./queries";
export type {
	Client,
	ClientCreateInput,
	ClientListResponse,
	ClientUpdateInput,
	PaginationMeta,
	PaginationRequest,
} from "./schema";
export {
	ClientCreateRequestSchema,
	ClientListResponseSchema,
	ClientSchema,
	ClientUpdateRequestSchema,
	IdParamSchema,
	PaginationMetaSchema,
	PaginationRequestSchema,
} from "./schema";
export { clients } from "./table";
