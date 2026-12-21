import { getPool, verifyAdminToken, setCors } from './_lib/db.js';

const SAFE_IDENT = /^[a-z_][a-z0-9_]*$/;

const ALLOWED_TABLES = new Set([
  'series',
  'animes',
  'series_access_links',
  'anime_access_links',
  'categories',
  'series_categories',
  'anime_categories',
  'coupons',
  'coupon_usage',
  'orders',
  'purchases',
  'site_settings',
  'user_roles',
  'wishlist',
  'series_ratings',
  'series_views',
  'page_views',
  'crm_contacts',
  'crm_stages',
  'crm_tags',
  'crm_contact_tags',
  'crm_notes',
  'crm_lead_form',
  'meta_events',
  'newsletter_campaigns',
]);

// Tabelas que visitantes públicos (não-admin) podem ler
const PUBLIC_READ_TABLES = new Set([
  'series',
  'animes',
  'categories',
  'series_categories',
  'anime_categories',
  'coupons',
  'site_settings',
  'series_ratings',
  'wishlist',
  'orders',
  'purchases',
]);

// Tabelas que visitantes públicos podem inserir (analytics, leads, wishlist, ratings)
const PUBLIC_INSERT_TABLES = new Set([
  'page_views',
  'series_views',
  'crm_lead_form',
  'wishlist',
  'series_ratings',
  'coupon_usage',
]);

// Cache leve em memória (30s) para leituras públicas do catálogo, invalidado em qualquer escrita
const PUBLIC_CACHEABLE_TABLES = new Set(['series', 'animes', 'categories', 'site_settings', 'coupons']);
const readCache = new Map<string, { expiresAt: number; payload: any }>();

// Tabelas que visitantes públicos podem remover (própria wishlist)
const PUBLIC_DELETE_TABLES = new Set(['wishlist']);

function assertIdent(name: string): string {
  const clean = String(name || '').trim();
  if (!SAFE_IDENT.test(clean)) {
    throw new Error(`Identificador inválido: ${clean}`);
  }
  return `"${clean}"`;
}

function parseSelectColumns(selectRaw?: string): string {
  if (!selectRaw || selectRaw.trim() === '*') return '*';
  // Remove embedded joins como `categories(...)` ou `series(...)` se houver, mantendo colunas válidas
  const parts = selectRaw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !p.includes('(') && !p.includes(')'));
  if (parts.length === 0) return '*';
  return parts
    .map((col) => {
      if (col === '*') return '*';
      return assertIdent(col);
    })
    .join(', ');
}

