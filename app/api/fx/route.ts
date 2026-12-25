import { NextResponse } from 'next/server';
import { getFxSnapshot } from '@/app/lib/fx-server';

export async function GET() {
  const payload = await getFxSnapshot();
  if (!payload) {
    return NextResponse.json(
      { error: 'Unable to fetch live USD/MGA rate from upstream feeds' },
      { status: 502 }
    );
  }
  return NextResponse.json(payload, {
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
