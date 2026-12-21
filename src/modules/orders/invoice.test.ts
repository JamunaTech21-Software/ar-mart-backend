import { describe, expect, it } from 'vitest';

import type { OrderDto } from '../checkout/checkout.schemas.js';
import { escapeHtml, money, renderInvoice, renderInvoices } from './invoice.js';

const place = (nameEn: string) => ({ id: 1, nameBn: '', nameEn });
const order: OrderDto = {
  orderNo: 'AR-10482',
  status: 'PENDING',
  paymentStatus: 'UNPAID',
  paymentMethod: 'COD',
  createdAt: '2026-12-10T09:12:00.000Z',
  name: 'Rahima Akter',
  phone: '01712345678',
  email: null,
  address: {
    addressLine: 'House 12, Road 5',
    thana: { ...place('Dhanmondi'), isCityArea: true },
    district: place('Dhaka'),
    division: place('Dhaka'),
  },
  zone: { nameBn: '', nameEn: 'Inside Dhaka', etaBn: '', etaEn: '24 hours' },
  items: [
    {
      productId: 1,
      variantId: 2,
      nameBn: 'মরিচ গুঁড়া',
      nameEn: 'Chili Powder',
      variantLabelBn: '',
      variantLabelEn: '250g',
      sku: 'AM-SP-001',
      imageUrl: null,
      unitPrice: 180,
      compareAtPrice: null,
      quantity: 2,
      lineTotal: 360,
      isPreorder: false,
    },
  ],
  subtotal: 820,
  discount: 82,
  deliveryCharge: 60,
  total: 798,
  couponCode: 'ARMART10',
  note: 'secret note',
};
const shop = { hotline: '09600-000000', email: 'support@armart.example', addressEn: null };
const text = (o: Partial<OrderDto> = {}, receivedAt = order.createdAt) =>
  renderInvoice({ ...order, ...o }, receivedAt, shop)
    .replace(/<style>[^]*<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('invoice', () => {
  it('shows the order, the buyer and what to pay', () => {
    const t = text();
    for (const part of [
      'Invoice #AR-10482 10 December 2026',
      'Rahima Akter +88 01712345678 House 12, Road 5 Dhanmondi, Dhaka ',
      'Chili Powder মরিচ গুঁড়া · 250g · AM-SP-001 ৳180 2 ৳360',
      'Subtotal ৳820',
      'Discount (ARMART10) −৳82',
      'Delivery (Inside Dhaka) ৳60',
      'Total ৳798',
      'To pay on delivery ৳798',
    ]) {
      expect(t).toContain(part);
    }
    expect(t).not.toContain('secret note');
  });

  it('paid, refunded, cancelled', () => {
    expect(text({ paymentStatus: 'PAID', paymentMethod: 'CARD' })).toContain('Paid with Card ৳798');
    expect(text({ paymentStatus: 'PAID' })).toContain('Paid in cash ৳798');
    expect(text({ paymentStatus: 'REFUNDED', status: 'RETURNED' })).toMatch(
      /This order was returned\. .*Refunded ৳798/,
    );
    const cancelled = text({ status: 'CANCELLED' });
    expect(cancelled).toContain('This order was cancelled.');
    expect(cancelled).toContain('To pay ৳0');
  });

  it('no discount row without a discount; free delivery; the date in Bangladesh', () => {
    const t = text({ discount: 0, deliveryCharge: 0 }, '2026-12-10T18:30:00.000Z');
    expect(t).not.toContain('Discount');
    expect(t).toContain('Delivery (Inside Dhaka) Free');
    expect(t).toContain('11 December 2026');
  });

  it('customer text can never become HTML', () => {
    const evil = '<img src=x onerror=alert(1)>"\'&';
    const [item] = order.items;
    if (!item) throw new Error('no item');
    const html = renderInvoice(
      {
        ...order,
        name: evil,
        couponCode: evil,
        address: { ...order.address, addressLine: evil },
        items: [{ ...item, nameEn: evil, nameBn: evil, variantLabelEn: evil, sku: evil }],
      },
      order.createdAt,
      { hotline: evil, email: evil, addressEn: evil },
    );
    expect(html).not.toContain('<img src=x');
    expect(html.match(/&lt;img src=x/g)).toHaveLength(10);
    expect(escapeHtml(evil)).toBe('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
  });

  it('money', () => {
    expect([0, 60, 1290, 626.1, 1234567].map(money)).toEqual([
      '৳0',
      '৳60',
      '৳1,290',
      '৳626.10',
      '৳1,234,567',
    ]);
  });
});

describe('several invoices', () => {
  it('are one page with each on its own sheet', () => {
    const at = order.createdAt;
    const html = renderInvoices(
      [
        { order, receivedAt: at },
        { order: { ...order, orderNo: 'AR-10483' }, receivedAt: at },
      ],
      shop,
    );
    expect(html.match(/<main>/g)).toHaveLength(2);
    expect(html.match(/<html/g)).toHaveLength(1);
    expect(html).toContain('<title>2 invoices - AR Mart</title>');
    expect(html).toContain('main + main { break-before: page; }');
    expect(html.indexOf('#AR-10482')).toBeLessThan(html.indexOf('#AR-10483'));
  });
});
