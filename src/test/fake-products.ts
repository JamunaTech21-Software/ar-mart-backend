import { fakeDb } from './fake-auth-db.js';

/** Inserts product rows into the fake db in the shape productSummarySelect returns. */
export function addFakeProduct(
  id: number,
  o: { slug?: string; published?: boolean; noVariant?: boolean } = {},
) {
  const slug = o.slug ?? `product-${String(id)}`;
  fakeDb.product.insert([
    {
      id,
      slug,
      nameBn: `পণ্য ${String(id)}`,
      nameEn: `Product ${String(id)}`,
      status: o.published === false ? 'DRAFT' : 'PUBLISHED',
      defaultVariantId: o.noVariant ? null : id * 10,
      allowPreorder: false,
      isNewArrival: false,
      isBestSeller: false,
      isHotDeal: false,
      isPureNatural: true,
      ratingAverage: 4.5,
      reviewCount: 2,
      soldCount: 10,
      defaultVariant: o.noVariant
        ? null
        : {
            id: id * 10,
            sku: `SKU-${String(id)}`,
            labelBn: '২৫০ গ্রাম',
            labelEn: '250g',
            price: 18000,
            compareAtPrice: 21000,
            stock: 50,
            lowStockThreshold: 10,
            flashSaleItems: [],
          },
      images: [],
    },
  ]);
  return slug;
}
