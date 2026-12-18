/**
 * Cliente de dados unificado (Neon PostgreSQL + Cloudflare R2 + Vercel Serverless API).
 * Mantém compatibilidade total com todas as chamadas `.from()`, `.auth`, `.storage`, `.rpc()` e `.functions.invoke()`
 * sem depender do Supabase.
 */

const SESSION_STORAGE_KEY = 'moments_neon_session_v1';
const R2_PUBLIC_URL =
  import.meta.env.VITE_R2_PUBLIC_URL || 'https://pub-279e91906abe4267a086ad5ef2656478.r2.dev';

type AuthListener = (event: string, session: any) => void;
const authListeners = new Set<AuthListener>();

function getStoredSession(): any | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setStoredSession(session: any | null, event = 'SIGNED_IN') {
  if (typeof window !== 'undefined') {
    try {
      if (session) {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }
  authListeners.forEach((cb) => {
    try {
      cb(event, session);
    } catch {
      // ignore listener errors
    }
  });
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const session = getStoredSession();
  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }
  return headers;
}

class QueryBuilder implements PromiseLike<any> {
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private columns = '*';
  private filters: any[] = [];
  private orders: any[] = [];
  private limitVal?: number;
  private rangeVal?: { from: number; to: number };
  private payloadVal?: any;
  private onConflictVal?: string;
  private singleVal = false;
  private maybeSingleVal = false;
  private countVal = false;
  private headVal = false;
  private returningVal = false;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = '*', opts?: { count?: string; head?: boolean }) {
    if (this.action === 'insert' || this.action === 'update' || this.action === 'upsert' || this.action === 'delete') {
      this.returningVal = true;
    } else {
      this.action = 'select';
    }
    this.columns = columns || '*';
    if (opts?.count) this.countVal = true;
    if (opts?.head) this.headVal = true;
    return this;
  }

  insert(values: any) {
    this.action = 'insert';
    this.payloadVal = values;
    return this;
  }

  update(values: any) {
    this.action = 'update';
    this.payloadVal = values;
    return this;
  }

  upsert(values: any, opts?: { onConflict?: string }) {
    this.action = 'upsert';
    this.payloadVal = values;
    this.onConflictVal = opts?.onConflict;
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  eq(column: string, value: any) {
    this.filters.push({ type: 'eq', column, value });
    return this;
  }

  neq(column: string, value: any) {
    this.filters.push({ type: 'neq', column, value });
    return this;
  }

  gt(column: string, value: any) {
    this.filters.push({ type: 'gt', column, value });
    return this;
  }

  gte(column: string, value: any) {
    this.filters.push({ type: 'gte', column, value });
    return this;
  }

  lt(column: string, value: any) {
    this.filters.push({ type: 'lt', column, value });
    return this;
  }

  lte(column: string, value: any) {
    this.filters.push({ type: 'lte', column, value });
    return this;
  }

  like(column: string, value: any) {
    this.filters.push({ type: 'like', column, value });
    return this;
  }

  ilike(column: string, value: any) {
    this.filters.push({ type: 'ilike', column, value });
    return this;
  }

  is(column: string, value: any) {
    this.filters.push({ type: 'is', column, value });
    return this;
  }

  in(column: string, value: any[]) {
    this.filters.push({ type: 'in', column, value });
    return this;
  }

  not(column: string, operator: string, value: any) {
    this.filters.push({ type: 'not', column, operator, value });
    return this;
  }

  or(expr: string) {
    this.filters.push({ type: 'or', expr });
    return this;
  }

  order(column: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({
      column,
      ascending: opts?.ascending !== false,
      nullsFirst: opts?.nullsFirst,
    });
    return this;
  }

  limit(n: number) {
    this.limitVal = n;
    return this;
  }

  range(from: number, to: number) {
    this.rangeVal = { from, to };
    return this;
  }

  single() {
    this.singleVal = true;
    return this;
  }

  maybeSingle() {
    this.maybeSingleVal = true;
    return this;
  }

  private async execute(): Promise<{ data: any; error: any; count?: number | null }> {
    try {
      const resp = await fetch('/api/db', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          table: this.table,
          action: this.action,
          columns: this.columns,
          filters: this.filters,
          orders: this.orders,
          limit: this.limitVal,
          range: this.rangeVal,
          payload: this.payloadVal,
          onConflict: this.onConflictVal,
          single: this.singleVal,
          maybeSingle: this.maybeSingleVal,
          count: this.countVal,
          head: this.headVal,
          returning: this.returningVal,
        }),
      });
      const json = await resp.json().catch(() => ({ data: null, error: { message: 'Resposta inválida do servidor.' } }));
      if (!resp.ok && !json.error) {
        return { data: null, error: { message: `Erro HTTP ${resp.status}` } };
      }
      return json;
    } catch (err: any) {
      return { data: null, error: { message: err?.message || 'Erro de conexão com a API.' } };
    }
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

