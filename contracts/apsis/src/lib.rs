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
    compute_payout, decayed_k, fp_mul, quote_max_loss, verify_max_loss_certificate, MAX_SKEW,
    MIN_SIGMA,
};
use crate::oracle::validate_and_median_oracle;
use crate::state::{DataKey, Market, OracleReport, Position};

#[contract]
pub struct ApsisContract;

#[contractimpl]
impl ApsisContract {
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

        // Escrow LP backing b0 into contract vault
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
        };

        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);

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

        if stake <= 0 {
            return Err(ApsisError::StakeTooSmall);
        }
        if new_sigma < MIN_SIGMA {
            return Err(ApsisError::SigmaBelowMin);
        }
        if new_skew < -MAX_SKEW || new_skew > MAX_SKEW {
            return Err(ApsisError::SkewOutOfRange);
        }

        let mut market: Market = env
            .storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)?;

        if market.resolved {
            return Err(ApsisError::MarketAlreadyResolved);
        }

        let now_ms = env.ledger().timestamp().saturating_mul(1000);
        if now_ms >= market.end_ts_ms {
            return Err(ApsisError::TradingClosed);
        }
        if now_ms >= market.end_ts_ms.saturating_sub(market.anti_snipe_ms) {
            return Err(ApsisError::AntiSnipeActive);
        }

        // Lazy pm-AMM time-decay accrual
        let k_t = decayed_k(
            market.k0,
            market.gamma,
            market.start_ts_ms,
            market.end_ts_ms,
            now_ms,
        )?;
        if k_t <= 0 {
            return Err(ApsisError::TradingClosed);
        }

        // Release proportional LP backing as k decays
        if k_t < market.k && market.k0 > 0 {
            let decay_delta = ((market.k - k_t) * market.b) / market.k0;
            if decay_delta > 0 {
                market.released_cash += decay_delta;
            }
        }

        // Quote unit max loss at full k_t, then scale position k_pos proportionally to stake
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

        // On-chain 64-point max-loss certificate verification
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

        let token_client = token::Client::new(&env, &market.token);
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
            created_ts_ms: now_ms,
            claimed: false,
        };

        market.mu = new_mu;
        market.sigma = new_sigma;
        market.skew = new_skew;
        market.k = k_t;
        market.last_ts_ms = now_ms;
        market.total_collateral += stake;
        market.accrued_fees += fee;
        market.position_count = pos_id;

        env.storage()
            .persistent()
            .set(&DataKey::Position(market_id, pos_id), &position);
        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);

        Ok(pos_id)
    }

    /// Deposits yield accrued on idle vault backing (e.g. Blend/DeFindex/RWA T-bill yield).
    pub fn accrue_yield(
        env: Env,
        admin: Address,
        market_id: u64,
        yield_amount: i128,
    ) -> Result<(), ApsisError> {
        admin.require_auth();
        if yield_amount <= 0 {
            return Err(ApsisError::InvalidParams);
        }

        let mut market: Market = env
            .storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }

        let token_client = token::Client::new(&env, &market.token);
        token_client.transfer(&admin, &env.current_contract_address(), &yield_amount);

        market.yield_accrued += yield_amount;
        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);
        Ok(())
    }

    /// Resolves a market using a multi-oracle median + staleness/deviation circuit breaker.
    pub fn resolve(
        env: Env,
        admin: Address,
        market_id: u64,
        reports: Vec<OracleReport>,
    ) -> Result<i128, ApsisError> {
        admin.require_auth();

        let mut market: Market = env
            .storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }
        if market.resolved {
            return Err(ApsisError::MarketAlreadyResolved);
        }

        let now_ms = env.ledger().timestamp().saturating_mul(1000);
        let median_outcome = validate_and_median_oracle(&reports, now_ms, 2)?;

        market.resolved = true;
        market.outcome = median_outcome;
        market.k = 0;
        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);

        Ok(median_outcome)
    }

    /// Settles and claims a trader's payout after market resolution.
    pub fn claim(
        env: Env,
        trader: Address,
        market_id: u64,
        position_id: u64,
    ) -> Result<i128, ApsisError> {
        trader.require_auth();

        let mut market: Market = env
            .storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)?;

        if !market.resolved {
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

        let payout = compute_payout(
            position.collateral,
            position.k,
            position.from_mu,
            position.from_sigma,
            position.from_skew,
            position.to_mu,
            position.to_sigma,
            position.to_skew,
            market.outcome,
        )?;

        position.claimed = true;
        market.total_collateral = (market.total_collateral - position.collateral).max(0);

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
        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);

        Ok(payout)
    }

    /// Allows LP (admin) to withdraw released cash, fees, and yield while enforcing vault solvency.
    pub fn withdraw_released(
        env: Env,
        admin: Address,
        market_id: u64,
        amount: i128,
    ) -> Result<(), ApsisError> {
        admin.require_auth();
        if amount <= 0 {
            return Err(ApsisError::NothingToWithdraw);
        }

        let mut market: Market = env
            .storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)?;

        if market.admin != admin {
            return Err(ApsisError::Unauthorized);
        }

        let token_client = token::Client::new(&env, &market.token);
        let vault_bal = token_client.balance(&env.current_contract_address());

        // Strict solvency invariant: remaining vault must cover all open trader collateral
        if vault_bal - amount < market.total_collateral {
            return Err(ApsisError::VaultInsolvent);
        }

        let available = if market.resolved {
            vault_bal - market.total_collateral
        } else {
            market.released_cash + market.accrued_fees + market.yield_accrued
        };

        if amount > available {
            return Err(ApsisError::NothingToWithdraw);
        }

        if !market.resolved {
            // Deduct from released_cash/fees/yield pool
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
        env.storage()
            .persistent()
            .set(&DataKey::Market(market_id), &market);

        Ok(())
    }

    pub fn get_market(env: Env, market_id: u64) -> Result<Market, ApsisError> {
        env.storage()
            .persistent()
            .get(&DataKey::Market(market_id))
            .ok_or(ApsisError::MarketNotFound)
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
}
