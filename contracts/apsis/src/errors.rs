use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ApsisError {
    MarketNotFound = 1,
    MarketAlreadyResolved = 2,
    MarketNotResolved = 3,
    TradingClosed = 4,
    AntiSnipeActive = 5,
    SigmaBelowMin = 6,
    SkewOutOfRange = 7,
    StakeTooSmall = 8,
    InvalidTimeRange = 9,
    InvalidParams = 10,
    CertificateFailed = 11,
    VaultInsolvent = 12,
    PositionNotFound = 13,
    AlreadyClaimed = 14,
    Unauthorized = 15,
    OracleStale = 16,
    OracleDeviationTooHigh = 17,
    InsufficientOracleSources = 18,
    MathOverflow = 19,
    NothingToWithdraw = 20,
    MarketNotExpired = 21,
    MarketVoided = 22,
    RefundNotReady = 23,
    TradingHalted = 24,
    OracleTimestampInFuture = 25,
    DuplicateOracleSource = 26,
}
