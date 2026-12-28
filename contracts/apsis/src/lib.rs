#![no_std]

pub mod errors;
pub mod math;
pub mod oracle;
pub mod state;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token, Address, Env, String, Vec};

use crate::errors::ApsisError;
use crate::math::{
    compute_payout, decayed_k, fp_mul, max_position_payout, quote_max_loss,
    verify_max_loss_certificate, MAX_SKEW, MIN_SIGMA,
};
use crate::oracle::validate_and_median_oracle;
use crate::state::{DataKey, Market, MarketSummary, OracleReport, Position};

/// After expiry, wait this long for a real oracle settlement before refunds open.
pub const REFUND_GRACE_MS: u64 = 1_800_000;
/// Bump TTL when remaining lifetime falls below this many ledgers.
pub const TTL_THRESHOLD_DIVISOR: u32 = 2;

#[contract]
pub struct ApsisContract;

fn now_ms(env: &Env) -> u64 {
    env.ledger().timestamp().saturating_mul(1000)
}

fn bump_instance(env: &Env) {
    let max = env.storage().max_ttl();
    let threshold = max / TTL_THRESHOLD_DIVISOR;
    env.storage().instance().extend_ttl(threshold, max);
}

fn bump_market(env: &Env, market_id: u64) {
    let max = env.storage().max_ttl();
    let threshold = max / TTL_THRESHOLD_DIVISOR;
    env.storage()
        .persistent()
        .extend_ttl(&DataKey::Market(market_id), threshold, max);
}

fn bump_position(env: &Env, market_id: u64, position_id: u64) {
    let max = env.storage().max_ttl();
    let threshold = max / TTL_THRESHOLD_DIVISOR;
    env.storage()
        .persistent()
        .extend_ttl(&DataKey::Position(market_id, position_id), threshold, max);
}

fn load_market(env: &Env, market_id: u64) -> Result<Market, ApsisError> {
    env.storage()
        .persistent()
        .get(&DataKey::Market(market_id))
        .ok_or(ApsisError::MarketNotFound)
}

fn save_market(env: &Env, market: &Market) {
    env.storage()
        .persistent()
        .set(&DataKey::Market(market.id), market);
    bump_market(env, market.id);
}

fn reserved_for_traders(env: &Env, market: &Market) -> Result<i128, ApsisError> {
    let mut reserved: i128 = 0;
    for pos_id in 1..=market.position_count {
        let position: Position = env
            .storage()
            .persistent()
            .get(&DataKey::Position(market.id, pos_id))
            .ok_or(ApsisError::PositionNotFound)?;
        if position.claimed {
            continue;
        }
        let due = if market.voided {
            position
                .collateral
                .checked_add(position.fee_paid)
                .ok_or(ApsisError::MathOverflow)?
        } else if market.resolved {
            compute_payout(
                position.collateral,
                position.k,
                position.from_mu,
                position.from_sigma,
                position.from_skew,
                position.to_mu,
                position.to_sigma,
                position.to_skew,
                market.outcome,
            )?
        } else {
            position.max_payout
        };
        reserved = reserved
            .checked_add(due)
            .ok_or(ApsisError::MathOverflow)?;
        bump_position(env, market.id, pos_id);
    }
    Ok(reserved)
}

fn symbol_is_fed(env: &Env, symbol: &String) -> bool {
    *symbol == String::from_str(env, "FED-BPS")
}

#[contractimpl]
impl ApsisContract {
    /// Returns 2 for the expiry, refund, TTL, and solvency revision of this contract.
    pub fn contract_version(_env: Env) -> u32 {
        2
    }

