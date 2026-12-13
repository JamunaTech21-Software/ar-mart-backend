import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

import { openApiDocument } from './openapi.js';

/** GET /api/docs (Swagger UI) and GET /api/docs/openapi.json (the raw spec). */
export function docsRouter(): Router {
  const router = Router();
  const document = openApiDocument();

  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.use(
    '/',
    swaggerUi.serve,
    swaggerUi.setup(document, {
      customSiteTitle: 'AR Mart API docs',
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
    }),
  );
  return router;
}
