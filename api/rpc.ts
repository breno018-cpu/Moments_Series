import { getPool, verifyAdminToken, setCors } from './_lib/db.js';

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ data: null, error: { message: 'Method not allowed' } });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { fn, args = {} } = body;
    const pool = getPool();

    if (fn === 'is_admin') {
      const admin = verifyAdminToken(req.headers?.authorization);
      if (admin) return res.status(200).json({ data: true, error: null });

      const userId = args.user_id;
      if (!userId) return res.status(200).json({ data: false, error: null });

      const { rows } = await pool.query(
        "SELECT 1 FROM public.user_roles WHERE user_id = $1 AND role = 'admin' LIMIT 1",
        [userId]
      );
      return res.status(200).json({ data: rows.length > 0, error: null });
    }

    if (fn === 'get_order_by_token') {
      const token = String(args.token || '').trim();
      if (!token) return res.status(200).json({ data: [], error: null });

      const { rows } = await pool.query(
        'SELECT * FROM public.orders WHERE order_token = $1 LIMIT 1',
        [token]
      );
      return res.status(200).json({ data: rows, error: null });
    }

    if (fn === 'get_purchases_by_order_token') {
      const token = String(args.token || '').trim();
      if (!token) return res.status(200).json({ data: [], error: null });

      const { rows } = await pool.query(
        `SELECT p.*
         FROM public.purchases p
         INNER JOIN public.orders o ON o.id = p.order_id
         WHERE o.order_token = $1
         ORDER BY p.purchased_at DESC`,
        [token]
      );
      return res.status(200).json({ data: rows, error: null });
    }

    if (fn === 'validate_and_register_access') {
      const token = String(args.token || '').trim();
      if (!token) {
        return res.status(200).json({
          data: [{ valid: false, access_link: null, series_id: null, series_title: null, message: 'Token não fornecido' }],
          error: null,
        });
      }

      const { rows } = await pool.query(
        'SELECT * FROM public.purchases WHERE access_token = $1 LIMIT 1',
        [token]
      );

      if (rows.length === 0) {
        return res.status(200).json({
          data: [{ valid: false, access_link: null, series_id: null, series_title: null, message: 'Token de acesso inválido ou não encontrado.' }],
          error: null,
        });
      }

      const purchase = rows[0];
      let accessLink = purchase.access_link || '';
      let seriesTitle = 'Série Adquirida';

      // Busca título e link atualizado no catálogo
      const sRow = await pool.query('SELECT title FROM public.series WHERE id = $1 LIMIT 1', [purchase.series_id]);
      if (sRow.rows[0]?.title) {
        seriesTitle = sRow.rows[0].title;
      } else {
        const aRow = await pool.query('SELECT title FROM public.animes WHERE id = $1 LIMIT 1', [purchase.series_id]);
        if (aRow.rows[0]?.title) seriesTitle = aRow.rows[0].title;
      }

      if (!accessLink || accessLink.toLowerCase().includes('não disponível')) {
        const sLink = await pool.query(
          'SELECT access_link FROM public.series_access_links WHERE series_id = $1 LIMIT 1',
          [purchase.series_id]
        );
        if (sLink.rows[0]?.access_link) {
          accessLink = sLink.rows[0].access_link;
        } else {
          const aLink = await pool.query(
            'SELECT access_link FROM public.anime_access_links WHERE anime_id = $1 LIMIT 1',
            [purchase.series_id]
          );
          if (aLink.rows[0]?.access_link) {
            accessLink = aLink.rows[0].access_link;
          }
        }
      }

      await pool.query(
        'UPDATE public.purchases SET access_count = COALESCE(access_count, 0) + 1, accessed_at = now() WHERE id = $1',
        [purchase.id]
      );

      return res.status(200).json({
        data: [{
          valid: true,
          access_link: accessLink,
          series_id: purchase.series_id,
          series_title: seriesTitle,
          message: 'Acesso liberado com sucesso!',
        }],
        error: null,
      });
    }

    if (fn === 'update_page_view_time') {
      const id = args._id;
      const seconds = Number(args._seconds || 0);
      if (id && seconds > 0) {
        await pool.query(
          'UPDATE public.page_views SET time_on_page_seconds = $1 WHERE id = $2',
          [Math.round(seconds), id]
        );
      }
      return res.status(200).json({ data: true, error: null });
    }

    return res.status(400).json({ data: null, error: { message: `Função RPC desconhecida: ${fn}` } });
  } catch (err: any) {
    console.error('[api/rpc] Error:', err);
    return res.status(500).json({ data: null, error: { message: err?.message || 'Erro interno na RPC' } });
  }
}
