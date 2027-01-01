import { publicConfig } from '../services/session.js';

export default async function configRoutes(app) {
  app.get('/api/config', async (req, reply) => {
    reply.header('Cache-Control', 'public, max-age=300');
    return publicConfig();
  });
}
