import { walletCountRoute } from "@/lib/walletCountRoute";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; checkId: string }> };

export async function GET(req: Request, { params }: Context) {
  return walletCountRoute(req, await params, "state");
}

export async function POST(req: Request, { params }: Context) {
  return walletCountRoute(req, await params, "explain");
}

export async function DELETE(req: Request, { params }: Context) {
  return walletCountRoute(req, await params, "undoExplain");
}
