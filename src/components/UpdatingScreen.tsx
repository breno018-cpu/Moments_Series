import { Wrench, Sparkles, Clock } from 'lucide-react';
import logo from '@/assets/logo.jpg';

export function UpdatingScreen() {
  return (
    <div className="min-h-screen w-full bg-[#07080c] text-white flex flex-col items-center justify-center p-6 relative overflow-hidden">
      {/* Fundo sutil com brilho */}
      <div
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          background:
            'radial-gradient(circle at 50% 25%, rgba(227, 28, 37, 0.32), transparent 55%), radial-gradient(circle at 80% 80%, rgba(147, 51, 234, 0.2), transparent 50%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md rounded-3xl border border-white/10 bg-[#0e101c]/90 backdrop-blur-2xl p-8 sm:p-10 text-center shadow-2xl">
        <div className="mx-auto mb-6 w-20 h-20 rounded-2xl overflow-hidden border border-white/15 shadow-lg">
          <img src={logo} alt="Moments Séries" className="w-full h-full object-cover" />
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#E31C25]/15 border border-[#E31C25]/35 text-[#ff6b72] text-xs font-bold uppercase tracking-wider mb-5">
          <Wrench className="w-3.5 h-3.5 animate-pulse" />
          <span>Atualização em andamento</span>
        </div>

        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white mb-3">
          Estamos trabalhando em atualizações
        </h1>

        <p className="text-sm text-zinc-400 leading-relaxed mb-7">
          Estamos realizando melhorias importantes no servidor e no catálogo da{' '}
          <strong className="text-white">Moments Séries</strong> para deixar tudo ainda mais rápido e estável para você.
        </p>

        <div className="grid grid-cols-2 gap-3 text-left">
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5">
            <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-bold mb-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Novidades</span>
            </div>
            <p className="text-[11px] text-zinc-400">Nova infraestrutura de alta velocidade</p>
          </div>

          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5">
            <div className="flex items-center gap-1.5 text-amber-400 text-xs font-bold mb-1">
              <Clock className="w-3.5 h-3.5" />
              <span>Voltamos já</span>
            </div>
            <p className="text-[11px] text-zinc-400">Retornaremos em breve ao ar</p>
          </div>
        </div>

        <p className="mt-7 text-[11px] text-zinc-500">
          © {new Date().getFullYear()} Moments Séries • Todos os direitos reservados
        </p>
      </div>
    </div>
  );
}
