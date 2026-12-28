use crate::errors::ApsisError;

pub const SCALE: i128 = 1_000_000_000; // 1e9 fixed-point scale
pub const LN_2: i128 = 693_147_181; // ln(2) * 1e9
pub const INV_SQRT_2PI: i128 = 398_942_280; // 1 / sqrt(2*pi) * 1e9
pub const MIN_SIGMA: i128 = 10_000_000; // 0.01 * 1e9
pub const MAX_SKEW: i128 = 500_000_000; // 0.50 * 1e9
pub const CERT_POINTS: i128 = 64;

#[inline]
pub fn fp_mul(a: i128, b: i128) -> Result<i128, ApsisError> {
    a.checked_mul(b)
        .map(|v| v / SCALE)
        .ok_or(ApsisError::MathOverflow)
}

#[inline]
pub fn fp_div(a: i128, b: i128) -> Result<i128, ApsisError> {
    if b == 0 {
        return Err(ApsisError::MathOverflow);
    }
    a.checked_mul(SCALE)
        .map(|v| v / b)
        .ok_or(ApsisError::MathOverflow)
}

/// Integer square root for fixed-point value (returns sqrt(x) * SCALE^(1/2) -> scaled by SCALE)
pub fn fp_sqrt(x: i128) -> Result<i128, ApsisError> {
    if x < 0 {
        return Err(ApsisError::MathOverflow);
    }
    if x == 0 {
        return Ok(0);
    }
    // We want floor(sqrt(x * SCALE))
    let target = (x as u128)
        .checked_mul(SCALE as u128)
        .ok_or(ApsisError::MathOverflow)?;
    let mut z = target;
    let mut y = (z + 1) / 2;
    while y < z {
        z = y;
        y = (z + target / z) / 2;
    }
    Ok(z as i128)
}

/// Fixed-point exp(x) where x is scaled by SCALE.
/// Handles x in [-40 * SCALE, 20 * SCALE].
pub fn fp_exp(x: i128) -> Result<i128, ApsisError> {
    if x <= -30 * SCALE {
        return Ok(0);
    }
    if x == 0 {
        return Ok(SCALE);
    }
    if x > 20 * SCALE {
        return Err(ApsisError::MathOverflow);
    }

    // Range reduction: x = k * ln(2) + r, with |r| <= ln(2)/2
    let mut k = x / LN_2;
    let mut r = x - k * LN_2;
    if r > LN_2 / 2 {
        k += 1;
        r -= LN_2;
    } else if r < -LN_2 / 2 {
        k -= 1;
        r += LN_2;
    }

    // Taylor series for exp(r): 1 + r + r^2/2! + ... + r^8/8!
    let mut sum = SCALE;
    let mut term = SCALE;
    for i in 1..=9 {
        term = (term * r) / (SCALE * i);
        sum += term;
    }

    if k >= 0 {
        if k > 60 {
            return Err(ApsisError::MathOverflow);
        }
        sum.checked_shl(k as u32).ok_or(ApsisError::MathOverflow)
    } else {
        let shift = (-k) as u32;
        if shift >= 127 {
            Ok(0)
        } else {
            Ok(sum >> shift)
        }
    }
}

/// Fixed-point natural log ln(x) for x > 0 (scaled by SCALE).
pub fn fp_ln(x: i128) -> Result<i128, ApsisError> {
    if x <= 0 {
        return Err(ApsisError::MathOverflow);
    }
    if x == SCALE {
        return Ok(0);
    }

    // Normalize x into [SCALE, 2*SCALE)
    let mut k: i128 = 0;
    let mut m = x;
    while m >= 2 * SCALE {
        m >>= 1;
        k += 1;
    }
    while m < SCALE {
        m <<= 1;
        k -= 1;
    }

    // ln(m) = 2 * (y + y^3/3 + y^5/5 + ...), y = (m - 1) / (m + 1)
    let y = fp_div(m - SCALE, m + SCALE)?;
    let y2 = fp_mul(y, y)?;
    let mut term = y;
    let mut sum = y;
    for n in (3..=17).step_by(2) {
        term = fp_mul(term, y2)?;
        sum += term / n;
    }
    Ok(k * LN_2 + 2 * sum)
}

/// Computes base^exponent for 0 <= base <= SCALE and exponent >= 0 (both scaled by SCALE).
pub fn fp_pow_unit(base: i128, exponent: i128) -> Result<i128, ApsisError> {
    if base <= 0 {
        return Ok(0);
    }
    if base >= SCALE || exponent == 0 {
        return Ok(SCALE);
    }
    let ln_b = fp_ln(base)?;
    let prod = fp_mul(exponent, ln_b)?;
    fp_exp(prod)
}

