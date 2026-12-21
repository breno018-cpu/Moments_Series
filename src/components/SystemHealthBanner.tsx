import { useState } from 'react';
import { AlertTriangle, CheckCircle2, XCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { useSystemHealth, fetchSystemHealth } from '@/hooks/useSystemHealth';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';

export function SystemHealthBanner({ compact = false }: { compact?: boolean }) {
  const { data: health, isLoading } = useSystemHealth();
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);

  if (isLoading || !health) return null;

  // Se tudo estiver 100% operacional no modo compacto (loja localhost), não polui a tela
  if (compact && health.healthy) return null;

  const handleRecheck = async () => {
    setIsRefreshing(true);
    try {
      const fresh = await fetchSystemHealth(true);
      queryClient.setQueryData(['system-health'], fresh);
    } finally {
      setIsRefreshing(false);
    }
  };

  const services = [
    health.checks.database,
    health.checks.storage,
    health.checks.payment,
    health.checks.email,
  ];

  if (health.healthy) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-emerald-950 shadow-xs mb-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
            <span className="text-xs font-bold">
              Autodiagnóstico OK — Banco, Imagens, PIX e E-mail operacionais. Site liberado ao público!
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRecheck}
            disabled={isRefreshing}
            className="h-7 px-2.5 text-[11px] border-emerald-300 text-emerald-800 hover:bg-emerald-100 gap-1"
          >
            <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            Reverificar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        compact
          ? 'w-full bg-amber-950/95 border-b border-amber-500/40 text-amber-100 px-4 py-2.5 text-xs z-50 relative'
          : 'rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-950 shadow-sm mb-5'
      }
    >
      <div className={compact ? 'app-container flex flex-col sm:flex-row sm:items-center justify-between gap-2' : 'space-y-3'}>
        <div className="flex items-start gap-2.5">
          {compact ? (
            <ShieldAlert className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p className="font-black text-xs sm:text-sm">
              Site Público em Auto-Pausa — {health.missingServices.length}{' '}
              {health.missingServices.length === 1 ? 'serviço pendente' : 'serviços pendentes'}
            </p>
            <p className={compact ? 'text-[11px] text-amber-200/90' : 'text-xs text-amber-800'}>
              Para proteger seus clientes, a loja pública exibe automaticamente a tela de manutenção até que todas as APIs estejam ativas. Você continua vendo tudo normalmente aqui.
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRecheck}
          disabled={isRefreshing}
          className={
            compact
              ? 'h-7 px-2.5 text-[11px] border-amber-500/50 bg-amber-900/60 text-amber-100 hover:bg-amber-800 gap-1 self-start sm:self-center'
              : 'h-8 px-3 text-xs border-amber-300 bg-white text-amber-900 hover:bg-amber-100 font-bold gap-1.5 self-start'
          }
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          Reverificar Agora
        </Button>
      </div>

      {!compact && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3">
          {services.map((svc) => (
            <div
              key={svc.label}
              className={`rounded-xl border p-2.5 flex items-start gap-2 ${
                svc.ok
                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {svc.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-600 flex-shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold leading-tight">{svc.label}</p>
                <p className="text-[10px] opacity-80 mt-0.5 leading-snug">{svc.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
