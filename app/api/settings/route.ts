import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireWalletUser, type WalletUser } from '@/app/lib/wallet-auth';
import { getWalletUser } from '@/app/lib/wallet-auth';
import { avatarUrlFor, normalizeUsername } from '@/app/lib/profile-shared';
import {
  ensureDemoAccount,
  getDemoState,
  resetDemoPortfolio,
} from '@/app/lib/demo-trading';

async function buildPayload(user: WalletUser) {
  const demoMode = user.demo_mode === 1;
  const demo = demoMode ? await getDemoState(user.id) : null;
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      username: user.username ?? null,
      avatarUrl: avatarUrlFor(user.id, user.avatar_updated_at),
      isAdmin: user.is_admin === 1,
    },
    preferences: {
      demoMode,
    },
    demo,
  };
}

export async function GET(request: Request) {
  const user = await getWalletUser(request);
  if (!user) {
    return Response.json(
      { user: null, preferences: { demoMode: false }, demo: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return Response.json(await buildPayload(user), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  let body: { demoMode?: unknown; resetDemo?: unknown; name?: unknown; username?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const hasDemoMode = body.demoMode !== undefined;
  const hasReset = body.resetDemo !== undefined;
  const hasName = body.name !== undefined;
  const hasUsername = body.username !== undefined;
  if (
    (hasDemoMode && typeof body.demoMode !== 'boolean') ||
    (hasReset && typeof body.resetDemo !== 'boolean') ||
    (hasName && typeof body.name !== 'string') ||
    (hasUsername && typeof body.username !== 'string')
  ) {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  let name = user.name;
  if (hasName) {
    const trimmed = String(body.name).trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2 || trimmed.length > 60) {
      return Response.json({ error: 'Nom invalide (2 à 60 caractères).' }, { status: 400 });
    }
    name = trimmed;
  }

  let username = user.username ?? null;
  if (hasUsername) {
    const normalized = normalizeUsername(body.username);
    if (!normalized) {
      return Response.json(
        { error: 'Nom d’utilisateur invalide (3 à 20 caractères : lettres, chiffres, _).' },
        { status: 400 },
      );
    }
    if (normalized !== username) {
      const taken = await env.DB.prepare(
        'SELECT id FROM wallet_users WHERE username = ? COLLATE NOCASE AND id <> ? LIMIT 1',
      )
        .bind(normalized, user.id)
        .first<{ id: string }>();
      if (taken) {
        return Response.json({ error: 'Ce nom d’utilisateur est déjà pris.' }, { status: 409 });
      }
    }
    username = normalized;
  }

  let demoMode = user.demo_mode === 1;
  if (hasDemoMode) demoMode = body.demoMode === true;

  const statements: D1PreparedStatement[] = [];
  if (name !== user.name) {
    statements.push(
      env.DB.prepare('UPDATE wallet_users SET name = ? WHERE id = ?').bind(name, user.id),
    );
  }
  if (username !== (user.username ?? null)) {
    statements.push(
      env.DB.prepare('UPDATE wallet_users SET username = ? WHERE id = ?').bind(username, user.id),
    );
  }
  if (demoMode !== (user.demo_mode === 1)) {
    statements.push(
      env.DB.prepare('UPDATE wallet_users SET demo_mode = ? WHERE id = ?').bind(
        demoMode ? 1 : 0,
        user.id,
      ),
    );
  }
  if (statements.length > 0) {
    try {
      await env.DB.batch(statements);
    } catch {
      return Response.json({ error: 'Ce nom d’utilisateur est déjà pris.' }, { status: 409 });
    }
  }

  if (demoMode) await ensureDemoAccount(user.id);
  if (body.resetDemo === true) await resetDemoPortfolio(user.id);

  return Response.json(await buildPayload({ ...user, name, username, demo_mode: demoMode ? 1 : 0 }), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
