import type { ClientListResponse } from "@repo/data-ops/client/schema";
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

interface PagingRowProps {
	offset: number;
	list: ClientListResponse;
	onPage: (offset: number) => void;
}

/** "Showing a - b of total" with "Previous" and "Next", as on the list pages. */
export function PagingRow({ offset, list, onPage }: PagingRowProps) {
	return (
		<div className="flex items-center justify-between">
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
