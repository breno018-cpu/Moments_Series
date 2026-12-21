import { useQuery } from '@tanstack/react-query';

export interface ServiceCheckResult {
  ok: boolean;
  label: string;
  envVar: string;
  message: string;
}

export interface SystemHealthPayload {
  healthy: boolean;
  autoPaused: boolean;
  checkedAt: string;
  missingServices: string[];
  checks: {
    database: ServiceCheckResult;
    storage: ServiceCheckResult;
    payment: ServiceCheckResult;
    email: ServiceCheckResult;
  };
}

export async function fetchSystemHealth(force = false): Promise<SystemHealthPayload> {
  const url = force ? '/api/health?force=1' : '/api/health';
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Falha no autodiagnóstico (${resp.status})`);
  }
  return resp.json();
}

export function useSystemHealth() {
  return useQuery<SystemHealthPayload>({
    queryKey: ['system-health'],
    queryFn: () => fetchSystemHealth(false),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
}
