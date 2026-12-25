import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireWalletUser, type WalletUser } from '@/app/lib/wallet-auth';
import { getWalletUser } from '@/app/lib/wallet-auth';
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

  let body: { demoMode?: unknown; resetDemo?: unknown; name?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const hasDemoMode = body.demoMode !== undefined;
  const hasReset = body.resetDemo !== undefined;
  const hasName = body.name !== undefined;
  if (
    (hasDemoMode && typeof body.demoMode !== 'boolean') ||
    (hasReset && typeof body.resetDemo !== 'boolean') ||
    (hasName && typeof body.name !== 'string')
  ) {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  let name = user.name;
  if (hasName) {
    const trimmed = String(body.name).trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2 || trimmed.length > 60) {
      return Response.json({ error: 'Nom invalide (2 à 60 caractères).' }, { status: 400 });
    }
    await env.DB.prepare('UPDATE wallet_users SET name = ? WHERE id = ?')
      .bind(trimmed, user.id)
      .run();
    name = trimmed;
  }

  let demoMode = user.demo_mode === 1;
  if (hasDemoMode) {
    demoMode = body.demoMode === true;
    await env.DB.prepare('UPDATE wallet_users SET demo_mode = ? WHERE id = ?')
      .bind(demoMode ? 1 : 0, user.id)
      .run();
  }
  if (demoMode) await ensureDemoAccount(user.id);
  if (body.resetDemo === true) await resetDemoPortfolio(user.id);

  return Response.json(await buildPayload({ ...user, name, demo_mode: demoMode ? 1 : 0 }), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
