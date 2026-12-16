import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FieldError, FormErrorAlert, placeError } from "@/components/form-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClientApi } from "@/lib/api-client";
import { dataServiceUrl } from "@/lib/data-service-url";
import { clientKeys } from "@/lib/query-keys";

export const Route = createFileRoute("/_auth/dashboard/api/create")({
	component: ApiCreatePage,
});

const CLIENT_INPUTS = ["name", "surname", "email"] as const;

function ApiCreatePage() {
	const queryClient = useQueryClient();

	const mutation = useMutation({
		mutationFn: (data: { name: string; surname: string; email: string }) => createClientApi(data),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: clientKeys.all });
			form.reset();
		},
	});

	const form = useForm({
		defaultValues: { name: "", surname: "", email: "" },
		onSubmit: async ({ value }) => {
			mutation.reset();
			mutation.mutate(value);
		},
	});

	const placed = placeError(mutation.error, CLIENT_INPUTS);

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>Data Flow</CardTitle>
				</CardHeader>
				<CardContent>
					<pre className="bg-muted p-4 rounded text-sm overflow-x-auto">
						{`Browser (TanStack Form)
    │
    │ 1. Client validation → mutation.mutate()
    ▼
fetch('${dataServiceUrl()}/clients', {
  method: 'POST',
  credentials: 'include', // Better Auth session cookie, no bearer token
  body: JSON.stringify(data)
})
    │
    │ 2. HTTP POST (crosses public internet)
    ▼
data-service (Hono API)
    │
    │ 3. CORS check → authMiddleware → zValidator
    │    → clientService.createClient()
    ▼
Response → queryClient.invalidateQueries()`}
					</pre>
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>Create Client</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4">
					{mutation.isSuccess && (
						<Alert variant="success">
							<AlertTitle>Success</AlertTitle>
							<AlertDescription>
								Client "{mutation.data.name}" created (ID: {mutation.data.id})
							</AlertDescription>
						</Alert>
					)}

					<FormErrorAlert alert={placed.form} />

					<form
						onSubmit={(e) => {
							e.preventDefault();
							form.handleSubmit();
						}}
						className="space-y-4"
					>
						<form.Field
							name="name"
							validators={{
								onChange: ({ value }) => (!value ? "Name is required" : undefined),
							}}
						>
							{(field) => (
								<div className="space-y-1">
									<label htmlFor={field.name} className="text-sm font-medium">
										Name
									</label>
									<Input
										id={field.name}
										placeholder="John"
										value={field.state.value}
										onChange={(e) => field.handleChange(e.target.value)}
										onBlur={field.handleBlur}
									/>
									{field.state.meta.errors.map((error) => (
										<p key={String(error)} className="text-destructive text-sm">
											{error}
										</p>
									))}
									<FieldError message={placed.fields[field.name]} />
								</div>
							)}
						</form.Field>

						<form.Field
							name="surname"
							validators={{
								onChange: ({ value }) => (!value ? "Surname is required" : undefined),
							}}
						>
							{(field) => (
								<div className="space-y-1">
									<label htmlFor={field.name} className="text-sm font-medium">
										Surname
									</label>
									<Input
										id={field.name}
										placeholder="Doe"
										value={field.state.value}
										onChange={(e) => field.handleChange(e.target.value)}
										onBlur={field.handleBlur}
									/>
									{field.state.meta.errors.map((error) => (
										<p key={String(error)} className="text-destructive text-sm">
											{error}
										</p>
									))}
									<FieldError message={placed.fields[field.name]} />
								</div>
							)}
						</form.Field>

						<form.Field
							name="email"
							validators={{
								onChange: ({ value }) => {
									if (!value) return "Email is required";
									if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "Invalid email";
								},
							}}
						>
							{(field) => (
								<div className="space-y-1">
									<label htmlFor={field.name} className="text-sm font-medium">
										Email
									</label>
									<Input
										id={field.name}
										type="email"
										placeholder="john@example.com"
										value={field.state.value}
										onChange={(e) => field.handleChange(e.target.value)}
										onBlur={field.handleBlur}
									/>
									{field.state.meta.errors.map((error) => (
										<p key={String(error)} className="text-destructive text-sm">
											{error}
										</p>
									))}
									<FieldError message={placed.fields[field.name]} />
								</div>
							)}
						</form.Field>

						<form.Subscribe selector={(state) => state.canSubmit}>
							{(canSubmit) => (
								<Button type="submit" disabled={!canSubmit || mutation.isPending}>
									{mutation.isPending ? "Creating..." : "Create Client"}
								</Button>
							)}
						</form.Subscribe>
					</form>
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>Key Code</CardTitle>
				</CardHeader>
				<CardContent>
					<pre className="bg-muted p-4 rounded text-sm overflow-x-auto">
						{`// lib/api-client.ts
export async function createClientApi(data: ClientCreateInput): Promise<Client> {
  const response = await fetch(\`\${API_URL}/clients\`, {
    method: 'POST',
    headers: JSON_HEADERS,
    credentials: CREDENTIALS, // "include" — the session cookie authenticates
    body: JSON.stringify(data),
  });
  return handleResponse<Client>(response);
}

// lib/api-client.ts
const handleResponse = async <T>(response: Response): Promise<T> => {
  if (!response.ok) throw await toApiError(response, 'Request failed');
  return response.json();
};

// Component - errors thrown as ApiError, placed by placeError
const mutation = useMutation({
  mutationFn: (data: { name: string; surname: string; email: string }) => createClientApi(data),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: clientKeys.all });
    form.reset();
  },
});
const placed = placeError(mutation.error, CLIENT_INPUTS);`}
					</pre>
				</CardContent>
			</Card>
		</div>
	);
}
