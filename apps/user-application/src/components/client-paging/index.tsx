import type { ClientListResponse } from "@repo/data-ops/client/schema";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";

const PAGE_SIZE = 10;

/** `validateSearch` of a paged route: anything but a non-negative integer reads as the first page. */
export const pageSearchSchema = z.object({
	offset: z.int().min(0).default(0).catch(0),
});

/** What the list query asks for to get the page starting at `offset`. */
export function pageParams({ offset }: { offset: number }): { limit: number; offset: number } {
	return { limit: PAGE_SIZE, offset };
}

/** The routes that page with `pageSearchSchema`. */
type PagedRoute = `/dashboard/${"api" | "binding" | "direct"}/delete`;

/**
 * Replaces an offset at or past the total with the last page's: the page was
 * emptied by a delete, or the URL names one that does not exist. Returns
 * whether the offset is such a one, so the route shows neither its rows nor
 * "No Clients" until the last page is there.
 */
export function useStepToLastPage(
	to: PagedRoute,
	offset: number,
	{ data, isFetching }: { data: ClientListResponse | undefined; isFetching: boolean },
): boolean {
	const navigate = useNavigate();
	const total = data?.pagination.total ?? 0;
	const isPastEnd = total > 0 && offset >= total;
	const lastOffset = Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE;

	useEffect(() => {
		// A cached total may be out of date: wait for the refetch before leaving the page.
		if (!isPastEnd || isFetching) return;
		navigate({ to, search: { offset: lastOffset }, replace: true });
	}, [isPastEnd, isFetching, navigate, to, lastOffset]);

	return isPastEnd;
}

interface PagingRowProps {
	to: PagedRoute;
	offset: number;
	list: ClientListResponse;
}

/** "Showing a - b of total" with "Previous" and "Next", as on the list pages. */
export function PagingRow({ to, offset, list }: PagingRowProps) {
	const navigate = useNavigate();
	const onPage = (next: number) => navigate({ to, search: { offset: next } });

	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<span className="text-sm text-muted-foreground">
				Showing {offset + 1} - {offset + list.data.length} of {list.pagination.total}
			</span>
			<div className="flex gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={offset === 0}
					onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}
				>
					Previous
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={!list.pagination.hasMore}
					onClick={() => onPage(offset + PAGE_SIZE)}
				>
					Next
				</Button>
			</div>
		</div>
	);
}
