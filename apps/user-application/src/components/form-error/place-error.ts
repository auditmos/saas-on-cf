import { AppError } from "@repo/data-ops/errors";
import { useState } from "react";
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
 * `ApiError` (data-service's id) or an `AppError` (the server-function
 * boundary's) with one. The page alerts and the root catch boundary both show it.
 */
export function errorAlert(error: unknown): FormAlert {
	if (!(error instanceof Error)) return { message: UNEXPECTED, reference: null };
	const requestId =
		error instanceof ApiError || error instanceof AppError ? error.requestId : undefined;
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

/** A form's placed error, and how to tell it an input changed. */
export interface PlacedFormError<Input extends string> extends PlacedError<Input> {
	/** Call from `input`'s `onChange`: its server message goes until a later submit fails with one. */
	changed: (input: Input) => void;
}

/** The inputs changed since `error` arrived. */
interface Changed<Input extends string> {
	error: unknown;
	inputs: readonly Input[];
}

/**
 * `placeError` for a form: a field's server message goes once the user changes
 * that input, and does not come back while the same error stands. A later
 * failed submit is a new error object, so its message shows again. The
 * whole-form alert stays until the next submit.
 */
export function usePlacedError<Input extends string>(
	error: unknown,
	inputs: readonly Input[],
): PlacedFormError<Input> {
	const [changedSince, setChangedSince] = useState<Changed<Input>>({ error, inputs: [] });
	const placed = placeError(error, inputs);
	const gone = changedSince.error === error ? changedSince.inputs : [];

	const fields: Partial<Record<Input, string>> = {};
	for (const input of inputs) {
		const message = placed.fields[input];
		if (message !== undefined && !gone.includes(input)) fields[input] = message;
	}

	const changed = (input: Input) => {
		if (placed.fields[input] === undefined) return;
		setChangedSince((previous) => {
			if (previous.error !== error) return { error, inputs: [input] };
			if (previous.inputs.includes(input)) return previous;
			return { error, inputs: [...previous.inputs, input] };
		});
	};

	return { fields, form: placed.form, changed };
}
