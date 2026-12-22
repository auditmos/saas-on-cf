---
paths:
  - "apps/user-application/**/*.tsx"
---

# UI Rules (shadcn/Radix + TailwindCSS v4)

## Primitives

Build screens from the shadcn components in `components/ui/`. They wrap Radix and already carry the theme classes. Import Radix directly only inside `components/ui/`, when adding a new primitive with `pnpm dlx shadcn@latest add <name>` (config in `components.json`). A new look belongs in the primitive's `cva` variants, not in `className` overrides at each call site.

## Theme Awareness

Use theme-aware CSS variable classes for every color, not hardcoded ones, so each element renders correctly in both the light and the dark theme.

- Text: `text-foreground`, `text-muted-foreground`, `text-primary`, `text-destructive`
- Backgrounds: `bg-background`, `bg-muted`, `bg-card`, `bg-accent`
- Borders: `border-border`, `border-input`
- Never use `text-gray-*`, `text-white`, `text-black`, `bg-white`, `bg-gray-*` directly
- Every `<pre>`, `<code>`, `<span>`, `<p>`, `<h1>`-`<h6>` must have explicit `text-foreground` or `text-muted-foreground` if not inside a themed parent
- A component in `components/ui/` that renders into a portal sets its own theme text colour (`DialogContent` and `SheetContent`: `text-foreground`), never each page: the portal lands in `body`, which sets none, so its text would be black in dark mode (`components/ui/portal-text-color.test.ts`)

```tsx
// Good - theme-aware
<div className="bg-background text-foreground">
  <p className="text-muted-foreground">Content</p>
</div>

// Bad - hardcoded colors
<div className="bg-white dark:bg-gray-900">
  <p className="text-gray-900 dark:text-gray-100">Content</p>
</div>
```

Status colors (success, warning, info) follow `shadcn-tweakcn.md`.

## Layout

- Utility classes, no inline styles; mobile-first (`md:`, `lg:`)
- `gap-*` on the parent over margins on each child
