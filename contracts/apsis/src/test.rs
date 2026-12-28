use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String, Vec,
};

use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

use crate::math::{
    compute_payout, decayed_k, fp_exp, fp_ln, fp_sqrt, max_position_payout, quote_max_loss,
    split_normal_pdf, verify_max_loss_certificate, SCALE,
};
use crate::state::{DataKey, OracleReport};
use crate::{ApsisContract, ApsisContractClient, REFUND_GRACE_MS};

#[test]
fn test_fixed_point_math_accuracy() {
    let e1 = fp_exp(SCALE).unwrap();
    // e^1 ≈ 2.718281828
    assert!((e1 - 2_718_281_828).abs() < 10_000);

    let e_neg1 = fp_exp(-SCALE).unwrap();
    // e^-1 ≈ 0.367879441
    assert!((e_neg1 - 367_879_441).abs() < 10_000);

    let ln2 = fp_ln(2 * SCALE).unwrap();
    assert!((ln2 - 693_147_181).abs() < 5_000);

    let s2 = fp_sqrt(2 * SCALE).unwrap();
    // sqrt(2) ≈ 1.414213562
    assert!((s2 - 1_414_213_562).abs() < 10);

    // Split-normal PDF at mode mu with sigma=1.0 should be 1/sqrt(2*pi) ≈ 0.398942280
    let pdf_at_mode = split_normal_pdf(0, 0, SCALE, 250_000_000).unwrap();
    assert!((pdf_at_mode - 398_942_280).abs() < 100);
}

#[test]
fn test_decayed_k_pm_amm() {
    let k0 = 1_000 * SCALE;
    let gamma = 1_250_000_000; // 5/4
    let start = 1_000_000;
    let end = 2_000_000;
    let mid = 1_500_000; // 0.5 remaining -> 0.5^1.25 ≈ 0.420448207
    let k_mid = decayed_k(k0, gamma, start, end, mid).unwrap();
    assert!((k_mid - 420_448_207_000).abs() < 5_000_000);
}

#[test]
fn test_full_market_lifecycle_and_solvency() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let admin = Address::generate(&env);
    let trader1 = Address::generate(&env);
    let trader2 = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    let stellar_asset = StellarAssetClient::new(&env, &token_id);
    let token_client = TokenClient::new(&env, &token_id);

    // Mint 100,000 USDC (1e7 stroops per unit -> 1e12 stroops)
    stellar_asset.mint(&admin, &100_000_000_000);
    stellar_asset.mint(&trader1, &50_000_000_000);
    stellar_asset.mint(&trader2, &50_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(&env, &contract_id);

    let start_ms = 1_700_000_000_000u64;
    let end_ms = start_ms + 3_600_000; // 1 hour
    let anti_snipe_ms = 60_000; // 1 min

    // Market: BTC around 95.0 (scaled 95e9), sigma = 5.0 (5e9), skew = 0
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "BTC-USD"),
        &(95 * SCALE),
        &(5 * SCALE),
        &0,
        &(100 * SCALE),
        &10_000_000_000, // 1,000.0000000 backing
        &1_250_000_000,  // gamma = 1.25
        &3_000_000,      // 0.3% fee
        &start_ms,
        &end_ms,
        &anti_snipe_ms,
    );

    // Advance 10 minutes
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_600;
    });

    // Trader 1 moves belief to mu=98, sigma=4, skew=+0.25 with stake 500_000_000 (50 units)
    let pos1 = client.trade_sized(
        &trader1,
        &market_id,
        &(98 * SCALE),
        &(4 * SCALE),
        &250_000_000,
        &500_000_000,
    );

    // Trader 2 moves belief to mu=92, sigma=6, skew=-0.20 with stake 300_000_000 (30 units)
    let pos2 = client.trade_sized(
        &trader2,
        &market_id,
        &(92 * SCALE),
        &(6 * SCALE),
        &-200_000_000,
        &300_000_000,
    );

    // Admin accrues 50 units of yield from RWA/Blend backing
    client.accrue_yield(&admin, &market_id, &500_000_000);

    // Advance to expiry
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_003_600;
    });

    // Resolve with 3-oracle median (97.5, 98.0, 98.2 -> median 98.0)
    let mut reports = Vec::new(&env);
    let now_ms = 1_700_003_600_000u64;
    reports.push_back(OracleReport {
        source_id: 1,
        price: 97_500_000_000,
        timestamp_ms: now_ms - 5_000,
    });
    reports.push_back(OracleReport {
        source_id: 2,
        price: 98_000_000_000,
        timestamp_ms: now_ms - 2_000,
    });
    reports.push_back(OracleReport {
        source_id: 3,
        price: 98_200_000_000,
        timestamp_ms: now_ms - 1_000,
    });

    let outcome = client.resolve(&admin, &market_id, &reports);
    assert_eq!(outcome, 98_000_000_000);

    // Both traders claim
    let payout1 = client.claim(&trader1, &market_id, &pos1);
    let payout2 = client.claim(&trader2, &market_id, &pos2);
    assert!(payout1 > 500_000_000); // Trader 1 nailed mu=98!
    assert!(payout2 >= 0);

    // LP withdraws remaining residual
    let remaining = token_client.balance(&contract_id);
    if remaining > 0 {
        client.withdraw_released(&admin, &market_id, &remaining);
    }
    assert_eq!(token_client.balance(&contract_id), 0);
}

