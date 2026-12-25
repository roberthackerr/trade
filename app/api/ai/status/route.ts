import { env } from 'cloudflare:workers';
import { requireWalletUser } from '@/app/lib/wallet-auth';
import { getSiteSettings } from '@/app/lib/site-settings';
import { isAiConfigured } from '@/app/lib/ai';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { getAvailableValueMgaMicro } from '@/app/lib/wallet-auto-convert';
import { userWalletCurrency } from '@/app/lib/notifications';
import { pairRate, type AnyCurrency } from '@/app/lib/pairs';

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const [site, access, snapshot] = await Promise.all([
    getSiteSettings(),
    env.DB.prepare(
      'SELECT status, expires_at FROM wallet_ai_access WHERE user_id = ? LIMIT 1',
    )
      .bind(user.id)
      .first<{ status: string; expires_at: number }>(),
    getFxSnapshot(),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const active = !!access && access.status === 'active' && access.expires_at > now;

  // Get user's preferred currency and convert price
  const userCurrency = await userWalletCurrency(user.id) as AnyCurrency;
  let priceInCurrency: number | null = null;
  if (snapshot && site.aiPriceMga > 0) {
    if (userCurrency === 'MGA') {
      priceInCurrency = site.aiPriceMga;
    } else {
      const pair = pairRate(snapshot.quotes, 'MGA', userCurrency);
      if (pair && Number.isFinite(pair.mid) && pair.mid > 0) {
        // pair.mid = valeur d'1 MGA dans la devise de l'utilisateur.
        priceInCurrency = Math.ceil(site.aiPriceMga * pair.mid * 1_000_000) / 1_000_000;
      }
    }
  }

  let availableMga: number | null = null;
  if (!active && snapshot) {
    const valueMicro = await getAvailableValueMgaMicro(user.id, snapshot);
    availableMga = Math.floor(Number(valueMicro / BigInt(1_000_000)));
  }

  return Response.json(
    {
      enabled: site.aiEnabled,
      priceMga: site.aiPriceMga,
      priceInCurrency,
      currency: userCurrency,
      durationDays: site.aiDurationDays,
      provider: site.aiProvider,
      aiConfigured: isAiConfigured(),
      availableMga,
      access: active
        ? { active: true, expiresAt: access.expires_at }
        : { active: false, expiresAt: access?.expires_at ?? null },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
