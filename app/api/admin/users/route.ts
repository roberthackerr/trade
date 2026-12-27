import { env } from 'cloudflare:workers';
import { hasSameOrigin, isAdminEmail, requireAdmin } from '@/app/lib/wallet-auth';

type AdminUserRow = {
  id: string;
  email: string;
  name: string;
  username: string | null;
  avatar_updated_at: number | null;
  is_admin: number;
  demo_mode: number;
  created_at: number;
  balance: number;
  holdings_count: number;
  trades_count: number;
  pending_requests: number;
  kyc_status: string | null;
};

type AdjustmentRow = {
  id: string;
  user_id: string;
  email: string;
  amount: number;
  reason: string;
  admin: string;
  created_at: number;
};

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  const [usersRes, adjustmentsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.username, u.avatar_updated_at, u.is_admin, u.demo_mode, u.created_at,
              COALESCE(a.balance, 0) AS balance,
              (SELECT COUNT(*) FROM wallet_holdings h WHERE h.user_id = u.id) AS holdings_count,
              (SELECT COUNT(*) FROM wallet_trades t WHERE t.user_id = u.id) AS trades_count,
              (SELECT COUNT(*) FROM wallet_requests_all r WHERE r.user_id = u.id AND r.status = 'pending') AS pending_requests,
              (SELECT k.status FROM kyc_submissions k WHERE k.user_id = u.id) AS kyc_status
       FROM wallet_users u
       LEFT JOIN wallet_accounts a ON a.user_id = u.id
       ORDER BY u.created_at DESC LIMIT 500`,
    ).all<AdminUserRow>(),
    env.DB.prepare(
      `SELECT w.id, w.user_id, u.email, w.amount, w.reason, w.admin, w.created_at
       FROM wallet_adjustments w JOIN wallet_users u ON u.id = w.user_id
       ORDER BY w.created_at DESC LIMIT 50`,
    ).all<AdjustmentRow>(),
  ]);

  const users = (usersRes.results ?? []).map((row) => ({
    ...row,
    is_admin: row.is_admin === 1 || isAdminEmail(row.email) ? 1 : 0,
  }));
  const totals = {
    users: users.length,
    realBalance: users.reduce((sum, user) => sum + Number(user.balance ?? 0), 0),
    pendingRequests: users.reduce((sum, user) => sum + Number(user.pending_requests ?? 0), 0),
  };
  return Response.json(
    { users, adjustments: adjustmentsRes.results ?? [], totals },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: {
    action?: unknown;
    userId?: unknown;
    amount?: unknown;
    reason?: unknown;
    isAdmin?: unknown;
    demoMode?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const action = body.action;
  const userId = typeof body.userId === 'string' ? body.userId : '';
  if (!userId || userId.length > 64) {
    return Response.json({ error: 'Utilisateur invalide.' }, { status: 400 });
  }
  const target = await env.DB.prepare(
    'SELECT id, email, is_admin FROM wallet_users WHERE id = ? LIMIT 1',
  )
    .bind(userId)
    .first<{ id: string; email: string; is_admin: number }>();
  if (!target) {
    return Response.json({ error: 'Utilisateur introuvable.' }, { status: 404 });
  }
  const now = Math.floor(Date.now() / 1000);

  if (action === 'adjust_balance') {
    const amount = body.amount;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount === 0 ||
      Math.abs(amount) > 1_000_000_000
    ) {
      return Response.json(
        { error: 'Montant invalide (entier non nul, maximum 1 000 000 000 Ar).' },
        { status: 400 },
      );
    }
    if (reason.length < 2 || reason.length > 200) {
      return Response.json(
        { error: 'Un motif de 2 à 200 caractères est requis.' },
        { status: 400 },
      );
    }
    const adjustmentId = crypto.randomUUID();
    const balanceStatement =
      amount > 0
        ? env.DB.prepare(
            `INSERT INTO wallet_accounts (user_id, balance, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               balance = wallet_accounts.balance + excluded.balance,
               updated_at = excluded.updated_at`,
          ).bind(userId, amount, now)
        : env.DB.prepare(
            `UPDATE wallet_accounts
             SET balance = balance + ?, updated_at = ?
             WHERE user_id = ? AND balance + ? >= 0`,
          ).bind(amount, now, userId, amount);
    const results = await env.DB.batch([
      balanceStatement,
      env.DB.prepare(
        `INSERT INTO wallet_adjustments (id, user_id, amount, reason, admin, created_at)
         SELECT ?, ?, ?, ?, 'admin', ? WHERE changes() = 1`,
      ).bind(adjustmentId, userId, amount, reason, now),
    ]);
    if (!results[0]?.meta?.changes) {
      return Response.json(
        { error: 'Solde insuffisant : le débit rendrait le solde négatif.' },
        { status: 409 },
      );
    }
    const account = await env.DB.prepare(
      'SELECT balance FROM wallet_accounts WHERE user_id = ? LIMIT 1',
    )
      .bind(userId)
      .first<{ balance: number }>();
    return Response.json(
      { ok: true, balance: account?.balance ?? 0 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (action === 'set_admin') {
    if (typeof body.isAdmin !== 'boolean') {
      return Response.json({ error: 'Valeur administrateur invalide.' }, { status: 400 });
    }
    if (!body.isAdmin && isAdminEmail(target.email)) {
      return Response.json(
        { error: 'Le compte propriétaire reste administrateur en permanence.' },
        { status: 400 },
      );
    }
    await env.DB.prepare('UPDATE wallet_users SET is_admin = ? WHERE id = ?')
      .bind(body.isAdmin ? 1 : 0, userId)
      .run();
    return Response.json({ ok: true, is_admin: body.isAdmin ? 1 : 0 });
  }

  if (action === 'set_demo') {
    if (typeof body.demoMode !== 'boolean') {
      return Response.json({ error: 'Valeur mode démo invalide.' }, { status: 400 });
    }
    await env.DB.prepare('UPDATE wallet_users SET demo_mode = ? WHERE id = ?')
      .bind(body.demoMode ? 1 : 0, userId)
      .run();
    return Response.json({ ok: true, demo_mode: body.demoMode ? 1 : 0 });
  }

  return Response.json({ error: 'Action administrateur inconnue.' }, { status: 400 });
}
