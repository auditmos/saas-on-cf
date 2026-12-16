import { AppError, type ErrorCode } from "@repo/data-ops/errors";
import { createSerializationAdapter } from "@tanstack/react-router";

interface SerializedAppError {
	message: string;
	code: ErrorCode;
	status: number;
	field?: string;
}

/**
 * Carries an `AppError`'s message, code, status and field from a server
 * function to the browser. Start places it ahead of router-core's
 * `ShallowErrorPlugin`, which would otherwise keep only the message.
 */
export const appErrorAdapter = createSerializationAdapter({
	key: "AppError",
	test: (value: unknown): value is AppError => value instanceof AppError,
	toSerializable: ({ message, code, status, field }: AppError): SerializedAppError =>
		field === undefined ? { message, code, status } : { message, code, status, field },
	fromSerializable: ({ message, code, status, field }: SerializedAppError) =>
		new AppError(message, code, status, field),
});
