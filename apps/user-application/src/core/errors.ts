import { AppError, type ErrorCode, isErrorCode } from "@repo/data-ops/errors";
import { createSerializationAdapter } from "@tanstack/react-router";

interface SerializedAppError {
	message: string;
	code: ErrorCode;
	status: number;
	field?: string;
	requestId?: string;
}

/**
 * Carries an `AppError`'s message, code, status, field and requestId from a
 * server function to the browser; a missing `field` or `requestId` stays
 * missing. Start places it ahead of router-core's `ShallowErrorPlugin`, which
 * would otherwise keep only the message.
 */
export const appErrorAdapter = createSerializationAdapter({
	key: "AppError",
	test: (value: unknown): value is AppError => value instanceof AppError,
	toSerializable: ({ message, code, status, field, requestId }: AppError): SerializedAppError => ({
		message,
		code,
		status,
		...(field === undefined ? {} : { field }),
		...(requestId === undefined ? {} : { requestId }),
	}),
	fromSerializable: ({ message, code, status, field, requestId }: SerializedAppError) => {
		const error = new AppError(message, code, status, field);
		if (requestId !== undefined) error.requestId = requestId;
		return error;
	},
});

/**
 * A failed call to data-service, rebuilt from the body its `onErrorHandler`
 * writes, so a page can branch on `status`, `code` and `field`. `requestId` is
 * the id data-service logged the request under: what a user quotes. Build it
 * with `toApiError`.
 */
export class ApiError extends Error {
	constructor(
		message: string,
		public readonly status: number,
		public readonly code?: ErrorCode,
		public readonly field?: string,
		public readonly requestId?: string,
	) {
		super(message);
		this.name = "ApiError";
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/**
 * Turns a non-OK response into an `ApiError`. The body is read defensively: a
 * gateway may answer with HTML or nothing, and then `fallback` becomes the
 * message while the real status is kept. The request id comes from the body,
 * else from the `X-Request-Id` header, which data-service sets on every
 * response.
 */
export async function toApiError(res: Response, fallback: string): Promise<ApiError> {
	const body: unknown = await res.json().catch(() => null);
	const fields = isRecord(body) ? body : {};
	const message = typeof fields.error === "string" && fields.error ? fields.error : fallback;
	const code = isErrorCode(fields.code) ? fields.code : undefined;
	const field = typeof fields.field === "string" ? fields.field : undefined;
	const requestId =
		typeof fields.requestId === "string"
			? fields.requestId
			: (res.headers.get("X-Request-Id") ?? undefined);
	return new ApiError(message, res.status, code, field, requestId);
}

interface SerializedApiError {
	message: string;
	status: number;
	code?: ErrorCode;
	field?: string;
	requestId?: string;
}

/**
 * Carries an `ApiError`'s five fields from a server function (a binding call)
 * to the browser, as `appErrorAdapter` does for an `AppError`.
 */
export const apiErrorAdapter = createSerializationAdapter({
	key: "ApiError",
	test: (value: unknown): value is ApiError => value instanceof ApiError,
	toSerializable: ({ message, status, code, field, requestId }: ApiError): SerializedApiError => ({
		message,
		status,
		code,
		field,
		requestId,
	}),
	fromSerializable: ({ message, status, code, field, requestId }: SerializedApiError) =>
		new ApiError(message, status, code, field, requestId),
});
