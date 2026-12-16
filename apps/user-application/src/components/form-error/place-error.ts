import { AppError } from "@repo/data-ops/errors";
import { ApiError } from "@/core/errors";

/** A whole-form alert: the message, and "Request ID: <id>" when there is one to quote. */
export interface FormAlert {
	message: string;
	reference: string | null;
}

/** Where a failed request's message goes on a page with the given inputs. */
export interface PlacedError<Input extends string> {
	fields: Partial<Record<Input, string>>;
	form: FormAlert | null;
}

/** The update server functions wrap their input in `{ id, data }`, so their validator reports `data.<input>`. */
const UPDATE_WRAPPER = "data.";

function inputNamed<Input extends string>(
	field: string | undefined,
	inputs: readonly Input[],
): Input | undefined {
	if (field === undefined) return undefined;
	const exact = inputs.find((input) => input === field);
	if (exact !== undefined || !field.startsWith(UPDATE_WRAPPER)) return exact;
	const unwrapped = field.slice(UPDATE_WRAPPER.length);
	return inputs.find((input) => input === unwrapped);
}

const UNEXPECTED = "An unexpected error occurred";

/**
 * The whole-form alert for anything thrown: the error's message (a fallback
 * for a non-`Error` or an empty message), and "Request ID: <id>" when it is an
 * `ApiError` with one. The page alerts and the root catch boundary both show it.
 */
export function errorAlert(error: unknown): FormAlert {
	if (!(error instanceof Error)) return { message: UNEXPECTED, reference: null };
	const requestId = error instanceof ApiError ? error.requestId : undefined;
	return {
		message: error.message || UNEXPECTED,
		reference: requestId ? `Request ID: ${requestId}` : null,
	};
}

/**
 * The one placement rule of every form: an error whose `field` names one of
 * `inputs` (or is `data.<input>`) goes under that input; anything else is a
 * whole-form alert (`errorAlert`). `null` or `undefined` is no error.
 */
export function placeError<Input extends string>(
	error: unknown,
	inputs: readonly Input[],
): PlacedError<Input> {
	if (error === null || error === undefined) return { fields: {}, form: null };

	const field = error instanceof ApiError || error instanceof AppError ? error.field : undefined;
	const input = inputNamed(field, inputs);
	if (input !== undefined && error instanceof Error) {
		const fields: Partial<Record<Input, string>> = {};
		fields[input] = error.message;
		return { fields, form: null };
	}

	return { fields: {}, form: errorAlert(error) };
}
