/** A physical count is evidence. The expected figures come from posted money and paid drafts. */
export interface WalletObservation {
  id: string;
  root_id: string;
  root_recorded_at?: string;
  root_opening_cash?: number;
  kind: "observation" | "match" | "legacy";
  at: string;
  counted_at?: string;
  recorded_at: string;
  date: string;
  currency: string;
  counted: number;
  expected: number;
  initial_counted: number;
  initial_expected: number;
  current_expected: number;
  difference: number;
  original_gap: number;
  remaining: number;
  closed: boolean;
  closed_at: string | null;
  superseded?: boolean;
  undone: boolean;
  can_undo?: boolean;
}
