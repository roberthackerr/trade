import { NextRequest, NextResponse } from 'next/server';
import { buildHistoryResponse } from '@/app/lib/history-server';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const rawRange = searchParams.get('range') || '1m';
  const response = await buildHistoryResponse(
    searchParams.get('currency') || 'USD',
    searchParams.get('quote') || 'MGA',
    rawRange,
  );
  return NextResponse.json(response, {
    headers: {
      'Cache-Control':
        rawRange === 'live' || rawRange === 'today'
          ? 'no-store'
          : 'public, s-maxage=300, stale-while-revalidate=600',
    },
  });
}
