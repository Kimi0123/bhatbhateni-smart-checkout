import { z } from 'zod';

export const sessionIdParamSchema = z
  .object({
    id: z.string().uuid('Invalid session id UUID')
  })
  .strict();

export const emptySessionBodySchema = z.object({}).strict().optional();
