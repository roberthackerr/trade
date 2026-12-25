import { env } from 'cloudflare:workers';
import { requireWalletUser, hasSameOrigin } from '@/app/lib/wallet-auth';

type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  amount_micro: number | null;
  currency: string | null;
  link: string | null;
  is_read: number;
  created_at: number;
};

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const limitRaw = Number(new URL(request.url).searchParams.get('limit') ?? '30');
  const limit = Number.isFinite(limitRaw)
    ? Math.min(50, Math.max(1, Math.floor(limitRaw)))
    : 30;

  const [rows, unreadRow] = await Promise.all([
    env.DB.prepare(
      `SELECT id, type, title, body, amount_micro, currency, link, is_read, created_at
       FROM wallet_notifications WHERE user_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
      .bind(user.id, limit)
      .all<NotificationRow>(),
    env.DB.prepare(
      'SELECT COUNT(*) AS unread FROM wallet_notifications WHERE user_id = ? AND is_read = 0',
    )
      .bind(user.id)
      .first<{ unread: number }>(),
  ]);

  return Response.json(
    {
      notifications: rows.results ?? [],
      unread: unreadRow?.unread ?? 0,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  let body: { id?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    // Empty body = mark everything read.
  }
  const id = typeof body.id === 'string' ? body.id : '';

  if (id) {
    if (id.length > 64) {
      return Response.json({ error: 'Notification invalide.' }, { status: 400 });
    }
    await env.DB.prepare(
      'UPDATE wallet_notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
    )
      .bind(id, user.id)
      .run();
  } else {
    await env.DB.prepare(
      'UPDATE wallet_notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0',
    )
      .bind(user.id)
      .run();
  }

  const unreadRow = await env.DB.prepare(
    'SELECT COUNT(*) AS unread FROM wallet_notifications WHERE user_id = ? AND is_read = 0',
  )
    .bind(user.id)
    .first<{ unread: number }>();

  return Response.json(
    { success: true, unread: unreadRow?.unread ?? 0 },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
