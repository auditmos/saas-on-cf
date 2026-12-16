import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { FormAlert } from "./place-error";

/** The whole-form alert `placeError` chose, or nothing. */
export function FormErrorAlert({ alert, title }: { alert: FormAlert | null; title?: string }) {
	if (!alert) return null;
	return (
		<Alert variant="destructive">
			{title && <AlertTitle>{title}</AlertTitle>}
			<AlertDescription>
				<p>{alert.message}</p>
				{alert.reference && <p className="select-all font-mono text-xs">{alert.reference}</p>}
			</AlertDescription>
		</Alert>
	);
}

/**
 * The message `placeError` put under one input, or nothing. `role="alert"`
 * makes a screen reader announce it, as it did the whole-form alert.
 */
export function FieldError({ message }: { message: string | undefined }) {
	if (!message) return null;
	return (
		<p role="alert" className="text-destructive text-sm">
			{message}
		</p>
	);
}
