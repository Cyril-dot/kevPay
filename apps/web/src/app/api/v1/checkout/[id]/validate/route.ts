import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/v1/checkout/[id]/validate — proxy to the API's public
 * OTP validate route (client_secret in ?cs=). Shadowed by the
 * next.config rewrite in production (see momo/route.ts); kept in
 * agreement with it: same path, same body, cs encoded, and an
 * unreachable backend answers a JSON 502 the page can show.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const cs = req.nextUrl.searchParams.get('cs') ?? '';
  const apiUrl = process.env.KEVPAY_API_URL ?? 'http://localhost:3000';
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Invalid request body.' } },
      { status: 400 },
    );
  }
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/v1/checkout/${id}/validate?cs=${encodeURIComponent(cs)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return NextResponse.json(
      { error: { code: 'backend_unavailable', message: 'The payment service is not reachable right now. Please try again in a few minutes.' } },
      { status: 502 },
    );
  }
  const data = await res.json().catch(() => null);
  if (data === null) {
    return NextResponse.json(
      { error: { code: 'backend_unavailable', message: 'The payment service returned an unreadable response. Please try again in a few minutes.' } },
      { status: 502 },
    );
  }
  return NextResponse.json(data, { status: res.status });
}
