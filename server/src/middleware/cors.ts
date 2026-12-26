import cors from 'cors';
import type { RequestHandler } from 'express';

export function createCorsMiddleware(clientUrl: string): RequestHandler {
  const allowedOrigins = new Set([clientUrl]);
  try {
    const url = new URL(clientUrl);
    if (url.hostname.startsWith('www.')) {
      allowedOrigins.add(`${url.protocol}//${url.hostname.slice(4)}`);
    } else if (!url.hostname.includes('localhost')) {
      allowedOrigins.add(`${url.protocol}//www.${url.hostname}`);
    }
  } catch {
    // Keep only the explicitly configured value if no counterpart can be derived.
  }

  const allowedCors = cors({ origin: true, credentials: true });

  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin || allowedOrigins.has(origin)) {
      return allowedCors(req, res, next);
    }

    // End denied requests here, without CORS headers or a false 5xx alarm.
    res.vary('Origin');
    res.set('Cache-Control', 'no-store');
    res.status(403).json({ error: 'Origin not allowed' });
  };
}
