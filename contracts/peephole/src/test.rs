extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, IntoVal,
};

const USD: i128 = 10_000_000;

struct World {
    env: Env,
    c: PeepholeClient<'static>,
    usd: TokenClient<'static>,
    renter: Address,
    seller: Address,
    helper: Address,
    fee_to: Address,
    terms: Terms,
}

fn world() -> World {
    world_in(Env::default())
}

fn world_in(env: Env) -> World {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let c = PeepholeClient::new(&env, &env.register(Peephole, ()));
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let [renter, agent, seller, helper, fee_to] =
        core::array::from_fn(|_| Address::generate(&env));
    StellarAssetClient::new(&env, &token).mint(&renter, &(100 * USD));
    let terms = Terms {
        agent,
        token: token.clone(),
        fee_to: fee_to.clone(),
        sellers: vec![&env, seller.clone()],
        helpers: vec![&env, helper.clone()],
        budget: 30 * USD,
        fact_cap: USD / 10,
        checks: 3,
        pay_per_check: 7 * USD,
        desk_fee: 2 * USD,
        visit_fee: 5 * USD,
        deadline: 1_000_000 + 86_400,
    };
    let usd = TokenClient::new(&env, &token);
    World { env, c, usd, renter, seller, helper, fee_to, terms }
}

fn h(w: &World, n: u8) -> BytesN<32> {
    BytesN::from_array(&w.env, &[n; 32])
}

macro_rules! fails {
    ($call:expr, $err:expr) => {
        assert_eq!($call.err().unwrap().unwrap(), $err.into())
    };
}

#[test]
fn full_visit_adds_up_to_the_cent() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    assert_eq!(w.usd.balance(&w.c.address), 30 * USD);
    w.c.buy_fact(&id, &w.seller, &(USD / 50), &h(&w, 99));
    let code = w.c.hire(&id, &w.helper);
    assert!((1000..=9999).contains(&code));
    for i in 0..3u32 {
        w.c.send_photo(&id, &i, &h(&w, i as u8));
        w.c.accept(&id, &i, &h(&w, i as u8));
        assert_eq!(w.usd.balance(&w.helper), 7 * USD * (i as i128 + 1));
    }
    let change = w.c.finish(&id, &h(&w, 50));
    assert_eq!(change, 4 * USD - USD / 50);
    assert_eq!(w.usd.balance(&w.fee_to), 5 * USD);
    assert_eq!(w.usd.balance(&w.seller), USD / 50);
    assert_eq!(w.usd.balance(&w.renter), 70 * USD + change);
    assert_eq!(w.usd.balance(&w.c.address), 0);
}

#[test]
fn no_visit_means_small_fee_and_big_change() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.buy_fact(&id, &w.seller, &(USD / 50), &h(&w, 99));
    assert_eq!(w.c.finish(&id, &h(&w, 50)), 28 * USD - USD / 50);
    assert_eq!(w.usd.balance(&w.fee_to), 2 * USD);
}

#[test]
fn unfinished_visit_only_earns_the_small_fee() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.c.accept(&id, &0, &h(&w, 1));
    assert_eq!(w.c.finish(&id, &h(&w, 50)), 21 * USD);
    assert_eq!(w.usd.balance(&w.fee_to), 2 * USD);
}

#[test]
fn agent_cannot_pay_a_stranger() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    let stranger = Address::generate(&w.env);
    fails!(w.c.try_buy_fact(&id, &stranger, &1, &h(&w, 1)), Error::PayeeNotAllowed);
    fails!(w.c.try_hire(&id, &stranger), Error::PayeeNotAllowed);
}

#[test]
fn agent_cannot_list_itself() {
    let mut w = world();
    w.terms.helpers = vec![&w.env, w.terms.agent.clone()];
    fails!(w.c.try_open(&w.renter, &w.terms), Error::BadTerms);
}

