import i18n from '@/i18n';
import { formatDt, type PartnerDocType } from '@/services/partner.service';

/** The `partners:copy.<kind>` branch that holds the wording of a document type. */
export type CopyKind = 'purchase' | 'sale';

export const copyKind = (docType: PartnerDocType): CopyKind => (docType === 'PURCHASE' ? 'purchase' : 'sale');

/**
 * Wording of one document type. The texts are getters: they are read in the
 * current interface language each time a screen renders them.
 */
function wording<K extends 'supplier' | 'customer'>(kind: CopyKind, partnerKind: K, managePermission: string) {
  return {
    partnerKind,
    managePermission,
    get title() { return i18n.t(`partners:copy.${kind}.title`); },
    get description() { return i18n.t(`partners:copy.${kind}.description`); },
    get single() { return i18n.t(`partners:copy.${kind}.single`); },
    get newLabel() { return i18n.t(`partners:copy.${kind}.newLabel`); },
    get partner() { return i18n.t(`partners:copy.${kind}.partner`); },
    get bon() { return i18n.t(`partners:copy.${kind}.bon`); },
    get partnerReference() { return i18n.t(`partners:copy.${kind}.partnerReference`); },
    get stockEffect() { return i18n.t(`partners:copy.${kind}.stockEffect`); },
    get stockUndo() { return i18n.t(`partners:copy.${kind}.stockUndo`); },
    get pay() { return i18n.t(`partners:copy.${kind}.pay`); },
    get paymentTitle() { return i18n.t(`partners:copy.${kind}.paymentTitle`); },
    get owed() { return i18n.t(`partners:copy.${kind}.owed`); },
    get attachHint() { return i18n.t(`partners:copy.${kind}.attachHint`); },
    get paymentAttachHint() { return i18n.t(`partners:copy.${kind}.paymentAttachHint`); },
  };
}

/** Wording that differs between purchases and wholesale sales. */
export const DOCUMENT_COPY = {
  PURCHASE: wording('purchase', 'supplier', 'manage_purchases'),
  SALE: wording('sale', 'customer', 'manage_wholesale_sales'),
} satisfies Record<PartnerDocType, Record<string, string>>;

export type DocumentCopy = (typeof DOCUMENT_COPY)[PartnerDocType];

/** What validating does, said before it is done: stock, debt, and no way back but cancelling. */
export function validationNotice(docType: PartnerDocType, { warehouse, net, partner }: {
  warehouse: string | null;
  net: string | number;
  partner: string;
}) {
  const kind = copyKind(docType);
  const amount = formatDt(net);
  return warehouse
    ? i18n.t(`partners:copy.${kind}.notice`, { warehouse, amount, partner })
    : i18n.t(`partners:copy.${kind}.noticeNoStock`, { amount, partner });
}
