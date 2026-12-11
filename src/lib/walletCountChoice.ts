export interface OverlappingCount {
  id: string;
  date: string;
  counted: number;
  remaining: number;
}

export interface WalletEntryTiming {
  accepted_count_ids?: string[];
  entry_timezone?: string;
  review_today?: boolean;
}

export class WalletCountChoice extends Error {
  constructor(
    readonly counts: OverlappingCount[],
    readonly canExplain = true,
  ) {
    super("This purchase may explain a cash count");
  }
}
