import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";

interface FormInputProps
	extends Omit<ComponentProps<"input">, "id" | "aria-invalid" | "aria-describedby"> {
	/** Unique in the document: the label points at it, and the messages' ids start with it. */
	id: string;
	label: string;
	/** The form's own validator messages for this input: `field.state.meta.errors`. */
	errors?: readonly unknown[];
	/** The server's message `placeError` (or `usePlacedError`) put under this input. */
	serverMessage?: string;
}

interface Message {
	id: string;
	text: string;
}

function messagesOf(id: string, errors: readonly unknown[], serverMessage: string | undefined) {
	const messages: Message[] = errors
		.filter((error) => error !== undefined && error !== null && error !== "")
		.map((error, index) => ({ id: `${id}-error-${index}`, text: String(error) }));
	if (serverMessage) messages.push({ id: `${id}-server-error`, text: serverMessage });
	return messages;
}

/**
 * One input with its label and every message about it: the validator's, then
 * the server's. Each message is announced (`role="alert"`) and named in the
 * input's `aria-describedby`; with any message the input is `aria-invalid`.
 */
export function FormInput({
	id,
	label,
	errors = [],
	serverMessage,
	...inputProps
}: FormInputProps) {
	const messages = messagesOf(id, errors, serverMessage);
	const invalid = messages.length > 0;

	return (
		<div className="space-y-1">
			<label htmlFor={id} className="text-sm font-medium text-foreground">
				{label}
			</label>
			<Input
				{...inputProps}
				id={id}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid ? messages.map((message) => message.id).join(" ") : undefined}
			/>
			{messages.map((message) => (
				<p key={message.id} id={message.id} role="alert" className="text-destructive text-sm">
					{message.text}
				</p>
			))}
		</div>
	);
}
