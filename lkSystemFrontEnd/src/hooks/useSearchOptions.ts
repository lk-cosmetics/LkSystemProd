import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { SearchSelectOption } from '@/components/ui/search-select';
import { useDebounce } from './useDebounce';

/**
 * The options of a <SearchSelect> that is searched on the server while the user
 * types: `<SearchSelect {...products.select} value={…} onChange={…} />`.
 * `rows` are the records behind the options, to read the chosen one.
 */
export function useSearchOptions<Row>(
  queryKey: readonly unknown[],
  find: (term: string) => Promise<Row[]>,
  toOption: (row: Row) => SearchSelectOption,
) {
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const term = useDebounce(typed, 300);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- the caller's key stands for `find`
  const { data: rows = [], isFetching } = useQuery({
    queryKey: [...queryKey, term],
    queryFn: () => find(term),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  return {
    rows,
    select: {
      options: rows.map(toOption),
      onSearch: setSearch,
      loading: isFetching || typed !== term,
    },
  };
}
