import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';

import { config } from '../config/env.js';
import { appVersion } from '../config/version.js';
import { registry } from './registry.js';

// Each module's docs file registers its endpoints when imported. Add new modules here.
import '../modules/health/health.docs.js';
import '../modules/uploads/uploads.docs.js';
import '../modules/catalog/categories.docs.js';
import '../modules/content/store-info.docs.js';
import '../modules/home/home.docs.js';
import '../modules/catalog/products.docs.js';
import '../modules/seo/seo.docs.js';
import '../modules/auth/auth.docs.js';
import '../modules/cart/cart.docs.js';
import '../modules/checkout/checkout.docs.js';
import '../modules/orders/orders.docs.js';
import '../modules/account/account.docs.js';
import '../modules/locations/locations.docs.js';
import '../modules/reviews/reviews.docs.js';
import '../modules/wishlist/wishlist.docs.js';
import '../modules/admin/admin.docs.js';
import '../modules/catalog/admin-categories.docs.js';
import '../modules/catalog/admin-products.docs.js';
import '../modules/catalog/admin-products-csv.docs.js';
import '../modules/orders/admin-orders.docs.js';
import '../modules/orders/consignments.docs.js';
import '../modules/orders/manual-orders.docs.js';
import '../modules/customers/customers.docs.js';
import '../modules/offers/offers.docs.js';
import '../modules/content/admin-content.docs.js';
import '../modules/dashboard/dashboard.docs.js';
import '../modules/settings/settings.docs.js';

const DESCRIPTION = `REST API for the AR Mart storefront and admin panel.

**Responses** always have one of two shapes:
- success: \`{ "success": true, "data": ..., "meta"?: { page, limit, total, totalPages } }\`
- error: \`{ "success": false, "error": { "code", "message", "details"? } }\` (see the ErrorCode schema)

**Rate limit:** per client IP on /api/v1 (429 with RateLimit / Retry-After headers). The Next.js server
sends \`X-Internal-Key\` to skip it. Every response carries \`X-Request-Id\`; quote it when reporting a bug.`;

let cached: ReturnType<OpenApiGeneratorV31['generateDocument']> | undefined;

/** Builds the OpenAPI 3.1 document from everything registered (once per process). */
export function openApiDocument() {
  cached ??= new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'AR Mart API', version: appVersion, description: DESCRIPTION },
    servers: [{ url: config.publicUrl }],
    tags: [
      { name: 'System', description: 'Health and service information' },
      { name: 'Catalog', description: 'Categories and products' },
      { name: 'Content', description: 'Store info and home page content' },
      { name: 'Auth', description: 'Sign in, register, sessions (cookies)' },
      { name: 'Account', description: 'The signed-in customer: profile and address book' },
      { name: 'Locations', description: 'Bangladesh divisions, districts and thanas' },
      { name: 'Cart', description: 'The shopping cart (guests and customers)' },
      { name: 'Checkout', description: 'Delivery options, price for an address, placing orders' },
      { name: 'Orders', description: 'After checkout: confirmation, tracking, my orders' },
      { name: 'Wishlist', description: "The signed-in customer's saved products" },
      { name: 'Admin', description: 'Admin panel: staff sign-in (own cookies), roles, passwords' },
      { name: 'Uploads', description: 'Image uploads (staff only)' },
    ],
  });
  return cached;
}
