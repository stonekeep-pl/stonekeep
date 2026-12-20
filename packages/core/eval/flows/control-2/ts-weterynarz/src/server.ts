import Fastify from 'fastify';
import { Owner } from './models';
import { logger } from './logger';

const app = Fastify();

app.post('/owners', async (request, reply) => {
  const { firstName, lastName, email, phone, city } = request.body as any;
  const owner = await Owner.create({ firstName, lastName, email, phone, city }); // EXPECT: identity -> storage; contact -> storage; location -> storage
  logger.info(request.body); // EXPECT-REVIEW: log
  logger.info('owner added', { id: owner.id }); // EXPECT-NONE
  reply.code(201);
  return { id: owner.id };
});

app.delete('/owners/:id', async (request) => {
  const { id } = request.params as { id: string };
  await Owner.update( // EXPECT-NONE
    { email: `deleted-${id}@example.invalid`, phone: null, firstName: 'X', lastName: 'X', city: null },
    { where: { id } },
  );
  return { erased: true };
});

app.get('/owners/:id/field/:name', async (request) => {
  const { id, name } = request.params as { id: string; name: string };
  const owner = await Owner.findByPk(id);
  logger.info('field requested', { value: Reflect.get(owner as object, name) }); // EXPECT-GAP
  return {};
});
