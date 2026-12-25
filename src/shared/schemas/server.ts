import { z } from 'zod';

export const serverStatusSchema = z.object({
  mode: z.enum(['development', 'production']),
  port: z.number().int(),
  pid: z.number().int(),
  startedAt: z.iso.datetime(),
  dataDir: z.string(),
  databaseBytes: z.number().int().nonnegative(),
  schemaVersion: z.number().int(),
  stopWhenClosed: z.boolean(),
  /** False when this server has no way to end its own process. */
  canStop: z.boolean(),
});
export type ServerStatus = z.infer<typeof serverStatusSchema>;

export const putServerSettingsBodySchema = z.strictObject({ stopWhenClosed: z.boolean() });

export const stopServerResponseSchema = z.object({ stopping: z.literal(true) });