function buildWhereClause(filters: any[], params: any[]): string {
  if (!Array.isArray(filters) || filters.length === 0) return '';
  const clauses: string[] = [];

  for (const f of filters) {
    if (!f || !f.type) continue;

    if (f.type === 'or' && typeof f.expr === 'string') {
      // Suporta filtros simples no formato Supabase: "col.ilike.%q%,col2.eq.val"
      const subParts = f.expr.split(',').map((s: string) => s.trim()).filter(Boolean);
      const subClauses: string[] = [];
      for (const sp of subParts) {
        const firstDot = sp.indexOf('.');
        const secondDot = sp.indexOf('.', firstDot + 1);
        if (firstDot > 0 && secondDot > firstDot) {
          const col = assertIdent(sp.slice(0, firstDot));
          const op = sp.slice(firstDot + 1, secondDot);
          const val = sp.slice(secondDot + 1);
          if (op === 'eq') {
            params.push(val);
            subClauses.push(`${col} = $${params.length}`);
          } else if (op === 'ilike') {
            params.push(val);
            subClauses.push(`${col}::text ILIKE $${params.length}`);
          } else if (op === 'like') {
            params.push(val);
            subClauses.push(`${col}::text LIKE $${params.length}`);
          } else if (op === 'neq') {
            params.push(val);
            subClauses.push(`${col} <> $${params.length}`);
          }
        }
      }
      if (subClauses.length > 0) {
        clauses.push(`(${subClauses.join(' OR ')})`);
      }
      continue;
    }

    const col = assertIdent(f.column);
    switch (f.type) {
      case 'eq':
        params.push(f.value);
        clauses.push(`${col} = $${params.length}`);
        break;
      case 'neq':
        params.push(f.value);
        clauses.push(`${col} <> $${params.length}`);
        break;
      case 'gt':
        params.push(f.value);
        clauses.push(`${col} > $${params.length}`);
        break;
      case 'gte':
        params.push(f.value);
        clauses.push(`${col} >= $${params.length}`);
        break;
      case 'lt':
        params.push(f.value);
        clauses.push(`${col} < $${params.length}`);
        break;
      case 'lte':
        params.push(f.value);
        clauses.push(`${col} <= $${params.length}`);
        break;
      case 'like':
        params.push(f.value);
        clauses.push(`${col}::text LIKE $${params.length}`);
        break;
      case 'ilike':
        params.push(f.value);
        clauses.push(`${col}::text ILIKE $${params.length}`);
        break;
      case 'is':
        if (f.value === null) clauses.push(`${col} IS NULL`);
        else if (f.value === true) clauses.push(`${col} IS TRUE`);
        else if (f.value === false) clauses.push(`${col} IS FALSE`);
        break;
      case 'in':
        if (Array.isArray(f.value) && f.value.length > 0) {
          const ph = f.value.map((v: any) => {
            params.push(v);
            return `$${params.length}`;
          });
          clauses.push(`${col} IN (${ph.join(', ')})`);
        } else {
          clauses.push('1 = 0');
        }
        break;
      case 'not':
        if (f.operator === 'is' && f.value === null) {
          clauses.push(`${col} IS NOT NULL`);
        } else {
          params.push(f.value);
          clauses.push(`NOT (${col} = $${params.length})`);
        }
        break;
    }
  }

  return clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
}

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ data: null, error: { message: 'Method not allowed' } });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const {
      table,
      action = 'select',
      columns = '*',
      filters = [],
      orders = [],
      limit,
      range,
      payload,
      onConflict,
      single = false,
      maybeSingle = false,
      count = false,
      head = false,
      returning = false,
    } = body;

    if (!table || !ALLOWED_TABLES.has(table)) {
      return res.status(400).json({ data: null, error: { message: `Tabela não permitida: ${table}` } });
    }

    const admin = verifyAdminToken(req.headers?.authorization);

    // Controle de acesso por operação
    if (action === 'select') {
      if (!admin && !PUBLIC_READ_TABLES.has(table)) {
        return res.status(401).json({ data: null, error: { message: 'Acesso restrito a administradores.' } });
      }
      // Para orders/purchases sem admin, exige filtro específico (por token/id) para proteger dados de clientes
      if (!admin && (table === 'orders' || table === 'purchases')) {
        const hasSpecificFilter = Array.isArray(filters) && filters.some(
          (f: any) => ['id', 'order_id', 'order_token', 'access_token'].includes(f.column)
        );
        if (!hasSpecificFilter) {
          return res.status(401).json({ data: null, error: { message: 'Acesso restrito a administradores.' } });
        }
      }
    } else if (action === 'insert') {
      if (!admin && !PUBLIC_INSERT_TABLES.has(table)) {
        return res.status(401).json({ data: null, error: { message: 'Apenas administradores podem inserir nesta tabela.' } });
      }
    } else if (action === 'delete') {
      if (!admin && !PUBLIC_DELETE_TABLES.has(table)) {
        return res.status(401).json({ data: null, error: { message: 'Apenas administradores podem excluir desta tabela.' } });
      }
    } else {
      // update / upsert
      if (!admin) {
        return res.status(401).json({ data: null, error: { message: 'Apenas administradores podem modificar dados.' } });
      }
    }

    const pool = getPool();
    const safeTable = `public.${assertIdent(table)}`;
    const params: any[] = [];

    if (action === 'select') {
      const canCache = !admin && PUBLIC_CACHEABLE_TABLES.has(table);
      const cacheKey = canCache
        ? JSON.stringify({ table, columns, filters, orders, limit, range, single, maybeSingle, count, head })
        : '';

      if (canCache) {
        const hit = readCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          res.setHeader('X-Cache', 'HIT');
          return res.status(200).json(hit.payload);
        }
      }

      const where = buildWhereClause(filters, params);
      let totalCount: number | null = null;

      if (count || head) {
        const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM ${safeTable}${where}`, params);
        totalCount = countRes.rows[0]?.total ?? 0;
        if (head) {
          const out = { data: null, count: totalCount, error: null };
          if (canCache) readCache.set(cacheKey, { expiresAt: Date.now() + 30000, payload: out });
          return res.status(200).json(out);
        }
      }

      const selectCols = parseSelectColumns(columns);
      let sql = `SELECT ${selectCols} FROM ${safeTable}${where}`;

      if (Array.isArray(orders) && orders.length > 0) {
        const orderParts = orders.map((o: any) => {
          const dir = o.ascending === false ? 'DESC' : 'ASC';
          const nulls = o.nullsFirst === true ? ' NULLS FIRST' : o.nullsFirst === false ? ' NULLS LAST' : '';
          return `${assertIdent(o.column)} ${dir}${nulls}`;
        });
        sql += ` ORDER BY ${orderParts.join(', ')}`;
      }

      if (range && typeof range.from === 'number' && typeof range.to === 'number') {
        const lim = Math.max(0, range.to - range.from + 1);
        sql += ` LIMIT ${lim} OFFSET ${Math.max(0, range.from)}`;
      } else if (typeof limit === 'number' && limit > 0) {
        sql += ` LIMIT ${Math.min(limit, 5000)}`;
      }

      const result = await pool.query(sql, params);
      let data: any = result.rows;
      if (single) {
        if (result.rows.length === 0) {
          return res.status(200).json({ data: null, error: { message: 'Nenhum registro encontrado.', code: 'PGRST116' } });
        }
        data = result.rows[0];
      } else if (maybeSingle) {
        data = result.rows[0] ?? null;
      }

      const out = { data, count: totalCount, error: null };
      if (canCache) {
        if (readCache.size > 100) readCache.clear();
        readCache.set(cacheKey, { expiresAt: Date.now() + 30000, payload: out });
      }
      return res.status(200).json(out);
    }

    // Qualquer operação de escrita limpa o cache de leitura pública
    readCache.clear();

    if (action === 'insert' || action === 'upsert') {
      const rowsInput = Array.isArray(payload) ? payload : [payload];
      if (rowsInput.length === 0 || !rowsInput[0]) {
        return res.status(400).json({ data: null, error: { message: 'Payload vazio.' } });
      }

      const keys = Object.keys(rowsInput[0]).filter((k) => SAFE_IDENT.test(k));
      if (keys.length === 0) {
        return res.status(400).json({ data: null, error: { message: 'Nenhuma coluna válida informada.' } });
      }

      const colList = keys.map(assertIdent).join(', ');
      const rowPlaceholders: string[] = [];

      for (const row of rowsInput) {
        const phs: string[] = [];
        for (const k of keys) {
          const val = row[k];
          params.push(val === undefined ? null : (typeof val === 'object' && val !== null && !(val instanceof Date) ? JSON.stringify(val) : val));
          phs.push(`$${params.length}`);
        }
        rowPlaceholders.push(`(${phs.join(', ')})`);
      }

      let sql = `INSERT INTO ${safeTable} (${colList}) VALUES ${rowPlaceholders.join(', ')}`;

      if (action === 'upsert' && onConflict) {
        const conflictCols = String(onConflict)
          .split(',')
          .map((c) => assertIdent(c.trim()))
          .join(', ');
        const updateSet = keys
          .filter((k) => !String(onConflict).split(',').map((c) => c.trim()).includes(k))
          .map((k) => `${assertIdent(k)} = EXCLUDED.${assertIdent(k)}`)
          .join(', ');

        if (updateSet) {
          sql += ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateSet}`;
        } else {
          sql += ` ON CONFLICT (${conflictCols}) DO NOTHING`;
        }
      }

      if (returning || single || maybeSingle) {
        sql += ` RETURNING ${parseSelectColumns(columns)}`;
      }

      const result = await pool.query(sql, params);
      let data: any = returning ? result.rows : null;
      if (single) data = result.rows[0] ?? null;
      else if (maybeSingle) data = result.rows[0] ?? null;

      return res.status(200).json({ data, error: null });
    }

    if (action === 'update') {
      if (!payload || typeof payload !== 'object') {
        return res.status(400).json({ data: null, error: { message: 'Payload de atualização inválido.' } });
      }

      const keys = Object.keys(payload).filter((k) => SAFE_IDENT.test(k) && payload[k] !== undefined);
      if (keys.length === 0) {
        return res.status(400).json({ data: null, error: { message: 'Nenhum campo para atualizar.' } });
      }

      const setParts = keys.map((k) => {
        const val = payload[k];
        params.push(typeof val === 'object' && val !== null && !(val instanceof Date) ? JSON.stringify(val) : val);
        return `${assertIdent(k)} = $${params.length}`;
      });

      const where = buildWhereClause(filters, params);
      if (!where) {
        return res.status(400).json({ data: null, error: { message: 'Filtro obrigatório para UPDATE.' } });
      }

      let sql = `UPDATE ${safeTable} SET ${setParts.join(', ')}${where}`;
      if (returning || single || maybeSingle) {
        sql += ` RETURNING ${parseSelectColumns(columns)}`;
      }

      const result = await pool.query(sql, params);
      let data: any = returning ? result.rows : null;
      if (single) data = result.rows[0] ?? null;
      else if (maybeSingle) data = result.rows[0] ?? null;

      return res.status(200).json({ data, error: null });
    }

    if (action === 'delete') {
      const where = buildWhereClause(filters, params);
      if (!where) {
        return res.status(400).json({ data: null, error: { message: 'Filtro obrigatório para DELETE.' } });
      }

      let sql = `DELETE FROM ${safeTable}${where}`;
      if (returning) {
        sql += ` RETURNING ${parseSelectColumns(columns)}`;
      }

      const result = await pool.query(sql, params);
      return res.status(200).json({ data: returning ? result.rows : null, error: null });
    }

    return res.status(400).json({ data: null, error: { message: `Ação inválida: ${action}` } });
  } catch (err: any) {
    console.error('[api/db] Error:', err);
    return res.status(500).json({ data: null, error: { message: err?.message || 'Erro no banco de dados' } });
  }
}