#[test]
fn facts_respect_the_cap_and_the_budget() {
    let mut w = world();
    let id = w.c.open(&w.renter, &w.terms);
    fails!(w.c.try_buy_fact(&id, &w.seller, &USD, &h(&w, 1)), Error::OverFactCap);
    fails!(w.c.try_buy_fact(&id, &w.seller, &0, &h(&w, 1)), Error::BadTerms);
    fails!(w.c.try_buy_fact(&id, &w.seller, &-5, &h(&w, 1)), Error::BadTerms);
    w.terms.fact_cap = 30 * USD;
    let id = w.c.open(&w.renter, &w.terms);
    fails!(w.c.try_buy_fact(&id, &w.seller, &(26 * USD), &h(&w, 1)), Error::OverBudget);
    // Once a helper is hired, their pay cannot be spent on facts.
    w.c.hire(&id, &w.helper);
    fails!(w.c.try_buy_fact(&id, &w.seller, &(5 * USD), &h(&w, 1)), Error::OverBudget);
    w.c.buy_fact(&id, &w.seller, &(4 * USD), &h(&w, 1));
}

#[test]
fn a_visit_that_does_not_fit_cannot_be_booked() {
    let mut w = world();
    w.terms.budget = 25 * USD;
    let id = w.c.open(&w.renter, &w.terms);
    fails!(w.c.try_hire(&id, &w.helper), Error::OverBudget);
}

#[test]
fn no_photo_no_pay_and_never_twice() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    fails!(w.c.try_send_photo(&id, &0, &h(&w, 1)), Error::NotHired);
    w.c.hire(&id, &w.helper);
    fails!(w.c.try_hire(&id, &w.helper), Error::AlreadyHired);
    fails!(w.c.try_accept(&id, &0, &h(&w, 1)), Error::NoPhoto);
    fails!(w.c.try_send_photo(&id, &3, &h(&w, 1)), Error::NoSuchCheck);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.c.accept(&id, &0, &h(&w, 1));
    fails!(w.c.try_accept(&id, &0, &h(&w, 1)), Error::NoPhoto);
    fails!(w.c.try_send_photo(&id, &0, &h(&w, 2)), Error::CheckAlreadyPaid);
}

#[test]
fn a_photo_works_once_across_all_jobs() {
    let w = world();
    let a = w.c.open(&w.renter, &w.terms);
    w.c.hire(&a, &w.helper);
    w.c.send_photo(&a, &0, &h(&w, 1));
    fails!(w.c.try_send_photo(&a, &1, &h(&w, 1)), Error::PhotoReused);
    w.c.accept(&a, &0, &h(&w, 1));
    fails!(w.c.try_send_photo(&a, &1, &h(&w, 1)), Error::PhotoReused);
    let b = w.c.open(&w.renter, &w.terms);
    w.c.hire(&b, &w.helper);
    fails!(w.c.try_send_photo(&b, &0, &h(&w, 1)), Error::PhotoReused);
}

#[test]
fn a_photo_swapped_after_review_is_not_paid() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.c.send_photo(&id, &0, &h(&w, 2));
    fails!(w.c.try_accept(&id, &0, &h(&w, 1)), Error::PhotoChanged);
    assert_eq!(w.usd.balance(&w.helper), 0);
}

#[test]
fn a_rejected_photo_can_be_replaced() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    fails!(w.c.try_finish(&id, &h(&w, 50)), Error::NoPhoto);
    w.c.reject(&id, &0, &h(&w, 1));
    assert_eq!(w.usd.balance(&w.helper), 0);
    w.c.send_photo(&id, &0, &h(&w, 2));
    w.c.accept(&id, &0, &h(&w, 2));
    assert_eq!(w.usd.balance(&w.helper), 7 * USD);
}

#[test]
fn renter_can_leave_until_someone_is_on_the_way() {
    let w = world();
    let a = w.c.open(&w.renter, &w.terms);
    assert_eq!(w.c.take_back(&a), 30 * USD);
    fails!(w.c.try_take_back(&a), Error::JobClosed);
    let b = w.c.open(&w.renter, &w.terms);
    w.c.hire(&b, &w.helper);
    fails!(w.c.try_take_back(&b), Error::TooEarly);
}

#[test]
fn a_silent_agent_costs_the_helper_nothing() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.env.ledger().set_timestamp(w.terms.deadline);
    fails!(w.c.try_accept(&id, &0, &h(&w, 1)), Error::TooLate);
    fails!(w.c.try_finish(&id, &h(&w, 50)), Error::TooLate);
    assert_eq!(w.c.take_back(&id), 23 * USD);
    assert_eq!(w.usd.balance(&w.helper), 7 * USD);
    assert_eq!(w.usd.balance(&w.fee_to), 0);
    assert_eq!(w.usd.balance(&w.c.address), 0);
}

