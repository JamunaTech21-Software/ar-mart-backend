import { Router } from 'express';

import { adminRouter } from './modules/admin/admin.routes.js';
import { accountRouter } from './modules/account/account.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { cartRouter } from './modules/cart/cart.routes.js';
import { categoriesRouter } from './modules/catalog/categories.routes.js';
import { storeInfoRouter } from './modules/content/store-info.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { homeRouter } from './modules/home/home.routes.js';
import { locationsRouter } from './modules/locations/locations.routes.js';
import { productsRouter } from './modules/catalog/products.routes.js';
import { checkoutRouter } from './modules/checkout/checkout.routes.js';
import { ordersRouter } from './modules/orders/orders.routes.js';
import { reviewsRouter } from './modules/reviews/reviews.routes.js';
import { seoRouter } from './modules/seo/seo.routes.js';
import { uploadsRouter } from './modules/uploads/uploads.routes.js';
import { wishlistRouter } from './modules/wishlist/wishlist.routes.js';

/**
 * All API routes live under /api/v1. Feature modules mount their routers here,
 * and document them in their `<module>.docs.ts` (imported by src/docs/openapi.ts).
 */
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(uploadsRouter);
apiRouter.use(categoriesRouter);
apiRouter.use(storeInfoRouter);
apiRouter.use(homeRouter);
apiRouter.use(productsRouter);
apiRouter.use(seoRouter);
apiRouter.use(authRouter);
apiRouter.use(accountRouter);
apiRouter.use(locationsRouter);
apiRouter.use(wishlistRouter);
apiRouter.use(reviewsRouter);
apiRouter.use(cartRouter);
apiRouter.use(checkoutRouter);
apiRouter.use(ordersRouter);
apiRouter.use(adminRouter);