fn setup_basic_market(env: &Env) -> (ApsisContractClient<'_>, Address, Address, Address, u64, u64) {
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.sequence_number = 1_000;
    });

    let admin = Address::generate(env);
    let token_admin = Address::generate(env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    StellarAssetClient::new(env, &token_id).mint(&admin, &100_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(env, &contract_id);

    let start_ms = 1_700_000_000_000u64;
    let end_ms = start_ms + 600_000;
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(env, "XLM-USD"),
        &SCALE,
        &(SCALE / 2),
        &0,
        &(10 * SCALE),
        &1_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &end_ms,
        &30_000,
    );
    (client, admin, token_id, contract_id, market_id, end_ms)
}

fn fresh_reports(env: &Env, now_ms: u64, p1: i128, p2: i128) -> Vec<OracleReport> {
    let mut reports = Vec::new(env);
    reports.push_back(OracleReport {
        source_id: 1,
        price: p1,
        timestamp_ms: now_ms - 1_000,
    });
    reports.push_back(OracleReport {
        source_id: 2,
        price: p2,
        timestamp_ms: now_ms - 2_000,
    });
    reports
}

#[test]
fn test_oracle_deviation_circuit_breaker() {
    let env = Env::default();
    let (client, admin, _token, _cid, market_id, end_ms) = setup_basic_market(&env);

    env.ledger().with_mut(|li| {
        li.timestamp = end_ms / 1000;
    });
    let reports = fresh_reports(&env, end_ms, 1_000_000_000, 1_200_000_000);
    let err = client.try_resolve(&admin, &market_id, &reports);
    assert!(err.is_err());
}

#[test]
fn test_resolve_rejects_before_expiry() {
    let env = Env::default();
    let (client, admin, _token, _cid, market_id, start_end) = setup_basic_market(&env);
    let now_ms = 1_700_000_000_000u64;
    let reports = fresh_reports(&env, now_ms, 1_000_000_000, 1_001_000_000);
    let err = client.try_resolve(&admin, &market_id, &reports);
    assert!(err.is_err());
    let market = client.get_market(&market_id);
    assert!(!market.resolved);
    let _ = start_end;
}

#[test]
fn test_resolve_rejects_stale_reports() {
    let env = Env::default();
    let (client, admin, _token, _cid, market_id, end_ms) = setup_basic_market(&env);
    env.ledger().with_mut(|li| {
        li.timestamp = end_ms / 1000;
    });
    let mut reports = Vec::new(&env);
    reports.push_back(OracleReport {
        source_id: 1,
        price: 1_000_000_000,
        timestamp_ms: end_ms - 400_000,
    });
    reports.push_back(OracleReport {
        source_id: 2,
        price: 1_001_000_000,
        timestamp_ms: end_ms - 400_000,
    });
    let err = client.try_resolve(&admin, &market_id, &reports);
    assert!(err.is_err());
}