#[test]
fn same_photo_pending_on_two_jobs_pays_once_and_never_gets_stuck() {
    let w = world();
    let a = w.c.open(&w.renter, &w.terms);
    let b = w.c.open(&w.renter, &w.terms);
    w.c.hire(&a, &w.helper);
    w.c.hire(&b, &w.helper);
    w.c.send_photo(&a, &0, &h(&w, 1));
    w.c.send_photo(&b, &0, &h(&w, 1));
    w.c.accept(&a, &0, &h(&w, 1));
    w.env.ledger().set_timestamp(w.terms.deadline);
    assert_eq!(w.c.take_back(&b), 30 * USD);
    assert_eq!(w.c.take_back(&a), 23 * USD);
    assert_eq!(w.usd.balance(&w.helper), 7 * USD);
}

#[test]
fn closed_means_closed() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.finish(&id, &h(&w, 50));
    fails!(w.c.try_buy_fact(&id, &w.seller, &1, &h(&w, 1)), Error::JobClosed);
    fails!(w.c.try_hire(&id, &w.helper), Error::JobClosed);
    fails!(w.c.try_finish(&id, &h(&w, 50)), Error::JobClosed);
    fails!(w.c.try_job(&9), Error::NoSuchJob);
}

/// Only the right person can press each button.
#[test]
fn strangers_cannot_act() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    let thief = Address::generate(&w.env);
    let args = (id, 0u32, h(&w, 1)).into_val(&w.env);
    let invoke = MockAuthInvoke {
        contract: &w.c.address,
        fn_name: "accept",
        args,
        sub_invokes: &[],
    };
    let auths = [MockAuth { address: &thief, invoke: &invoke }];
    let c = w.c.mock_auths(&auths);
    assert!(c.try_accept(&id, &0, &h(&w, 1)).is_err());
    w.env.set_auths(&[]);
    assert!(w.c.try_buy_fact(&id, &w.seller, &1, &h(&w, 1)).is_err());
    assert!(w.c.try_send_photo(&id, &1, &h(&w, 2)).is_err());
    assert!(w.c.try_reject(&id, &0, &h(&w, 1)).is_err());
    assert!(w.c.try_finish(&id, &h(&w, 50)).is_err());
    assert!(w.c.try_open(&w.renter, &w.terms).is_err());
    assert_eq!(w.usd.balance(&w.helper), 0);
}

/// Every way of writing bad terms is refused before any money moves.
#[test]
fn bad_terms_never_take_money() {
    let w = world();
    let me = w.c.address.clone();
    let bad: [(&str, &dyn Fn(&mut Terms)); 14] = [
        ("no budget", &|t| t.budget = 0),
        ("negative budget", &|t| t.budget = -1),
        ("negative fact cap", &|t| t.fact_cap = -1),
        ("free visit", &|t| t.pay_per_check = 0),
        ("negative fee", &|t| t.desk_fee = -1),
        ("visit fee under desk fee", &|t| t.visit_fee = t.desk_fee - 1),
        ("fee over budget", &|t| t.visit_fee = t.budget + 1),
        ("no checks", &|t| t.checks = 0),
        ("too many checks", &|t| t.checks = MAX_CHECKS + 1),
        ("deadline now", &|t| t.deadline = 1_000_000),
        ("deadline too far", &|t| t.deadline = 1_000_000 + MAX_LIFE + 1),
        ("agent sells facts", &|t| t.sellers = vec![&w.env, t.agent.clone()]),
        ("contract pays itself as seller", &|t| t.sellers = vec![&w.env, me.clone()]),
        ("contract pays itself as helper", &|t| t.helpers = vec![&w.env, me.clone()]),
    ];
    for (name, spoil) in bad {
        let mut t = w.terms.clone();
        spoil(&mut t);
        assert!(w.c.try_open(&w.renter, &t).is_err(), "{name}");
    }
    let mut t = w.terms.clone();
    t.agent = w.renter.clone();
    fails!(w.c.try_open(&w.renter, &t), Error::BadTerms);
    assert_eq!(w.usd.balance(&w.renter), 100 * USD);
    assert_eq!(w.c.count(), 0);
}

