use soroban_sdk::Vec;

use crate::errors::ApsisError;
use crate::state::OracleReport;

/// Maximum allowed staleness of an oracle report relative to resolution timestamp (5 minutes)
pub const MAX_ORACLE_STALENESS_MS: u64 = 300_000;
/// Maximum allowed relative deviation between min and max oracle reports (3% = 30_000_000 / 1e9)
pub const MAX_DEVIATION_BPS_SCALED: i128 = 30_000_000;
pub const SCALE: i128 = 1_000_000_000;

/// Multi-oracle median & circuit breaker:
/// 1. Requires at least `min_sources` valid, fresh reports (within MAX_ORACLE_STALENESS_MS).
/// 2. Sorts prices and rejects if (max - min) / median > MAX_DEVIATION_BPS_SCALED.
/// 3. Returns the median price.
pub fn validate_and_median_oracle(
    reports: &Vec<OracleReport>,
    now_ms: u64,
    min_sources: u32,
) -> Result<i128, ApsisError> {
    if reports.len() < min_sources || reports.is_empty() {
        return Err(ApsisError::InsufficientOracleSources);
    }

    let mut prices: [i128; 8] = [0; 8];
    let count = reports.len().min(8) as usize;

    for i in 0..count {
        let r = reports.get(i as u32).ok_or(ApsisError::InsufficientOracleSources)?;
        if now_ms > r.timestamp_ms && (now_ms - r.timestamp_ms) > MAX_ORACLE_STALENESS_MS {
            return Err(ApsisError::OracleStale);
        }
        if r.price <= 0 {
            return Err(ApsisError::InvalidParams);
        }
        prices[i] = r.price;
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