async function fileToBase64(file: Blob | File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = (e) => reject(e);
    reader.readAsDataURL(file);
  });
}

export const supabase: any = {
  from(table: string) {
    return new QueryBuilder(table);
  },

  async rpc(fn: string, args: Record<string, any> = {}) {
    try {
      const resp = await fetch('/api/rpc', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ fn, args }),
      });
      return await resp.json();
    } catch (err: any) {
      return { data: null, error: { message: err?.message || 'Erro ao chamar RPC.' } };
    }
  },

  functions: {
    async invoke(name: string, opts?: { body?: any; headers?: Record<string, string> }) {
      try {
        const resp = await fetch(`/api/functions/${encodeURIComponent(name)}`, {
          method: 'POST',
          headers: { ...getAuthHeaders(), ...(opts?.headers || {}) },
          body: JSON.stringify(opts?.body || {}),
        });
        const json = await resp.json().catch(() => null);
        if (!resp.ok) {
          return { data: json, error: { message: json?.error || `Erro na função ${name} (${resp.status})` } };
        }
        return { data: json, error: null };
      } catch (err: any) {
        return { data: null, error: { message: err?.message || `Erro ao chamar função ${name}` } };
      }
    },
  },

  storage: {
    from(bucket: string) {
      const cleanBucket = String(bucket).replace(/[^a-zA-Z0-9_-]/g, '');
      return {
        async upload(filePath: string, file: File | Blob, _opts?: any) {
          try {
            const base64 = await fileToBase64(file);
            const contentType = (file as File)?.type || 'image/jpeg';
            const resp = await fetch('/api/storage', {
              method: 'POST',
              headers: getAuthHeaders(),
              body: JSON.stringify({
                bucket: cleanBucket,
                path: filePath,
                base64,
                contentType,
              }),
            });
            const json = await resp.json();
            if (!resp.ok || json.error) {
              return { data: null, error: json.error || { message: 'Falha no upload para Cloudflare R2.' } };
            }
            return { data: json.data, error: null };
          } catch (err: any) {
            return { data: null, error: { message: err?.message || 'Erro no upload.' } };
          }
        },
        getPublicUrl(filePath: string) {
          const cleanPath = String(filePath).replace(/^\/+/, '');
          const base = R2_PUBLIC_URL.replace(/\/$/, '');
          return {
            data: {
              publicUrl: `${base}/${cleanBucket}/${cleanPath}`,
            },
          };
        },
      };
    },
  },

  auth: {
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      try {
        const resp = await fetch('/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'signInWithPassword', email, password }),
        });
        const json = await resp.json();
        if (json?.data?.session) {
          setStoredSession(json.data.session, 'SIGNED_IN');
        }
        return json;
      } catch (err: any) {
        return { data: { user: null, session: null }, error: { message: err?.message || 'Erro ao autenticar.' } };
      }
    },

    async getSession() {
      const session = getStoredSession();
      return { data: { session }, error: null };
    },

    async getUser() {
      const session = getStoredSession();
      if (!session?.access_token) {
        return { data: { user: null }, error: null };
      }
      try {
        const resp = await fetch('/api/auth', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ action: 'getUser' }),
        });
        const json = await resp.json();
        if (!json?.data?.user) {
          setStoredSession(null, 'SIGNED_OUT');
        }
        return { data: { user: json?.data?.user || null }, error: json?.error || null };
      } catch {
        return { data: { user: session.user || null }, error: null };
      }
    },

    async refreshSession() {
      const session = getStoredSession();
      if (!session?.access_token) {
        return { data: { session: null, user: null }, error: null };
      }
      try {
        const resp = await fetch('/api/auth', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ action: 'refreshSession' }),
        });
        const json = await resp.json();
        if (json?.data?.session) {
          setStoredSession(json.data.session, 'TOKEN_REFRESHED');
        }
        return json;
      } catch (err: any) {
        return { data: { session: null, user: null }, error: { message: err?.message } };
      }
    },

    async updateUser({ password }: { password?: string }) {
      try {
        const resp = await fetch('/api/auth', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ action: 'updateUser', password }),
        });
        return await resp.json();
      } catch (err: any) {
        return { data: { user: null }, error: { message: err?.message || 'Erro ao atualizar senha.' } };
      }
    },

    async signOut() {
      setStoredSession(null, 'SIGNED_OUT');
      return { error: null };
    },

    onAuthStateChange(callback: AuthListener) {
      authListeners.add(callback);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(callback);
            },
          },
        },
      };
    },
  },
};
