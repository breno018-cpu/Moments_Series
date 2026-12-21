import { verifyAdminToken, setCors } from './_lib/db.js';
import { uploadToR2 } from './_lib/r2.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '12mb',
    },
  },
};

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: { message: 'Method not allowed' } });
  }

  try {
    const admin = verifyAdminToken(req.headers?.authorization);
    if (!admin) {
      return res.status(401).json({ error: { message: 'Autenticação administrativa necessária para upload.' } });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { bucket = 'series-images', path: filePath, base64, contentType = 'image/jpeg' } = body;

    if (!filePath || !base64) {
      return res.status(400).json({ error: { message: 'Parâmetros path e base64 são obrigatórios.' } });
    }

    const cleanBucket = String(bucket).replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanPath = String(filePath).replace(/^\/+/, '').replace(/\.\./g, '');
    const fullKey = `${cleanBucket}/${cleanPath}`;

    const cleanBase64 = String(base64).includes(',') ? String(base64).split(',')[1] : String(base64);
    const buffer = Buffer.from(cleanBase64, 'base64');

    const { publicUrl } = await uploadToR2(fullKey, buffer, contentType);
    return res.status(200).json({ data: { path: fullKey, publicUrl }, error: null });
  } catch (err: any) {
    console.error('[api/storage] Upload error:', err);
    return res.status(500).json({ data: null, error: { message: err?.message || 'Erro ao fazer upload para R2' } });
  }
}
