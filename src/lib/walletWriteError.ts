import { NextResponse } from "next/server";

export function walletWriteError(error: { code: string; message: string }) {
  const status =
    (
      {
        "23505": 409,
        PT404: 404,
        PT400: 400,
        PT409: 409,
        "42501": 404,
        P0002: 404,
        "22023": 400,
        "22P02": 400,
        "22007": 400,
        "23514": 400,
      } as Record<string, number>
    )[error.code] ?? 503;
  const message =
    status === 404
      ? "Entry unavailable"
      : status === 503
        ? "Wallet write unconfirmed"
        : error.message;
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}
