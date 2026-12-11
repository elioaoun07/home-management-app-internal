export const transferRequestSetup = {
  code: "transfer_requests_setup_required",
  error: "Money requests need a database update.",
  migration: "2026-12-10_transfer-requests.sql",
} as const;

export class TransferRequestSetupError extends Error {
  constructor() {
    super(transferRequestSetup.error);
    this.name = "TransferRequestSetupError";
  }
}
