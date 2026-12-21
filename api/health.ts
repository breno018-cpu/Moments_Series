import { getPool, setCors } from './_lib/db.js';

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

let cachedHealth: { expiresAt: number; payload: SystemHealthPayload } | null = null;

async function checkDatabase(): Promise<ServiceCheckResult> {
  if (!process.env.DATABASE_URL) {
    return {
      ok: false,
      label: 'Banco de Dados (Neon)',
      envVar: 'DATABASE_URL',
      message: 'DATABASE_URL não configurada nas variáveis de ambiente.',
    };
  }
  try {
    const pool = getPool();
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout ao conectar ao banco')), 4000)),
    ]);
    return {
      ok: true,
      label: 'Banco de Dados (Neon)',
      envVar: 'DATABASE_URL',
      message: 'Conectado e respondendo normalmente.',
    };
  } catch (err: any) {
    return {
      ok: false,
      label: 'Banco de Dados (Neon)',
      envVar: 'DATABASE_URL',
      message: err?.message || 'Falha de conexão com o banco Neon.',
    };
  }
}

function checkStorage(): ServiceCheckResult {
  const hasEndpoint = Boolean(process.env.R2_ENDPOINT?.trim());
  const hasKey = Boolean(process.env.R2_ACCESS_KEY_ID?.trim());
  const hasSecret = Boolean(process.env.R2_SECRET_ACCESS_KEY?.trim());
  const hasPublic = Boolean(process.env.R2_PUBLIC_URL?.trim());

  if (!hasEndpoint || !hasKey || !hasSecret || !hasPublic) {
    return {
      ok: false,
      label: 'Storage de Imagens (Cloudflare R2)',
      envVar: 'R2_ENDPOINT / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_PUBLIC_URL',
      message: 'Credenciais do Cloudflare R2 incompletas.',
    };
  }
  return {
    ok: true,
    label: 'Storage de Imagens (Cloudflare R2)',
    envVar: 'R2_BUCKET',
    message: 'Configurado e pronto para servir capas.',
  };
}

function checkPayment(): ServiceCheckResult {
  const token = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();
  if (!token) {
    return {
      ok: false,
      label: 'API de Pagamento (Mercado Pago PIX)',
      envVar: 'MERCADO_PAGO_ACCESS_TOKEN',
      message: 'MERCADO_PAGO_ACCESS_TOKEN não configurada. Vendas PIX pausadas.',
    };
  }
  if (token.length < 15) {
    return {
      ok: false,
      label: 'API de Pagamento (Mercado Pago PIX)',
      envVar: 'MERCADO_PAGO_ACCESS_TOKEN',
      message: 'Token do Mercado Pago parece inválido (muito curto).',
    };
  }
  return {
    ok: true,
    label: 'API de Pagamento (Mercado Pago PIX)',
    envVar: 'MERCADO_PAGO_ACCESS_TOKEN',
    message: 'Chave de pagamento PIX ativa.',
  };
}

function checkEmail(): ServiceCheckResult {
  const key = (process.env.RESEND_API_KEY || '').trim();
  if (!key) {
    return {
      ok: false,
      label: 'API de E-mail (Resend)',
      envVar: 'RESEND_API_KEY',
      message: 'RESEND_API_KEY não configurada. Envio automático de acesso pausado.',
    };
  }
  if (!key.startsWith('re_') && key.length < 10) {
    return {
      ok: false,
      label: 'API de E-mail (Resend)',
      envVar: 'RESEND_API_KEY',
      message: 'Chave Resend parece inválida.',
    };
  }
  return {
    ok: true,
    label: 'API de E-mail (Resend)',
    envVar: 'RESEND_API_KEY',
    message: 'Serviço de envio de e-mails ativo.',
  };
}

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const force = req.query?.force === '1' || req.query?.force === 'true';
  if (!force && cachedHealth && cachedHealth.expiresAt > Date.now()) {
    return res.status(200).json(cachedHealth.payload);
  }

  const [database, storage, payment, email] = await Promise.all([
    checkDatabase(),
    Promise.resolve(checkStorage()),
    Promise.resolve(checkPayment()),
    Promise.resolve(checkEmail()),
  ]);

  const checks = { database, storage, payment, email };
  const missingServices = Object.values(checks)
    .filter((c) => !c.ok)
    .map((c) => c.label);

  const healthy = missingServices.length === 0;
  const payload: SystemHealthPayload = {
    healthy,
    autoPaused: !healthy,
    checkedAt: new Date().toISOString(),
    missingServices,
    checks,
  };

  cachedHealth = { expiresAt: Date.now() + 15000, payload };
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(payload);
}