#[test]
fn a_long_list_of_payees_is_refused() {
    let mut w = world();
    for _ in 0..MAX_LIST {
        w.terms.sellers.push_back(Address::generate(&w.env));
    }
    fails!(w.c.try_open(&w.renter, &w.terms), Error::BadTerms);
}

#[test]
fn a_renter_without_the_money_cannot_open() {
    let mut w = world();
    w.terms.budget = 101 * USD;
    assert!(w.c.try_open(&w.renter, &w.terms).is_err());
    assert_eq!(w.c.count(), 0);
}

#[test]
fn the_fact_cap_is_exact() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    fails!(w.c.try_buy_fact(&id, &w.seller, &(USD / 10 + 1), &h(&w, 1)), Error::OverFactCap);
    w.c.buy_fact(&id, &w.seller, &(USD / 10), &h(&w, 1));
    assert_eq!(w.usd.balance(&w.seller), USD / 10);
}

/// Cheap facts can add up. They may never eat the visit or the fee.
#[test]
fn many_small_facts_cannot_eat_the_visit() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    for _ in 0..40 {
        w.c.buy_fact(&id, &w.seller, &(USD / 10), &h(&w, 1));
    }
    fails!(w.c.try_buy_fact(&id, &w.seller, &1, &h(&w, 1)), Error::OverBudget);
    for i in 0..3u32 {
        w.c.send_photo(&id, &i, &h(&w, i as u8));
        w.c.accept(&id, &i, &h(&w, i as u8));
    }
    assert_eq!(w.c.finish(&id, &h(&w, 50)), 0);
    assert_eq!(w.usd.balance(&w.fee_to), 5 * USD);
    assert_eq!(w.usd.balance(&w.c.address), 0);
}

#[test]
fn a_visit_that_fits_to_the_cent_can_be_booked() {
    let mut w = world();
    w.terms.budget = 26 * USD;
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    fails!(w.c.try_buy_fact(&id, &w.seller, &1, &h(&w, 1)), Error::OverBudget);
}

#[test]
fn one_job_never_spends_another_jobs_money() {
    let w = world();
    let a = w.c.open(&w.renter, &w.terms);
    let b = w.c.open(&w.renter, &w.terms);
    w.c.hire(&a, &w.helper);
    for i in 0..3u32 {
        w.c.send_photo(&a, &i, &h(&w, i as u8));
        w.c.accept(&a, &i, &h(&w, i as u8));
    }
    w.c.finish(&a, &h(&w, 50));
    assert_eq!(w.usd.balance(&w.c.address), 30 * USD);
    assert_eq!(w.c.job(&b).spent, 0);
    assert_eq!(w.c.take_back(&b), 30 * USD);
}

#[test]
fn a_photo_is_only_good_for_its_own_check() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    fails!(w.c.try_accept(&id, &1, &h(&w, 1)), Error::NoPhoto);
    fails!(w.c.try_reject(&id, &0, &h(&w, 2)), Error::PhotoChanged);
}

/// A rejected photo was never paid for, so it is not burned.
#[test]
fn a_rejected_photo_leaves_no_mark() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.c.reject(&id, &0, &h(&w, 1));
    w.c.send_photo(&id, &1, &h(&w, 1));
    w.c.accept(&id, &1, &h(&w, 1));
    assert_eq!(w.usd.balance(&w.helper), 7 * USD);
}

#[test]
fn the_deadline_is_exact() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.c.hire(&id, &w.helper);
    w.env.ledger().set_timestamp(w.terms.deadline - 1);
    fails!(w.c.try_take_back(&id), Error::TooEarly);
    w.c.send_photo(&id, &0, &h(&w, 1));
    w.env.ledger().set_timestamp(w.terms.deadline);
    fails!(w.c.try_send_photo(&id, &1, &h(&w, 2)), Error::TooLate);
    fails!(w.c.try_reject(&id, &0, &h(&w, 1)), Error::TooLate);
    assert_eq!(w.c.take_back(&id), 23 * USD);
}

/// If we vanish, anyone can push the renter's money home. Nobody but the
/// renter can do it early.
#[test]
fn anyone_can_send_the_money_home_after_the_deadline() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    w.env.set_auths(&[]);
    assert!(w.c.try_take_back(&id).is_err());
    w.env.ledger().set_timestamp(w.terms.deadline);
    assert_eq!(w.c.take_back(&id), 30 * USD);
    assert_eq!(w.usd.balance(&w.renter), 100 * USD);
}

