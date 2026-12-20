import { formatDt, type PartnerDocType } from '@/services/partner.service';

/** Wording that differs between purchases and wholesale sales. */
export const DOCUMENT_COPY = {
  PURCHASE: {
    title: 'Purchases',
    description: 'Goods bought from suppliers. Validating a purchase adds its products to the warehouse stock.',
    single: 'purchase',
    newLabel: 'New purchase',
    partner: 'Supplier',
    partnerKind: 'supplier' as const,
    bon: 'Bon de réception',
    managePermission: 'manage_purchases',
    partnerReference: 'Supplier invoice / BL no.',
    stockEffect: 'adds the products to the stock of',
    stockUndo: 'The received products are taken back out of the stock.',
    pay: 'Record payment',
    paymentTitle: 'Payment to the supplier',
    owed: 'To pay',
    attachHint: 'Attach the supplier’s facture or BL (photo or PDF)',
    paymentAttachHint: 'Attach the cheque photo or the transfer receipt',
  },
  SALE: {
    title: 'Wholesale',
    description: 'Sales to wholesale customers. Validating a sale removes its products from the warehouse stock.',
    single: 'sale',
    newLabel: 'New sale',
    partner: 'Customer',
    partnerKind: 'customer' as const,
    bon: 'Bon de livraison',
    managePermission: 'manage_wholesale_sales',
    partnerReference: 'Customer order no.',
    stockEffect: 'removes the products from the stock of',
    stockUndo: 'The delivered products are put back into the stock.',
    pay: 'Record collection',
    paymentTitle: 'Collection from the customer',
    owed: 'To collect',
    attachHint: 'Attach the signed bon or the customer’s order (photo or PDF)',
    paymentAttachHint: 'Attach the cheque photo or the transfer receipt',
  },
} satisfies Record<PartnerDocType, Record<string, string>>;

export type DocumentCopy = (typeof DOCUMENT_COPY)[PartnerDocType];

/** What validating does, said before it is done: stock, debt, and no way back but cancelling. */
export function validationNotice(docType: PartnerDocType, { warehouse, net, partner }: {
  warehouse: string | null;
  net: string | number;
  partner: string;
}) {
  const stock = warehouse ? `${DOCUMENT_COPY[docType].stockEffect} ${warehouse}` : 'no stock moves (no warehouse chosen)';
  const owed = docType === 'PURCHASE' ? 'owed to' : 'owed by';
  return `It gets its number and ${stock}. ${formatDt(net)} becomes ${owed} ${partner}. After this it can no longer be edited, only cancelled.`;
}
