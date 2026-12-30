// Keep the initial payload small. Ordinary forward scrolling can amortize
// sequential cursor round trips across the API's existing 100-item page.
export const LIBRARY_INITIAL_PAGE_SIZE = 40;

export function libraryGridPageSize(cursor: string, browsingFromStart: boolean) {
  return cursor && browsingFromStart ? 100 : LIBRARY_INITIAL_PAGE_SIZE;
}