/// Split-normal PDF:
/// f(x) = (1 / (sqrt(2*pi) * sigma)) * exp(- (x - mu)^2 / (2 * sigma_side^2))
/// where sigma_side = sigma * (1 - skew) if x < mu, else sigma * (1 + skew).
/// Normalizes to 1 over (-inf, +inf) for any skew in [-0.5, 0.5].
pub fn split_normal_pdf(x: i128, mu: i128, sigma: i128, skew: i128) -> Result<i128, ApsisError> {
    if sigma < MIN_SIGMA {
        return Err(ApsisError::SigmaBelowMin);
    }
    if skew < -MAX_SKEW || skew > MAX_SKEW {
        return Err(ApsisError::SkewOutOfRange);
    }

    let diff = x - mu;
    let side_factor = if diff < 0 { SCALE - skew } else { SCALE + skew };
    let sigma_side = fp_mul(sigma, side_factor)?;
    if sigma_side <= 0 {
        return Err(ApsisError::SigmaBelowMin);
    }

    let z = fp_div(diff, sigma_side)?;
    let z2 = fp_mul(z, z)?;
    let exponent = -(z2 / 2);
    let e = fp_exp(exponent)?;
    let norm = fp_div(INV_SQRT_2PI, sigma)?;
    fp_mul(norm, e)
}

/// Computes pm-AMM time-decayed liquidity k_t = k0 * ((end - now) / (end - start))^gamma
pub fn decayed_k(
    k0: i128,
    gamma: i128,
    start_ts_ms: u64,
    end_ts_ms: u64,
    now_ts_ms: u64,
) -> Result<i128, ApsisError> {
    if now_ts_ms >= end_ts_ms {
        return Ok(0);
    }
    if now_ts_ms <= start_ts_ms || end_ts_ms <= start_ts_ms {
        return Ok(k0);
    }
    let total = (end_ts_ms - start_ts_ms) as i128;
    let rem = (end_ts_ms - now_ts_ms) as i128;
    let frac = (rem * SCALE) / total;
    let decay = fp_pow_unit(frac, gamma)?;
    fp_mul(k0, decay)
}

/// Computes trader payout at settlement: floor(max(0, collateral + k_pos * (g(X) - f(X))))
/// Note: `k_pos` is scaled by 1e9, `g(X) - f(X)` is scaled by 1e9.
/// Here `collateral` is in stroops (or token base units), and `k_pos` is already in token-unit * SCALE.
#[allow(clippy::too_many_arguments)]
pub fn compute_payout(
    collateral: i128,
    k_pos: i128,
    from_mu: i128,
    from_sigma: i128,
    from_skew: i128,
    to_mu: i128,
    to_sigma: i128,
    to_skew: i128,
    outcome: i128,
) -> Result<i128, ApsisError> {
    let f_x = split_normal_pdf(outcome, from_mu, from_sigma, from_skew)?;
    let g_x = split_normal_pdf(outcome, to_mu, to_sigma, to_skew)?;
    let delta_pdf = g_x - f_x;
    let pnl = fp_mul(k_pos, delta_pdf)?;
    let total = collateral + pnl;
    Ok(if total > 0 { total } else { 0 })
}

