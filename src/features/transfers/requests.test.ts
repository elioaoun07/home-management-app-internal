import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { TransferRequestSetupError, transferRequestSetup } from "@/lib/transferRequestSetup";
import { transferRequestsQuery } from "./requests";

vi.mock("@/lib/connectivityManager", () => ({ isReallyOnline: () => true }));
afterEach(() => vi.unstubAllGlobals());

it("keeps setup failures out of the inbox and recovers on a later read", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(transferRequestSetup, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const client = new QueryClient();
  const options = { ...transferRequestsQuery("payer"), retryDelay: 0 };
  try {
    await expect(client.fetchQuery(options)).rejects.toBeInstanceOf(TransferRequestSetupError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(options.queryKey)).toBeUndefined();

    fetch.mockResolvedValueOnce(Response.json({ error: "Temporary failure" }, { status: 500 }))
      .mockResolvedValueOnce(Response.json([]));
    await expect(client.fetchQuery(options)).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    client.clear();
  }
});
