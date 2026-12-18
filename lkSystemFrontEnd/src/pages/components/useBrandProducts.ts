import { useQuery } from '@tanstack/react-query';

import { productService } from '@/services/product.service';
import type { ProductListItem } from '@/types';

const EMPTY: ProductListItem[] = [];

/**
 * Brand-scoped product catalogue for the order detail: sellable products for
 * edit mode, packaging items for the packaging picker. Cached per brand, so a
 * list refresh, an order action or reopening another order of the same brand
 * no longer reloads the whole catalogue.
 */
export function useBrandProducts(
  brandId: number | null | undefined,
  kind: 'sellable' | 'packaging',
  enabled = true,
) {
  const query = useQuery({
    queryKey: ['order-brand-products', kind, brandId],
    queryFn: async () => {
      const products = kind === 'packaging'
        ? await productService.getAllProducts({ brand: brandId as number, product_type: 'packaging_item', page_size: 500 })
        : await productService.getAllProducts({ brand: brandId as number, page_size: 500 });
      const rows = products ?? [];
      return kind === 'packaging' ? rows : rows.filter(product => product.product_type !== 'packaging_item');
    },
    enabled: enabled && !!brandId,
    staleTime: 2 * 60 * 1000,
  });
  return {
    products: enabled && brandId ? (query.data ?? EMPTY) : EMPTY,
    loading: enabled && !!brandId && query.isPending,
  };
}
