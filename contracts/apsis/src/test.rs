use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String, Vec,
};

use crate::math::{
    compute_payout, decayed_k, fp_exp, fp_ln, fp_sqrt, quote_max_loss, split_normal_pdf,
    verify_max_loss_certificate, SCALE,
};
use crate::state::OracleReport;
use crate::{ApsisContract, ApsisContractClient};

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

#[test]
#[should_panic]
fn test_oracle_deviation_circuit_breaker() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = token_contract.address();
    StellarAssetClient::new(&env, &token_id).mint(&admin, &100_000_000_000);

    let contract_id = env.register(ApsisContract, ());
    let client = ApsisContractClient::new(&env, &contract_id);

    let start_ms = 1_700_000_000_000u64;
    let market_id = client.init_market(
        &admin,
        &token_id,
        &String::from_str(&env, "XLM-USD"),
        &SCALE,
        &(SCALE / 2),
        &0,
        &(10 * SCALE),
        &1_000_000_000,
        &1_250_000_000,
        &3_000_000,
        &start_ms,
        &(start_ms + 600_000),
        &30_000,
    );

    // Manipulated oracle feed (>10% spread) should trigger OracleDeviationTooHigh
    let mut reports = Vec::new(&env);
    reports.push_back(OracleReport {
        source_id: 1,
        price: 1_000_000_000,
        timestamp_ms: start_ms,
    });
    reports.push_back(OracleReport {
        source_id: 2,
        price: 1_200_000_000,
        timestamp_ms: start_ms,
    });
    client.resolve(&admin, &market_id, &reports);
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
    }
}