/// Verifies on-chain 64-point max-loss certificate with M*h^2/8 curvature slack.
/// Ensures `collateral + k_pos * (g(x) - f(x)) >= 0` for all x in R.
#[allow(clippy::too_many_arguments)]
pub fn verify_max_loss_certificate(
    collateral: i128,
    k_pos: i128,
    from_mu: i128,
    from_sigma: i128,
    from_skew: i128,
    to_mu: i128,
    to_sigma: i128,
    to_skew: i128,
) -> Result<(), ApsisError> {
    if collateral <= 0 || k_pos <= 0 {
        return Err(ApsisError::StakeTooSmall);
    }

    let min_mu = if from_mu < to_mu { from_mu } else { to_mu };
    let max_mu = if from_mu > to_mu { from_mu } else { to_mu };
    let max_sigma = if from_sigma > to_sigma {
        from_sigma
    } else {
        to_sigma
    };
    let min_sigma = if from_sigma < to_sigma {
        from_sigma
    } else {
        to_sigma
    };

    // Grid covers [min_mu - 5*max_sigma, max_mu + 5*max_sigma]
    let pad = 5 * max_sigma;
    let lo = min_mu - pad;
    let hi = max_mu + pad;
    let span = hi - lo;
    let h = span / CERT_POINTS;

    // Upper bound on |g''(x) - f''(x)| <= 2 * (1 / (sqrt(2*pi) * sigma_min_side^3))
    let min_side = fp_mul(min_sigma, SCALE - MAX_SKEW)?;
    let s2 = fp_mul(min_side, min_side)?;
    let s3 = fp_mul(s2, min_side)?;
    let m_bound = fp_div(2 * INV_SQRT_2PI, s3)?;
    let h2 = fp_mul(h, h)?;
    let slack_per_unit = fp_mul(m_bound, h2)? / 8;
    let slack = fp_mul(k_pos, slack_per_unit)?;

    for i in 0..=CERT_POINTS {
        let x = lo + i * h;
        let f_x = split_normal_pdf(x, from_mu, from_sigma, from_skew)?;
        let g_x = split_normal_pdf(x, to_mu, to_sigma, to_skew)?;
        let pnl = fp_mul(k_pos, g_x - f_x)?;
        if collateral + pnl < slack {
            return Err(ApsisError::CertificateFailed);
        }
    }

    Ok(())
}

/// Conservative upper bound on settlement payout: collateral + k_pos * max(g(x)).
/// Uses g(x) - f(x) <= g(x) and the split-normal peak 1 / (sqrt(2 pi) * sigma_min_side).
pub fn max_position_payout(
    collateral: i128,
    k_pos: i128,
    to_sigma: i128,
    to_skew: i128,
) -> Result<i128, ApsisError> {
    if collateral < 0 || k_pos <= 0 {
        return Err(ApsisError::InvalidParams);
    }
    if to_sigma < MIN_SIGMA {
        return Err(ApsisError::SigmaBelowMin);
    }
    if to_skew < -MAX_SKEW || to_skew > MAX_SKEW {
        return Err(ApsisError::SkewOutOfRange);
    }
    let abs_skew = if to_skew < 0 { -to_skew } else { to_skew };
    let min_side = fp_mul(to_sigma, SCALE - abs_skew)?;
    if min_side <= 0 {
        return Err(ApsisError::SigmaBelowMin);
    }
    let max_g = fp_div(INV_SQRT_2PI, min_side)?;
    let max_pnl = fp_mul(k_pos, max_g)?;
    collateral
        .checked_add(if max_pnl > 0 { max_pnl } else { 0 })
        .ok_or(ApsisError::MathOverflow)
}

/// Estimates required collateral (max loss) over a 64-point grid + curvature slack.
#[allow(clippy::too_many_arguments)]
pub fn quote_max_loss(
    k_pos: i128,
    from_mu: i128,
    from_sigma: i128,
    from_skew: i128,
    to_mu: i128,
    to_sigma: i128,
    to_skew: i128,
) -> Result<i128, ApsisError> {
    let min_mu = if from_mu < to_mu { from_mu } else { to_mu };
    let max_mu = if from_mu > to_mu { from_mu } else { to_mu };
    let max_sigma = if from_sigma > to_sigma {
        from_sigma
    } else {
        to_sigma
    };
    let min_sigma = if from_sigma < to_sigma {
        from_sigma
    } else {
        to_sigma
    };

    let pad = 5 * max_sigma;
    let lo = min_mu - pad;
    let hi = max_mu + pad;
    let span = hi - lo;
    let h = span / CERT_POINTS;

    let min_side = fp_mul(min_sigma, SCALE - MAX_SKEW)?;
    let s2 = fp_mul(min_side, min_side)?;
    let s3 = fp_mul(s2, min_side)?;
    let m_bound = fp_div(2 * INV_SQRT_2PI, s3)?;
    let h2 = fp_mul(h, h)?;
    let slack_per_unit = fp_mul(m_bound, h2)? / 8;
    let slack = fp_mul(k_pos, slack_per_unit)?;

    let mut min_pnl: i128 = 0;
    for i in 0..=CERT_POINTS {
        let x = lo + i * h;
        let f_x = split_normal_pdf(x, from_mu, from_sigma, from_skew)?;
        let g_x = split_normal_pdf(x, to_mu, to_sigma, to_skew)?;
        let pnl = fp_mul(k_pos, g_x - f_x)?;
        if pnl < min_pnl {
            min_pnl = pnl;
        }
    }

    // Required collateral C = -min_pnl + slack + 1 stroop safety margin
    Ok((-min_pnl) + slack + 1)
}
