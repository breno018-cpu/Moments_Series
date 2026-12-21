import crypto from 'crypto';

function hmac(key: string | Buffer, str: string): Buffer {
  return crypto.createHmac('sha256', key).update(str).digest();
}

function sha256(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function getR2PublicUrl(keyName: string): string {
  const base = (process.env.R2_PUBLIC_URL || 'https://pub-279e91906abe4267a086ad5ef2656478.r2.dev').replace(/\/$/, '');
  const cleanKey = keyName.replace(/^\/+/, '');
  return `${base}/${cleanKey}`;
}

export async function uploadToR2(
  keyName: string,
  buffer: Buffer,
  contentType = 'application/octet-stream'
): Promise<{ publicUrl: string }> {
  const endpointRaw = process.env.R2_ENDPOINT || '';
  const endpoint = endpointRaw.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const bucket = process.env.R2_BUCKET || 'moments-capas';
  const accessKey = process.env.R2_ACCESS_KEY_ID || '';
  const secretKey = process.env.R2_SECRET_ACCESS_KEY || '';

  if (!endpoint || !accessKey || !secretKey) {
    throw new Error('Credenciais do Cloudflare R2 não configuradas.');
  }

  const cleanKey = keyName.replace(/^\/+/, '');
  const encodedKey = cleanKey.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${bucket}/${encodedKey}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const payloadHash = sha256(buffer);
  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${endpoint}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const response = await fetch(`https://${endpoint}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: authHeader,
    },
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Falha ao enviar para R2 (${response.status}): ${errText.slice(0, 200)}`);
  }

  return { publicUrl: getR2PublicUrl(cleanKey) };
}
