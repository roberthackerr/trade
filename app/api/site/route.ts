import { getSiteSettings } from '@/app/lib/site-settings';

export async function GET() {
  return Response.json(
    { site: await getSiteSettings() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
