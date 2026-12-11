// BUD-97 client: a cash check is retried with the identical body (the server
// replays by check id), a 409 "changed" brings the new figures back without a
// retry, and other refusals are final.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  sendWalletCheck,
  WalletChangedError,
  WalletCheckRefusedError,
  WalletCheckUnconfirmedError,
} from "./useWalletCheck";
import { RequestTimeoutError, safeFetch } from "@/lib/safeFetch";

vi.mock("@/lib/safeFetch", async (original) => ({
  ...(await original<typeof import("@/lib/safeFetch")>()),
  safeFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(safeFetch);
const respond = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;
const noWait = async () => undefined;
const body = { check_id: "c1", mode: "observe", counted: 100, seen_posted: 150, seen_expected: 150 };

beforeEach(() => fetchMock.mockReset());

describe("sendWalletCheck", () => {
  it("retries a timeout with the identical request and returns the committed check", async () => {
    fetchMock
      .mockRejectedValueOnce(new RequestTimeoutError(15_000))
      .mockResolvedValueOnce(respond(200, { check_id: "c1", delta: 0, posted_balance: 150, replay: true }));
    const result = await sendWalletCheck("/x", "POST", body, noWait);
    expect(result).toMatchObject({ check_id: "c1", delta: 0, posted_balance: 150 });
    const sent = fetchMock.mock.calls.map(([, init]) => (init as RequestInit).body);
    expect(sent).toEqual([JSON.stringify(body), JSON.stringify(body)]);
  });

  it("brings back the new figures on 409 changed, without retrying", async () => {
    fetchMock.mockResolvedValueOnce(
      respond(409, { code: "changed", posted_balance: 90, expected_cash: 78 }),
    );
    const error = (await sendWalletCheck("/x", "POST", body, noWait).catch(
      (e: unknown) => e,
    )) as WalletChangedError;
    expect(error).toBeInstanceOf(WalletChangedError);
    expect(error.figures).toEqual({ posted: 90, expected: 78 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats other 4xx as final", async () => {
    fetchMock.mockResolvedValueOnce(respond(409, { error: "Checked again since", code: "superseded" }));
    await expect(sendWalletCheck("/x", "DELETE", body, noWait)).rejects.toBeInstanceOf(
      WalletCheckRefusedError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up as unconfirmed after the retries (a write failure never looks saved)", async () => {
    fetchMock.mockResolvedValue(respond(500, { error: "Not saved" }));
    await expect(sendWalletCheck("/x", "POST", body, noWait)).rejects.toBeInstanceOf(
      WalletCheckUnconfirmedError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
