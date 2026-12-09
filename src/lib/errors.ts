export type ErrorCode =
  | "INVALID_ADDRESS"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UPSTREAM"
  | "CONFIG";

export class BriefError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export class UpstreamError extends Error {
  constructor(
    public source: "coingecko" | "solana-rpc",
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