#[test]
fn test_void_and_refund_after_grace() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.sequence_number = 1_000;
    });

    let admin = Address::generate(&env);
    let trader = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    let stellar_asset = StellarAssetClient::new(&env, &token_id);
    let token_client = TokenClient::new(&env, &token_id);
    stellar_asset.mint(&admin, &100_000_000_000);
    stellar_asset.mint(&trader, &50_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(&env, &contract_id);
    let start_ms = 1_700_000_000_000u64;
    let end_ms = start_ms + 600_000;
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "BTC-5M"),
        &(95 * SCALE),
        &(5 * SCALE),
        &0,
        &(100 * SCALE),
        &10_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &end_ms,
        &30_000,
    );

    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_060;
    });
    let before = token_client.balance(&trader);
    let pos = client.trade_sized(
        &trader,
        &market_id,
        &(96 * SCALE),
        &(4 * SCALE),
        &0,
        &500_000_000,
    );
    let after_trade = token_client.balance(&trader);
    assert!(after_trade < before);

    env.ledger().with_mut(|li| {
        li.timestamp = (end_ms / 1000) + 60;
    });
    let early = client.try_void_market(&market_id);
    assert!(early.is_err());

    env.ledger().with_mut(|li| {
        li.timestamp = (end_ms + REFUND_GRACE_MS) / 1000;
    });
    client.void_market(&market_id);
    let refund = client.claim(&trader, &market_id, &pos);
    let position = client.get_position(&market_id, &pos);
    assert_eq!(refund, position.collateral + position.fee_paid);
    assert_eq!(token_client.balance(&trader), before);
}

#[test]
fn test_extend_ttl_bumps_instance_market_and_position() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.sequence_number = 1_000;
    });

    let admin = Address::generate(&env);
    let trader = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    StellarAssetClient::new(&env, &token_id).mint(&admin, &100_000_000_000);
    StellarAssetClient::new(&env, &token_id).mint(&trader, &50_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(&env, &contract_id);
    let start_ms = 1_700_000_000_000u64;
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "ETH-5M"),
        &(95 * SCALE),
        &(5 * SCALE),
        &0,
        &(100 * SCALE),
        &10_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &(start_ms + 600_000),
        &30_000,
    );
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_060;
    });
    let pos_id = client.trade_sized(
        &trader,
        &market_id,
        &(96 * SCALE),
        &(4 * SCALE),
        &0,
        &200_000_000,
    );

    let (instance_before, market_before, position_before, max_ttl) = env.as_contract(&contract_id, || {
        (
            env.storage().instance().get_ttl(),
            env.storage().persistent().get_ttl(&DataKey::Market(market_id)),
            env.storage()
                .persistent()
                .get_ttl(&DataKey::Position(market_id, pos_id)),
            env.storage().max_ttl(),
        )
    });

    env.ledger().with_mut(|li| {
        li.sequence_number = 1_000 + (max_ttl / 2) + 10;
    });

    let (instance_mid, market_mid) = env.as_contract(&contract_id, || {
        (
            env.storage().instance().get_ttl(),
            env.storage().persistent().get_ttl(&DataKey::Market(market_id)),
        )
    });
    assert!(instance_mid < instance_before);
    assert!(market_mid < market_before);

    client.extend_ttl(&market_id);

    let (instance_after, market_after, position_after) = env.as_contract(&contract_id, || {
        (
            env.storage().instance().get_ttl(),
            env.storage().persistent().get_ttl(&DataKey::Market(market_id)),
            env.storage()
                .persistent()
                .get_ttl(&DataKey::Position(market_id, pos_id)),
        )
    });
    assert!(instance_after > instance_mid);
    assert!(market_after > market_mid);
    assert!(position_after > position_before.saturating_sub(max_ttl / 2));
    assert!(instance_after >= max_ttl.saturating_sub(1) || instance_after > instance_mid);
}

