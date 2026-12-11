import { walletCountRoute } from "@/lib/walletCountRoute";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Context) {
  return walletCountRoute(req, await params, "check");
}

export async function DELETE(req: Request, { params }: Context) {
  return walletCountRoute(req, await params, "undoCheck");
}