    /// Initializes a new continuous Split-Normal belief market on Soroban (Protocol 30).
    #[allow(clippy::too_many_arguments)]
    pub fn init_market(
        env: Env,
        admin: Address,
        token: Address,
        symbol: String,
        mu0: i128,
        sigma0: i128,
        skew0: i128,
        k0: i128,
        b0: i128,
        gamma: i128,
        fee_rate: i128,
        start_ts_ms: u64,
        end_ts_ms: u64,
        anti_snipe_ms: u64,
    ) -> Result<u64, ApsisError> {
        admin.require_auth();
        bump_instance(&env);

        if sigma0 < MIN_SIGMA {
            return Err(ApsisError::SigmaBelowMin);
        }
        if skew0 < -MAX_SKEW || skew0 > MAX_SKEW {
            return Err(ApsisError::SkewOutOfRange);
        }
        if k0 <= 0 || b0 <= 0 || end_ts_ms <= start_ts_ms {
            return Err(ApsisError::InvalidParams);
        }
        if anti_snipe_ms >= (end_ts_ms - start_ts_ms) {
            return Err(ApsisError::InvalidTimeRange);
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&admin, &env.current_contract_address(), &b0);

        let market_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::MarketCount)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&DataKey::MarketCount, &market_id);

        let halted = symbol_is_fed(&env, &symbol);
        let market = Market {
            id: market_id,
            admin,
            token,
            symbol,
            mu: mu0,
            sigma: sigma0,
            skew: skew0,
            k0,
            k: k0,
            b: b0,
            gamma,
            fee_rate,
            start_ts_ms,
            end_ts_ms,
            anti_snipe_ms,
            last_ts_ms: start_ts_ms,
            total_collateral: 0,
            accrued_fees: 0,
            released_cash: 0,
            yield_accrued: 0,
            position_count: 0,
            resolved: false,
            outcome: 0,
            max_liability: 0,
            voided: false,
            trading_halted: halted,
        };

        save_market(&env, &market);
        Ok(market_id)
    }

    /// Fixed-stake continuous curve trade: trader sets (new_mu, new_sigma, new_skew) and stake
    /// independently. Verifies 64-pt on-chain max-loss certificate and pm-AMM time-decay.
    #[allow(clippy::too_many_arguments)]
    pub fn trade_sized(
        env: Env,
        trader: Address,
        market_id: u64,
        new_mu: i128,
        new_sigma: i128,
        new_skew: i128,
        stake: i128,
    ) -> Result<u64, ApsisError> {
        trader.require_auth();
        bump_instance(&env);

        if stake <= 0 {
            return Err(ApsisError::StakeTooSmall);
        }
        if new_sigma < MIN_SIGMA {
            return Err(ApsisError::SigmaBelowMin);
        }
        if new_skew < -MAX_SKEW || new_skew > MAX_SKEW {
            return Err(ApsisError::SkewOutOfRange);
        }

        let mut market = load_market(&env, market_id)?;

        if market.voided {
            return Err(ApsisError::MarketVoided);
        }
        if market.resolved {
            return Err(ApsisError::MarketAlreadyResolved);
        }
        if market.trading_halted {
            return Err(ApsisError::TradingHalted);
        }

        let now = now_ms(&env);
        if now >= market.end_ts_ms {
            return Err(ApsisError::TradingClosed);
        }
        if now >= market.end_ts_ms.saturating_sub(market.anti_snipe_ms) {
            return Err(ApsisError::AntiSnipeActive);
        }

        let k_t = decayed_k(
            market.k0,
            market.gamma,
            market.start_ts_ms,
            market.end_ts_ms,
            now,
        )?;
        if k_t <= 0 {
            return Err(ApsisError::TradingClosed);
        }

        if k_t < market.k && market.k0 > 0 {
            let decay_delta = ((market.k - k_t) * market.b) / market.k0;
            if decay_delta > 0 {
                market.released_cash += decay_delta;
            }
        }

        let unit_loss = quote_max_loss(
            k_t,
            market.mu,
            market.sigma,
            market.skew,
            new_mu,
            new_sigma,
            new_skew,
        )?;

        let k_pos = if unit_loss <= 0 {
            k_t
        } else {
            let scaled = (stake * k_t) / unit_loss;
            if scaled > k_t {
                k_t
            } else {
                scaled
            }
        };

        if k_pos <= 0 {
            return Err(ApsisError::StakeTooSmall);
        }

        verify_max_loss_certificate(
            stake,
            k_pos,
            market.mu,
            market.sigma,
            market.skew,
            new_mu,
            new_sigma,
            new_skew,
        )?;

        let fee = fp_mul(stake, market.fee_rate)?;
        let total_in = stake + fee;
        let pos_max_payout = max_position_payout(stake, k_pos, new_sigma, new_skew)?;

        let token_client = token::Client::new(&env, &market.token);
        let vault_bal = token_client.balance(&env.current_contract_address());
        let reserved = reserved_for_traders(&env, &market)?;
        if vault_bal + total_in < reserved + pos_max_payout {
            return Err(ApsisError::VaultInsolvent);
        }

        token_client.transfer(&trader, &env.current_contract_address(), &total_in);

        let pos_id = market.position_count + 1;
        let position = Position {
            id: pos_id,
            market_id,
            trader: trader.clone(),
            from_mu: market.mu,
            from_sigma: market.sigma,
            from_skew: market.skew,
            to_mu: new_mu,
            to_sigma: new_sigma,
            to_skew: new_skew,
            k: k_pos,
            collateral: stake,
            fee_paid: fee,
            created_ts_ms: now,
            claimed: false,
            max_payout: pos_max_payout,
        };

        market.mu = new_mu;
        market.sigma = new_sigma;
        market.skew = new_skew;
        market.k = k_t;
        market.last_ts_ms = now;
        market.total_collateral += stake;
        market.accrued_fees += fee;
        market.position_count = pos_id;
        market.max_liability = reserved
            .checked_add(pos_max_payout)
            .ok_or(ApsisError::MathOverflow)?;

        env.storage()
            .persistent()
            .set(&DataKey::Position(market_id, pos_id), &position);
        bump_position(&env, market_id, pos_id);
        save_market(&env, &market);

        Ok(pos_id)
    }

    /// Deposits yield accrued on idle vault backing.
    pub fn accrue_yield(
        env: Env,
        admin: Address,
        market_id: u64,
        yield_amount: i128,
    ) -> Result<(), ApsisError> {
        admin.require_auth();
        bump_instance(&env);
        if yield_amount <= 0 {
            return Err(ApsisError::InvalidParams);
        }

        let mut market = load_market(&env, market_id)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }

        let token_client = token::Client::new(&env, &market.token);
        token_client.transfer(&admin, &env.current_contract_address(), &yield_amount);

        market.yield_accrued += yield_amount;
        save_market(&env, &market);
        Ok(())
    }

    /// Resolves a market after expiry using a multi-oracle median and freshness checks.
    pub fn resolve(
        env: Env,
        admin: Address,
        market_id: u64,
        reports: Vec<OracleReport>,
    ) -> Result<i128, ApsisError> {
        admin.require_auth();
        bump_instance(&env);

        let mut market = load_market(&env, market_id)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }
        if market.voided {
            return Err(ApsisError::MarketVoided);
        }
        if market.resolved {
            return Err(ApsisError::MarketAlreadyResolved);
        }

        let now = now_ms(&env);
        if now < market.end_ts_ms {
            return Err(ApsisError::MarketNotExpired);
        }

        let median_outcome = validate_and_median_oracle(&reports, now, 2)?;

        market.resolved = true;
        market.outcome = median_outcome;
        market.k = 0;
        save_market(&env, &market);

        Ok(median_outcome)
    }

    /// Cancels an unsettled market after the refund grace window so traders can reclaim funds.
    pub fn void_market(env: Env, market_id: u64) -> Result<(), ApsisError> {
        bump_instance(&env);
        let mut market = load_market(&env, market_id)?;
        if market.resolved {
            return Err(ApsisError::MarketAlreadyResolved);
        }
        if market.voided {
            return Err(ApsisError::MarketVoided);
        }
        let now = now_ms(&env);
        if now < market.end_ts_ms.saturating_add(REFUND_GRACE_MS) {
            return Err(ApsisError::RefundNotReady);
        }
        market.voided = true;
        market.trading_halted = true;
        market.k = 0;
        save_market(&env, &market);
        Ok(())
    }

    /// Settles and claims a trader payout, or a refund if the market was voided.
    pub fn claim(
        env: Env,
        trader: Address,
        market_id: u64,
        position_id: u64,
    ) -> Result<i128, ApsisError> {
        trader.require_auth();
        bump_instance(&env);

        let mut market = load_market(&env, market_id)?;

        if !market.resolved && !market.voided {
            return Err(ApsisError::MarketNotResolved);
        }

        let mut position: Position = env
            .storage()
            .persistent()
            .get(&DataKey::Position(market_id, position_id))
            .ok_or(ApsisError::PositionNotFound)?;

        if position.trader != trader {
            return Err(ApsisError::Unauthorized);
        }
        if position.claimed {
            return Err(ApsisError::AlreadyClaimed);
        }

        let payout = if market.voided {
            position
                .collateral
                .checked_add(position.fee_paid)
                .ok_or(ApsisError::MathOverflow)?
        } else {
            compute_payout(
                position.collateral,
                position.k,
                position.from_mu,
                position.from_sigma,
                position.from_skew,
                position.to_mu,
                position.to_sigma,
                position.to_skew,
                market.outcome,
            )?
        };

        position.claimed = true;
        market.total_collateral = (market.total_collateral - position.collateral).max(0);
        market.max_liability = (market.max_liability - position.max_payout).max(0);

        let token_client = token::Client::new(&env, &market.token);
        let vault_bal = token_client.balance(&env.current_contract_address());
        if vault_bal < payout {
            return Err(ApsisError::VaultInsolvent);
        }

        if payout > 0 {
            token_client.transfer(&env.current_contract_address(), &trader, &payout);
        }

        env.storage()
            .persistent()
            .set(&DataKey::Position(market_id, position_id), &position);
        bump_position(&env, market_id, position_id);
        save_market(&env, &market);

        Ok(payout)
    }

    /// Allows LP (admin) to withdraw released cash, fees, and yield while reserving trader payouts.
    pub fn withdraw_released(
        env: Env,
        admin: Address,
        market_id: u64,
        amount: i128,
    ) -> Result<(), ApsisError> {
        admin.require_auth();
        bump_instance(&env);
        if amount <= 0 {
            return Err(ApsisError::NothingToWithdraw);
        }

        let mut market = load_market(&env, market_id)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }

        let token_client = token::Client::new(&env, &market.token);
        let vault_bal = token_client.balance(&env.current_contract_address());
        let reserved = reserved_for_traders(&env, &market)?;

        if vault_bal - amount < reserved {
            return Err(ApsisError::VaultInsolvent);
        }

        let available = if market.resolved || market.voided {
            vault_bal - reserved
        } else {
            let pool = market.released_cash + market.accrued_fees + market.yield_accrued;
            let max_withdrawable = (vault_bal - reserved).max(0);
            if pool < max_withdrawable {
                pool
            } else {
                max_withdrawable
            }
        };

        if amount > available {
            return Err(ApsisError::NothingToWithdraw);
        }

        if !market.resolved && !market.voided {
            let mut rem = amount;
            let from_fees = rem.min(market.accrued_fees);
            market.accrued_fees -= from_fees;
            rem -= from_fees;

            let from_yield = rem.min(market.yield_accrued);
            market.yield_accrued -= from_yield;
            rem -= from_yield;

            market.released_cash = (market.released_cash - rem).max(0);
        }

        token_client.transfer(&env.current_contract_address(), &admin, &amount);
        save_market(&env, &market);

        Ok(())
    }

    /// Halt or resume trading. Admin only. FED-BPS starts halted.
    pub fn set_trading_halted(
        env: Env,
        admin: Address,
        market_id: u64,
        halted: bool,
    ) -> Result<(), ApsisError> {
        admin.require_auth();
        bump_instance(&env);
        let mut market = load_market(&env, market_id)?;
        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }
        if market.resolved || market.voided {
            return Err(ApsisError::MarketAlreadyResolved);
        }
        market.trading_halted = halted;
        save_market(&env, &market);
        Ok(())
    }

    /// Extends TTL for the contract instance, code, one market, and its positions.
    pub fn extend_ttl(env: Env, market_id: u64) -> Result<(), ApsisError> {
        bump_instance(&env);
        let market = load_market(&env, market_id)?;
        bump_market(&env, market_id);
        for pos_id in 1..=market.position_count {
            if env
                .storage()
                .persistent()
                .has(&DataKey::Position(market_id, pos_id))
            {
                bump_position(&env, market_id, pos_id);
            }
        }
        Ok(())
    }

    /// Extends TTL for the contract instance and code even when no market id is known.
    pub fn extend_instance_ttl(env: Env) {
        bump_instance(&env);
    }

    pub fn get_market(env: Env, market_id: u64) -> Result<Market, ApsisError> {
        load_market(&env, market_id)
    }

    pub fn get_position(
        env: Env,
        market_id: u64,
        position_id: u64,
    ) -> Result<Position, ApsisError> {
        env.storage()
            .persistent()
            .get(&DataKey::Position(market_id, position_id))
            .ok_or(ApsisError::PositionNotFound)
    }

    pub fn get_market_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::MarketCount)
            .unwrap_or(0)
    }

    /// Compact market list for the keeper. `limit` is capped at 20.
    pub fn list_markets(env: Env, start_id: u64, limit: u32) -> Vec<MarketSummary> {
        let count = Self::get_market_count(env.clone());
        let cap = if limit == 0 || limit > 20 { 20 } else { limit };
        let mut out = Vec::new(&env);
        if start_id == 0 || start_id > count {
            return out;
        }
        let end = core::cmp::min(count, start_id + cap as u64 - 1);
        for id in start_id..=end {
            if let Some(market) = env
                .storage()
                .persistent()
                .get::<DataKey, Market>(&DataKey::Market(id))
            {
                out.push_back(MarketSummary {
                    id: market.id,
                    symbol: market.symbol,
                    resolved: market.resolved,
                    voided: market.voided,
                    trading_halted: market.trading_halted,
                    end_ts_ms: market.end_ts_ms,
                    position_count: market.position_count,
                });
            }
        }
        out
    }
}
