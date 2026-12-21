import type { Response } from 'express';

import type { OrderDto } from '../checkout/checkout.schemas.js';
import { LOGO_DATA_URI } from './invoice-logo.js';

/**
 * The printable invoice (PDF 06 "Invoice"): one HTML page with everything inside it, so it can be
 * opened, or put in an iframe and printed. No scripts; every value is escaped.
 */
export interface InvoiceShop {
  hotline: string | null;
  email: string | null;
  addressEn: string | null;
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);

/** 1290 → ৳1,290; 626.1 → ৳626.10 */
export const money = (taka: number) =>
  `৳${taka.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(taka) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

const DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const METHODS: Record<OrderDto['paymentMethod'], string> = {
  COD: 'Cash on delivery',
  CARD: 'Card',
  BKASH: 'bKash',
  NAGAD: 'Nagad',
};

/** The last line of the totals: what is still to pay, or how it was paid. */
function paymentLine(o: OrderDto): [string, string] {
  if (o.paymentStatus === 'REFUNDED') return ['Refunded', money(o.total)];
  if (o.paymentStatus === 'PAID') {
    return [
      o.paymentMethod === 'COD' ? 'Paid in cash' : `Paid with ${METHODS[o.paymentMethod]}`,
      money(o.total),
    ];
  }
  const nothingDue = o.status === 'CANCELLED' || o.status === 'RETURNED';
  return nothingDue ? ['To pay', money(0)] : ['To pay on delivery', money(o.total)];
}

const STYLE = `
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #1c2b1f; background: #fff; font: 13px/1.5 Poppins, "Hind Siliguri", "Noto Sans Bengali", "Segoe UI", system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
main { max-width: 182mm; margin: 0 auto; }
main + main { break-before: page; }
@media screen { main { padding: 24px 16px; } }
header, .info { display: flex; justify-content: space-between; gap: 24px; }
header { align-items: center; padding-bottom: 14px; border-bottom: 2px solid #437a2c; }
.brand { display: flex; align-items: center; gap: 10px; }
.brand img { width: 58px; height: auto; }
.brand strong { display: block; font-size: 22px; line-height: 1.1; color: #437a2c; }
.brand strong span { color: #b5511f; }
.brand small { letter-spacing: 3px; font-size: 9px; }
h1 { margin: 0; font-size: 24px; text-align: right; }
header p { margin: 0; text-align: right; }
.info { margin: 18px 0; }
.info > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
h2 { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #5d6b5f; }
p { margin: 0; }
.notice { margin: 14px 0 0; padding: 8px 12px; border: 1px solid #b3261e; border-radius: 6px; color: #b3261e; font-weight: 600; }
table { width: 100%; border-collapse: collapse; }
th { padding: 8px; background: #f5f2ea; font-size: 11px; text-align: left; text-transform: uppercase; }
td { padding: 8px; border-bottom: 1px solid #e5e1d8; vertical-align: top; overflow-wrap: anywhere; }
th.n, td.n { text-align: right; white-space: nowrap; }
tr { break-inside: avoid; }
td small { display: block; color: #5d6b5f; }
.totals { width: 290px; margin: 12px 0 0 auto; break-inside: avoid; }
.totals div { display: flex; justify-content: space-between; gap: 16px; padding: 4px 8px; }
.totals .sum { margin-top: 4px; border-top: 1px dashed #b9b5aa; font-size: 17px; font-weight: 700; }
.totals .sum b { color: #437a2c; }
.totals .pay { background: #eef6e6; border-radius: 6px; font-weight: 600; }
footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e5e1d8; text-align: center; color: #5d6b5f; break-inside: avoid; }
@media screen and (max-width: 600px) { .info { flex-wrap: wrap; } .info > div { flex: 1 1 40%; } .totals { width: 100%; } }
`;

export interface InvoiceOrder {
  order: OrderDto;
  receivedAt: string;
}

function invoiceBody({ order: o, receivedAt }: InvoiceOrder, shop: InvoiceShop): string {
  const e = escapeHtml;
  const { address: a } = o;
  const place = [a.thana.nameEn, a.district.nameEn, a.division.nameEn]
    .filter((name, i, all) => name !== '' && all.indexOf(name) === i)
    .join(', ');
  const contact = [shop.addressEn, shop.hotline && `Hotline ${shop.hotline}`, shop.email]
    .filter((line) => line !== null && line !== '')
    .map((line) => `<p>${e(line ?? '')}</p>`)
    .join('');
  const notice =
    o.status === 'CANCELLED'
      ? 'This order was cancelled.'
      : o.status === 'RETURNED'
        ? 'This order was returned.'
        : null;
  const rows = o.items
    .map(
      (i) => `<tr>
<td>${e(i.nameEn)}<small>${e(i.nameBn)} · ${e(i.variantLabelEn)} · ${e(i.sku)}${i.isPreorder ? ' · Pre-order' : ''}</small></td>
<td class="n">${money(i.unitPrice)}</td><td class="n">${String(i.quantity)}</td><td class="n">${money(i.lineTotal)}</td>
</tr>`,
    )
    .join('\n');
  const total = (label: string, value: string, cls = '') =>
    `<div${cls && ` class="${cls}"`}><span>${e(label)}</span><b>${value}</b></div>`;
  const [payLabel, payValue] = paymentLine(o);

  return `<main>
<header>
<div class="brand"><img src="${LOGO_DATA_URI}" alt=""><div><strong>AR <span>MART</span></strong><small>ONLINE SHOP</small></div></div>
<div><h1>Invoice</h1><p>#${e(o.orderNo)}</p><p>${DATE.format(new Date(receivedAt))}</p></div>
</header>
${notice ? `<p class="notice">${notice}</p>` : ''}
<section class="info">
<div><h2>Deliver to</h2><p><b>${e(o.name)}</b></p><p>+88 ${e(o.phone)}</p><p>${e(a.addressLine)}</p><p>${e(place)}</p></div>
<div><h2>Sold by</h2><p><b>AR Mart</b></p>${contact}</div>
<div><h2>Payment</h2><p>${METHODS[o.paymentMethod]}</p></div>
</section>
<table>
<thead><tr><th>Product</th><th class="n">Price</th><th class="n">Qty</th><th class="n">Total</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<section class="totals">
${total('Subtotal', money(o.subtotal))}
${o.discount > 0 ? total(`Discount${o.couponCode ? ` (${o.couponCode})` : ''}`, `−${money(o.discount)}`) : ''}
${total(`Delivery (${o.zone.nameEn})`, o.deliveryCharge === 0 ? 'Free' : money(o.deliveryCharge))}
${total('Total', money(o.total), 'sum')}
${total(payLabel, payValue, 'pay')}
</section>
<footer>Thank you for shopping with AR Mart.</footer>
</main>`;
}

/** One page with every invoice, each starting on a new sheet of paper. */
export function renderInvoices(orders: readonly InvoiceOrder[], shop: InvoiceShop): string {
  const [first] = orders;
  const title =
    orders.length === 1 && first
      ? `Invoice ${first.order.orderNo}`
      : `${String(orders.length)} invoices`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} - AR Mart</title>
<style>${STYLE}</style>
</head>
<body>
${orders.map((o) => invoiceBody(o, shop)).join('\n')}
</body>
</html>
`;
}

export const renderInvoice = (order: OrderDto, receivedAt: string, shop: InvoiceShop): string =>
  renderInvoices([{ order, receivedAt }], shop);

export function sendInvoiceHtml(res: Response, html: string): void {
  // Only its own styles and the logo inside it; nothing in the page can run or load.
  res.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  );
  res.type('html').send(html);
}
