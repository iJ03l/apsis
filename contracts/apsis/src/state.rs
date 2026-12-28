use soroban_sdk::{contracttype, Address, String};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub id: u64,
    pub admin: Address,
    pub token: Address,
    pub symbol: String,
    /// Current belief mode (scaled by 1e9)
    pub mu: i128,
    /// Current belief spread (scaled by 1e9)
    pub sigma: i128,
    /// Split-normal skew in [-0.5e9, 0.5e9] (scaled by 1e9)
    pub skew: i128,
    /// Initial liquidity parameter k0 (scaled by 1e9)
    pub k0: i128,
    /// Current time-decayed liquidity parameter k_t (scaled by 1e9)
    pub k: i128,
    /// LP backing / solvency floor b (stroops)
    pub b: i128,
    /// Time-decay exponent gamma (scaled by 1e9, e.g. 1.25e9 for (T-t)/T^(5/4))
    pub gamma: i128,
    /// Fee rate in bps-scaled 1e9 (e.g. 3_000_000 = 30 bps = 0.003)
    pub fee_rate: i128,
    /// Market start timestamp (ms)
    pub start_ts_ms: u64,
    /// Market resolution timestamp (ms)
    pub end_ts_ms: u64,
    /// Anti-snipe lock window before end_ts_ms (ms)
    pub anti_snipe_ms: u64,
    /// Last accrual timestamp (ms)
    pub last_ts_ms: u64,
    /// Total trader collateral locked across open positions (stroops)
    pub total_collateral: i128,
    /// Accrued trading fees (stroops)
    pub accrued_fees: i128,
    /// Time-decayed cash released for LP withdrawal (stroops)
    pub released_cash: i128,
    /// Yield deposited by admin on idle vault backing (stroops)
    pub yield_accrued: i128,
    /// Total number of positions opened
    pub position_count: u64,
    /// Whether market has been resolved
    pub resolved: bool,
    /// Resolved outcome X (scaled by 1e9)
    pub outcome: i128,
    /// Upper bound on unpaid trader payouts or refunds (stroops)
    pub max_liability: i128,
    /// True when the market was cancelled and traders can reclaim stake plus fee
    pub voided: bool,
    /// When true, trade_sized is rejected
    pub trading_halted: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub id: u64,
    pub market_id: u64,
    pub trader: Address,
    pub from_mu: i128,
    pub from_sigma: i128,
    pub from_skew: i128,
    pub to_mu: i128,
    pub to_sigma: i128,
    pub to_skew: i128,
    /// Position liquidity weight k_pos (scaled by 1e9)
    pub k: i128,
    /// Max-loss collateral escrowed by trader (stroops)
    pub collateral: i128,
    /// Fee paid by trader (stroops)
    pub fee_paid: i128,
    /// Timestamp when position was opened (ms)
    pub created_ts_ms: u64,
    pub claimed: bool,
    /// Conservative upper bound on settlement payout (stroops)
    pub max_payout: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketSummary {
    pub id: u64,
    pub symbol: String,
    pub resolved: bool,
    pub voided: bool,
    pub trading_halted: bool,
    pub end_ts_ms: u64,
    pub position_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleReport {
    pub source_id: u32,
    /// Price scaled by 1e9
    pub price: i128,
    /// Timestamp in ms
    pub timestamp_ms: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    MarketCount,
    Market(u64),
    Position(u64, u64),
}