#[test]
fn test_withdraw_reserves_trader_payouts() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.sequence_number = 1_000;
    });

    let admin = Address::generate(&env);
    let trader = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    let token_client = TokenClient::new(&env, &token_id);
    StellarAssetClient::new(&env, &token_id).mint(&admin, &100_000_000_000);
    StellarAssetClient::new(&env, &token_id).mint(&trader, &50_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(&env, &contract_id);
    let start_ms = 1_700_000_000_000u64;
    let end_ms = start_ms + 3_600_000;
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "BTC-USD"),
        &(95 * SCALE),
        &(5 * SCALE),
        &0,
        &(100 * SCALE),
        &10_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &end_ms,
        &60_000,
    );

    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_600;
    });
    let pos = client.trade_sized(
        &trader,
        &market_id,
        &(98 * SCALE),
        &(4 * SCALE),
        &250_000_000,
        &500_000_000,
    );
    let position = client.get_position(&market_id, &pos);
    assert!(position.max_payout > position.collateral);

    let vault = token_client.balance(&contract_id);
    let too_much = vault - position.collateral;
    let err = client.try_withdraw_released(&admin, &market_id, &too_much);
    assert!(err.is_err());
    assert_eq!(token_client.balance(&contract_id), vault);

    env.ledger().with_mut(|li| {
        li.timestamp = end_ms / 1000;
    });
    let now_ms = end_ms;
    let reports = fresh_reports(&env, now_ms, 98_000_000_000, 98_100_000_000);
    client.resolve(&admin, &market_id, &reports);
    let payout = client.claim(&trader, &market_id, &pos);
    assert!(payout <= position.max_payout);

    let remaining = token_client.balance(&contract_id);
    if remaining > 0 {
        client.withdraw_released(&admin, &market_id, &remaining);
    }
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_fed_market_starts_halted() {
    let env = Env::default();
    let (client, admin, token_id, _cid, _mid, _end) = setup_basic_market(&env);
    let start_ms = 1_700_000_000_000u64;
    let fed_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "FED-BPS"),
        &(25 * SCALE),
        &(10 * SCALE),
        &0,
        &(10 * SCALE),
        &1_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &(start_ms + 600_000),
        &30_000,
    );
    let market = client.get_market(&fed_id);
    assert!(market.trading_halted);
    let trader = Address::generate(&env);
    StellarAssetClient::new(&env, &token_id).mint(&trader, &50_000_000_000);
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_060;
    });
    let err = client.try_trade_sized(
        &trader,
        &fed_id,
        &(26 * SCALE),
        &(8 * SCALE),
        &0,
        &100_000_000,
    );
    assert!(err.is_err());
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(300))]
    #[test]
    fn fuzz_max_loss_certificate_never_negative(
        from_mu in 50i128..150i128,
        to_mu in 50i128..150i128,
        from_sigma in 2i128..20i128,
        to_sigma in 2i128..20i128,
        from_skew in -400_000_000i128..400_000_000i128,
        to_skew in -400_000_000i128..400_000_000i128,
        outcome_offset in -60i128..60i128,
    ) {
        let f_mu = from_mu * SCALE;
        let t_mu = to_mu * SCALE;
        let f_sig = from_sigma * SCALE;
        let t_sig = to_sigma * SCALE;
        let k_pos = 10 * SCALE;
        let collateral = quote_max_loss(k_pos, f_mu, f_sig, from_skew, t_mu, t_sig, to_skew).unwrap();
        prop_assert!(verify_max_loss_certificate(collateral, k_pos, f_mu, f_sig, from_skew, t_mu, t_sig, to_skew).is_ok());
        let outcome = t_mu + outcome_offset * SCALE;
        let payout = compute_payout(collateral, k_pos, f_mu, f_sig, from_skew, t_mu, t_sig, to_skew, outcome).unwrap();
        prop_assert!(payout >= 0);
        let cap = max_position_payout(collateral, k_pos, t_sig, to_skew).unwrap();
        prop_assert!(payout <= cap);
        prop_assert!(cap >= collateral);
    }
}
