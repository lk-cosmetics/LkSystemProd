/**
 * Printable partner document, on the same A4 layout and print path as the
 * order invoice (``.lk-invoice`` + printInvoice()):
 *
 *   facture  wholesale sale: lines with unit price, discount and TVA, a TVA
 *            summary per rate, FODEC, timbre fiscal, retenue à la source and
 *            net à payer
 *   bon      bon de livraison (sale) / bon de réception (purchase):
 *            products and quantities, with prices on the bon de réception
 */
import { getMediaUrl } from '@/utils/helpers';
import { amountInFrenchTnd } from '@/components/invoice/amountInWords';
import '@/components/invoice/invoice.css';
import './partnerPrint.css';
import type { Company } from '@/types';
import type { PartnerDocumentDetail } from '@/services/partner.service';

const FALLBACK_LOGO = '/logo.svg';

export type PartnerPrintKind = 'facture' | 'bon';

const money = (raw: string | number | undefined): string => {
  const value = typeof raw === 'string' ? Number(raw) : (raw ?? 0);
  if (!Number.isFinite(value)) return '0,000';
  return value.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
};

const rate = (raw: string): string => `${Number(raw).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;

const dateLabel = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString('fr-TN', { day: 'numeric', month: 'long', year: 'numeric' });
};

interface Props {
  document: PartnerDocumentDetail;
  company: Company | null;
  kind: PartnerPrintKind;
}

export function PartnerDocumentPrint({ document: doc, company, kind }: Props) {
  const isSale = doc.doc_type === 'SALE';
  const isFacture = kind === 'facture';
  const title = isFacture ? 'Facture' : isSale ? 'Bon de livraison' : 'Bon de réception';
  const showPrices = isFacture || !isSale;
  const logo = getMediaUrl(company?.logo ?? null) || FALLBACK_LOGO;
  const sellerName = company?.legal_name || company?.name || 'Société';
  const partner = doc.partner_detail;
  const fodec = Number(doc.total_fodec) > 0.0005;
  const timbre = Number(doc.timbre) > 0.0005;
  const retenue = Number(doc.rs_amount) > 0.0005;
  const hasDiscount = doc.lines.some(line => Number(line.discount_percent) > 0);
  const invoiceAmount = Number(doc.total_ttc) + Number(doc.timbre);

  return (
    <article className="lk-invoice lk-invoice--preview">
      <header className="lk-invoice__brand">
        <img
          className="lk-invoice__logo"
          src={logo}
          alt={sellerName}
          onError={event => {
            if (event.currentTarget.src !== window.location.origin + FALLBACK_LOGO) {
              event.currentTarget.src = FALLBACK_LOGO;
            }
          }}
        />
      </header>

      <h1 className="lk-invoice__title">{title}</h1>

      <section className="lk-invoice__identity">
        <div className="lk-invoice__client">
          <span>{isSale ? 'Client' : 'Fournisseur'}</span>
          <strong>{partner.name}</strong>
          {partner.address && <span>{partner.address}</span>}
          {partner.city && <span>{partner.city}</span>}
          {partner.phone && <span>{partner.phone}</span>}
          {partner.matricule_fiscale && <span>M/F : {partner.matricule_fiscale}</span>}
        </div>

        <dl className="lk-invoice__meta">
          <div><dt>N°</dt><dd>{doc.number || 'Brouillon'}</dd></div>
          <div><dt>Date</dt><dd>{dateLabel(doc.date)}</dd></div>
          {isFacture && doc.due_date && <div><dt>Échéance</dt><dd>{dateLabel(doc.due_date)}</dd></div>}
          {doc.partner_reference && (
            <div><dt>{isSale ? 'Réf. client' : 'Réf. fournisseur'}</dt><dd>{doc.partner_reference}</dd></div>
          )}
          {doc.sales_channel_name && <div><dt>Dépôt</dt><dd>{doc.sales_channel_name}</dd></div>}
        </dl>
      </section>

      <table className="lk-invoice__table">
        <thead>
          <tr>
            <th>Désignation</th>
            <th className="lk-invoice__c-qty">Qté</th>
            {showPrices && <th className="lk-invoice__num lk-invoice__c-pu">PU HT</th>}
            {showPrices && hasDiscount && <th className="lk-invoice__c-promo">Remise</th>}
            {showPrices && <th className="lk-invoice__c-qty">TVA</th>}
            {showPrices && <th className="lk-invoice__num lk-invoice__c-tot">Total HT</th>}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((line, index) => (
            <tr key={line.id ?? index}>
              <td>
                <div className="lk-invoice__name">{line.description || line.product_name}</div>
                {line.product_barcode && <div className="lk-invoice__bc">{line.product_barcode}</div>}
              </td>
              <td className="lk-invoice__c-qty">{line.quantity}</td>
              {showPrices && <td className="lk-invoice__num lk-invoice__c-pu">{money(line.unit_price_ht)}</td>}
              {showPrices && hasDiscount && (
                <td className="lk-invoice__c-promo">
                  {Number(line.discount_percent) > 0 ? rate(line.discount_percent) : '—'}
                </td>
              )}
              {showPrices && <td className="lk-invoice__c-qty">{rate(line.tva_rate)}</td>}
              {showPrices && <td className="lk-invoice__num lk-invoice__c-tot">{money(line.total_ht)}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      {showPrices && (
        <section className="lk-invoice__summary">
          <div className="lk-invoice__words">
            {isFacture && (
              <>
                <strong>Arrêtée la présente facture à la somme de :</strong>
                <span>{amountInFrenchTnd(invoiceAmount)}</span>
              </>
            )}
            {doc.tva_breakdown.length > 0 && (
              <table className="lk-partner-print__tva">
                <thead>
                  <tr><th>Taux TVA</th><th>Base</th><th>Montant TVA</th></tr>
                </thead>
                <tbody>
                  {doc.tva_breakdown.map(row => (
                    <tr key={row.rate}>
                      <td>{rate(row.rate)}</td>
                      <td>{money(row.base)}</td>
                      <td>{money(row.tva)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {doc.notes && <p>{doc.notes}</p>}
          </div>

          <div className="lk-invoice__totals">
            <div><strong>Total HT</strong><span>{money(doc.total_ht)}</span></div>
            {fodec && <div><strong>FODEC ({rate(doc.fodec_rate)})</strong><span>{money(doc.total_fodec)}</span></div>}
            <div><strong>Total TVA</strong><span>{money(doc.total_tva)}</span></div>
            <div><strong>Total TTC</strong><span>{money(doc.total_ttc)}</span></div>
            {timbre && <div><strong>Timbre fiscal</strong><span>{money(doc.timbre)}</span></div>}
            {retenue && (
              <div>
                <strong>Retenue à la source ({rate(doc.rs_rate_applied)})</strong>
                <span>- {money(doc.rs_amount)}</span>
              </div>
            )}
            <div className="lk-invoice__grand">
              <strong>Net à payer</strong><span>{money(doc.net_to_pay)} TND</span>
            </div>
          </div>
        </section>
      )}

      <div className="lk-partner-print__signatures">
        <div>{isSale ? 'Signature et cachet du client' : 'Signature du fournisseur'}</div>
        <div>La direction</div>
      </div>

      <footer className="lk-invoice__footer">
        <strong>{sellerName}</strong>
        {company?.address && <span>{company.address}{company.city ? `, ${company.city}` : ''}</span>}
        {company?.phone && <span>{company.phone}</span>}
        {company?.email && <span>{company.email}</span>}
        {company?.matricule_fiscale && (
          <span><strong>Matricule fiscal :</strong> {company.matricule_fiscale}</span>
        )}
        {company?.registre_commerce && <span>RC : {company.registre_commerce}</span>}
        {company?.rib && <span>RIB : {company.rib}{company.bank_name ? ` — ${company.bank_name}` : ''}</span>}
        {company?.invoice_footer?.trim() && <span>{company.invoice_footer.trim()}</span>}
      </footer>
    </article>
  );
}

export default PartnerDocumentPrint;
