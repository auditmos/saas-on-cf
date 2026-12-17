---
paths:
  - "apps/user-application/**/*.{ts,tsx}"
---

# Form Patterns (TanStack Form + React Query)

Never use raw `useState` for form state. Always use `useForm` + `form.Field` + `form.Subscribe`.
Pair with `useMutation` for async submissions.

## Template

```tsx
import { useForm } from '@tanstack/react-form'
import { useMutation } from '@tanstack/react-query'
import { FormErrorAlert, FormInput, usePlacedError } from '@/components/form-error'

const INPUTS = ['name', 'email'] as const

function CreateForm() {
  const mutation = useMutation({
    mutationFn: createEntity,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: entityKeys.all }),
  })

  const form = useForm({
    defaultValues: { name: '', email: '' },
    onSubmit: async ({ value }) => {
      mutation.reset()
      mutation.mutate(value)
    },
  })

  // A field error goes under its input until that input changes; anything else into one alert, with the request id.
  const placed = usePlacedError(mutation.error, INPUTS)

  return (
    <form onSubmit={(e) => { e.preventDefault(); form.handleSubmit() }}>
      <FormErrorAlert alert={placed.form} />
      <form.Field
        name="email"
        validators={{ onChange: ({ value }) => !value ? "Required" : undefined }}
      >
        {(field) => (
          <FormInput
            id={field.name}
            label="Email"
            value={field.state.value}
            onChange={(e) => {
              field.handleChange(e.target.value)
              placed.changed(field.name)
            }}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
            serverMessage={placed.fields[field.name]}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(s) => s.canSubmit}>
        {(canSubmit) => (
          <Button disabled={!canSubmit || mutation.isPending}>
            {mutation.isPending ? "Saving..." : "Save"}
          </Button>
        )}
      </form.Subscribe>
    </form>
  )
}
```

## Messages under an input

Render every input through `FormInput` from `components/form-error`, never `Input` with a `<p>` beside it. It renders the label, the input and both kinds of message, validator first:

| Input has | `aria-invalid` | `aria-describedby` | Message element |
|---|---|---|---|
| no message | absent | absent | none |
| validator messages (`errors`) | `true` | `<id>-error-<n>`, one per message | `<p role="alert">` each |
| a server message (`serverMessage`) | `true` | `<id>-server-error` | `<p role="alert">` |

- `id` has to be unique in the document: the label points at it, and the message ids start with it.
- `usePlacedError(error, inputs)` is `placeError` plus `changed(input)`. Call `placed.changed(field.name)` in each input's `onChange`: that input's server message goes and stays gone while the same error stands; a later failed submit is a new error, so its message shows again. The whole-form alert stays until the next submit.
- Code that sets an input's value itself (an Edit button calling `form.setFieldValue`) calls `placed.changed(input)` for it too.
- A form whose server errors never name an input (sign-in and sign-up: Better Auth's errors carry no field) passes only `errors`.

## mutate vs mutateAsync

- `mutate()` = fire-and-forget. Use for in-place UI updates (cache invalidation via `onSuccess`)
- `mutateAsync()` = awaitable. Use when you need to act after completion (navigate, redirect)

A form that awaits `mutateAsync` catches its rejection. `form.handleSubmit()` rethrows what `onSubmit` throws, and the form's `onSubmit` calls it without awaiting it, so an uncaught failure becomes an unhandled promise rejection. The alert still shows it: it reads `mutation.error`, not the rejection. `components/auth/email-auth.tsx` is the example.

```ts
// mutateAsync — navigate after success
onSubmit: async ({ value }) => {
  mutation.reset()
  try {
    await mutation.mutateAsync(value)
  } catch {
    return // the alert reads mutation.error
  }
  navigate({ to: '/dashboard' })
}
```

## Schema Alignment

Form `defaultValues` must include all required fields from mutation's input schema. If a Zod schema has `.default()` (e.g. `active: z.boolean().default(true)`), output type makes it required — pass explicitly in `onSubmit`:

```ts
mutation.mutate({ ...value, active: true })
```
