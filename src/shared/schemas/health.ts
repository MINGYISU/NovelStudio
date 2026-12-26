import { z } from 'zod';

export const healthSchema = z.object({
  status: z.literal('ok'),
  /** Lets the command line tell NovelStudio from whatever else answers on a port. */
  app: z.literal('novelstudio'),
  mode: z.enum(['development', 'production']),
  schemaVersion: z.number().int().nullable(),
});

export type Health = z.infer<typeof healthSchema>;
