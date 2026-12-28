use soroban_sdk::Vec;

use crate::errors::ApsisError;
use crate::state::OracleReport;

/// Maximum allowed staleness of an oracle report relative to resolution timestamp (5 minutes)
pub const MAX_ORACLE_STALENESS_MS: u64 = 300_000;
/// Allowed clock skew for reports timestamped slightly ahead of the ledger.
pub const MAX_ORACLE_FUTURE_SKEW_MS: u64 = 60_000;
/// Maximum allowed relative deviation between min and max oracle reports (3% = 30_000_000 / 1e9)
pub const MAX_DEVIATION_BPS_SCALED: i128 = 30_000_000;
pub const SCALE: i128 = 1_000_000_000;
pub const MAX_ORACLE_REPORTS: u32 = 8;

/// Multi-oracle median and circuit breaker:
/// 1. Requires at least `min_sources` valid, fresh reports.
/// 2. Rejects stale reports, future timestamps, non-positive prices, and duplicate sources.
/// 3. Sorts prices and rejects if (max - min) / median > MAX_DEVIATION_BPS_SCALED.
/// 4. Returns the median price.
pub fn validate_and_median_oracle(
    reports: &Vec<OracleReport>,
    now_ms: u64,
    min_sources: u32,
) -> Result<i128, ApsisError> {
    if reports.len() < min_sources || reports.is_empty() {
        return Err(ApsisError::InsufficientOracleSources);
    }
    if reports.len() > MAX_ORACLE_REPORTS {
        return Err(ApsisError::InvalidParams);
    }

    let mut prices: [i128; 8] = [0; 8];
    let mut source_ids: [u32; 8] = [0; 8];
    let count = reports.len() as usize;

    for i in 0..count {
        let r = reports.get(i as u32).ok_or(ApsisError::InsufficientOracleSources)?;
        if r.timestamp_ms > now_ms.saturating_add(MAX_ORACLE_FUTURE_SKEW_MS) {
            return Err(ApsisError::OracleTimestampInFuture);
        }
        if now_ms > r.timestamp_ms && (now_ms - r.timestamp_ms) > MAX_ORACLE_STALENESS_MS {
            return Err(ApsisError::OracleStale);
        }
        if r.price <= 0 {
            return Err(ApsisError::InvalidParams);
        }
        for j in 0..i {
            if source_ids[j] == r.source_id {
                return Err(ApsisError::DuplicateOracleSource);
            }
        }
        prices[i] = r.price;
        source_ids[i] = r.source_id;
    }

    // Insertion sort on small fixed array
    for i in 1..count {
        let key = prices[i];
        let mut j = i;
        while j > 0 && prices[j - 1] > key {
            prices[j] = prices[j - 1];
            j -= 1;
        }
        prices[j] = key;
    }

    let min_p = prices[0];
    let max_p = prices[count - 1];
    let median = if count % 2 == 1 {
        prices[count / 2]
    } else {
        (prices[count / 2 - 1] + prices[count / 2]) / 2
    };

    if median <= 0 {
        return Err(ApsisError::InvalidParams);
    }

    let spread = ((max_p - min_p) * SCALE) / median;
    if spread > MAX_DEVIATION_BPS_SCALED {
        return Err(ApsisError::OracleDeviationTooHigh);
    }

    Ok(median)
}
