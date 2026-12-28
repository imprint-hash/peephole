extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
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
    let env = Env::default();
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
