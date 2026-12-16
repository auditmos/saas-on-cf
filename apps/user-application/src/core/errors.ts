import { AppError as ContractAppError, type ErrorCode } from "@repo/data-ops/errors";
import { createSerializationAdapter } from "@tanstack/react-router";

export class AppError extends Error {
	constructor(
		message: string,
		public code: string,
		public status?: number,
		public field?: string,
	) {
		super(message);
		this.name = "AppError";
	}
}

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
	test: (value: unknown): value is ContractAppError => value instanceof ContractAppError,
	toSerializable: ({ message, code, status, field }: ContractAppError): SerializedAppError =>
		field === undefined ? { message, code, status } : { message, code, status, field },
	fromSerializable: ({ message, code, status, field }: SerializedAppError) =>
		new ContractAppError(message, code, status, field),
});