#[test]
fn the_report_and_the_photos_stay_on_record() {
    let w = world();
    let id = w.c.open(&w.renter, &w.terms);
    let code = w.c.hire(&id, &w.helper);
    w.c.send_photo(&id, &2, &h(&w, 9));
    w.c.accept(&id, &2, &h(&w, 9));
    w.c.finish(&id, &h(&w, 50));
    let job = w.c.job(&id);
    assert_eq!(job.report, Some(h(&w, 50)));
    assert_eq!(job.paid.get(2), Some(h(&w, 9)));
    assert_eq!(job.code, code);
    assert!(job.closed);
}

/// 300 jobs of 25 random moves each, 7,500 in all, many of them not allowed.
/// They run as four tests so they finish sooner. After every move the money must add up, and nobody outside the
/// approved list may ever hold a cent.
fn random_moves(mut seed: u64) {
    let mut paid_visits = 0;
    let mut dice = move |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    for round in 0..75 {
        let w = world_in(Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false }));
        w.env.cost_estimate().budget().reset_unlimited();
        let stranger = Address::generate(&w.env);
        let id = w.c.open(&w.renter, &w.terms);
        // Three jobs in four start with a helper, so most of them reach photos.
        if round % 4 != 0 {
            w.c.hire(&id, &w.helper);
        }
        for _ in 0..25 {
            let check = dice(4) as u32;
            let any = h(&w, dice(12) as u8);
            // Mostly look at the photo that is really waiting, sometimes at another.
            let waiting = w.c.job(&id).pending.get(check);
            let photo = if dice(5) == 0 { any.clone() } else { waiting.unwrap_or(any.clone()) };
            let payee = if dice(4) == 0 { &stranger } else { &w.seller };
            let _ = match dice(16) {
                0..=3 => w.c.try_buy_fact(&id, payee, &(dice(12) as i128 * USD / 100), &photo).is_ok(),
                4 | 5 => w.c.try_hire(&id, if dice(4) == 0 { &stranger } else { &w.helper }).is_ok(),
                6..=8 => w.c.try_send_photo(&id, &check, &any).is_ok(),
                9..=11 => w.c.try_accept(&id, &check, &photo).is_ok(),
                12 | 13 => w.c.try_reject(&id, &check, &photo).is_ok(),
                14 if dice(5) == 0 => w.c.try_finish(&id, &photo).is_ok(),
                15 if dice(5) == 0 => w.c.try_take_back(&id).is_ok(),
                _ => false,
            };
            let job = w.c.job(&id);
            let held = w.usd.balance(&w.c.address);
            let paid = w.usd.balance(&w.seller) + w.usd.balance(&w.helper) + w.usd.balance(&w.fee_to);
            assert_eq!(held + paid + w.usd.balance(&w.renter), 100 * USD, "round {round}");
            assert_eq!(paid, job.spent, "round {round}");
            assert_eq!(held, if job.closed { 0 } else { 30 * USD - job.spent }, "round {round}");
            assert_eq!(w.usd.balance(&w.helper), 7 * USD * job.paid.len() as i128, "round {round}");
            assert_eq!(w.usd.balance(&stranger), 0, "round {round}");
        }
        paid_visits += w.c.job(&id).paid.len();
        // Whatever state the dice left behind, the money can always get out.
        if !w.c.job(&id).closed {
            w.env.ledger().set_timestamp(w.terms.deadline);
            w.c.take_back(&id);
        }
        assert_eq!(w.usd.balance(&w.c.address), 0, "round {round}");
    }
    // Make sure the dice did reach the part where money moves.
    assert!(paid_visits > 25, "only {paid_visits} photos were paid");
}

#[test]
fn random_moves_never_lose_or_leak_money_1() {
    random_moves(0x5EED);
}

#[test]
fn random_moves_never_lose_or_leak_money_2() {
    random_moves(0xCAFE);
}

#[test]
fn random_moves_never_lose_or_leak_money_3() {
    random_moves(0xF1A7);
}

#[test]
fn random_moves_never_lose_or_leak_money_4() {
    random_moves(0xD00B);
}
