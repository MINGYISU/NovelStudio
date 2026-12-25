import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { serverStatusSchema, stopServerResponseSchema } from '../../shared/schemas/server.ts';
import { apiRequest } from './http.ts';

const serverStatusKey = ['server-status'] as const;
const REFRESH_MS = 5_000;

/** Refreshed only while the Server category is on screen. */
export function useServerStatus(active: boolean) {
  return useQuery({
    queryKey: serverStatusKey,
    queryFn: async ({ signal }) =>
      serverStatusSchema.parse(await apiRequest('/api/server/status', { signal })),
    enabled: active,
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

export function useSaveServerSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (stopWhenClosed: boolean) =>
      serverStatusSchema.parse(
        await apiRequest('/api/server/settings', { method: 'PUT', json: { stopWhenClosed } }),
      ),
    onSuccess: (data) => client.setQueryData(serverStatusKey, data),
  });
}

export function useStopServer() {
  return useMutation({
    mutationFn: async () =>
      stopServerResponseSchema.parse(await apiRequest('/api/server/shutdown', { method: 'POST' })),
  });
}
