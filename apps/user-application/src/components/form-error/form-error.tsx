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
