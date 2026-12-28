//! Peephole: a budget an AI agent can spend, but cannot overspend or misdirect.
//!
//! A renter locks a budget and names who may ever be paid. The agent buys
//! facts from listed sellers, then may hire one listed helper to visit the
//! home. Every check needs a photo committed by the helper before the agent
//! can release its pay. What is left goes back to the renter.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env, Map, Vec,
};

const DAY: u32 = 17_280; // ledgers, at about 5 seconds each
const MAX_CHECKS: u32 = 8;
const MAX_LIST: u32 = 16;
const MAX_LIFE: u64 = 14 * 86_400;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NoSuchJob = 1,
    BadTerms = 2,
    JobClosed = 3,
    PayeeNotAllowed = 4,
    OverBudget = 5,
    OverFactCap = 6,
    AlreadyHired = 7,
    NotHired = 8,
    NoSuchCheck = 9,
    CheckAlreadyPaid = 10,
    NoPhoto = 11,
    PhotoReused = 12,
    TooLate = 13,
    TooEarly = 14,
    PhotoChanged = 15,
}

/// What the renter agrees to when locking the money.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    pub agent: Address,
    pub token: Address,
    pub fee_to: Address,
    pub sellers: Vec<Address>,
    pub helpers: Vec<Address>,
    pub budget: i128,
    /// The most any single online fact may cost.
    pub fact_cap: i128,
    pub checks: u32,
    pub pay_per_check: i128,
    /// Fee when the answer needed no completed visit.
    pub desk_fee: i128,
    /// Fee when every check of a visit passed.
    pub visit_fee: i128,
    pub deadline: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    pub renter: Address,
    pub terms: Terms,
    pub spent: i128,
    pub helper: Option<Address>,
    /// Random number that must appear in every photo. It does not exist until
    /// the helper is hired, so an old photo cannot contain it.
    pub code: u32,
    /// Photos waiting for the agent's decision.
    pub pending: Map<u32, BytesN<32>>,
    /// Photos that were accepted and paid for.
    pub paid: Map<u32, BytesN<32>>,
    pub report: Option<BytesN<32>>,
    pub closed: bool,
}

#[contracttype]
enum Key {
    Count,
    Job(u64),
    Photo(BytesN<32>),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub job: u64,
    pub renter: Address,
    pub budget: i128,
}

#[contractevent]
pub struct FactBought {
    #[topic]
    pub job: u64,
    pub seller: Address,
    pub amount: i128,
    pub request: BytesN<32>,
}

#[contractevent]
pub struct Hired {
    #[topic]
    pub job: u64,
    pub helper: Address,
    pub code: u32,
}

#[contractevent]
pub struct PhotoSent {
    #[topic]
    pub job: u64,
    pub check: u32,
    pub photo: BytesN<32>,
}

#[contractevent]
pub struct PhotoRejected {
    #[topic]
    pub job: u64,
    pub check: u32,
    pub photo: BytesN<32>,
}

#[contractevent]
pub struct CheckPaid {
    #[topic]
    pub job: u64,
    pub check: u32,
    pub helper: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Closed {
    #[topic]
    pub job: u64,
    pub fee: i128,
    pub change: i128,
}

#[contract]
pub struct Peephole;

#[contractimpl]
impl Peephole {
    /// Lock a budget. Returns the job number.
    pub fn open(env: Env, renter: Address, terms: Terms) -> u64 {
        renter.require_auth();
        check_terms(&env, &renter, &terms);

        let id: u64 = env.storage().instance().get(&Key::Count).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Count, &id);
        env.storage().instance().extend_ttl(DAY * 7, DAY * 30);

        let budget = terms.budget;
        let token = terms.token.clone();
        let job = Job {
            renter: renter.clone(),
            terms,
            spent: 0,
            helper: None,
            code: 0,
            pending: Map::new(&env),
            paid: Map::new(&env),
            report: None,
            closed: false,
        };
        save(&env, id, &job);
        token::Client::new(&env, &token).transfer(
            &renter,
            env.current_contract_address(),
            &budget,
        );
        Opened { job: id, renter, budget }.publish(&env);
        id
    }

    /// Agent buys one online fact from a seller the renter allowed.
    /// `request` identifies the question, so a seller can match the payment.
    pub fn buy_fact(env: Env, id: u64, seller: Address, amount: i128, request: BytesN<32>) {
        let mut job = live(&env, id);
        job.terms.agent.require_auth();
        if !job.terms.sellers.contains(&seller) {
            panic_with_error!(&env, Error::PayeeNotAllowed);
        }
        if amount <= 0 {
            panic_with_error!(&env, Error::BadTerms);
        }
        if amount > job.terms.fact_cap {
            panic_with_error!(&env, Error::OverFactCap);
        }
        // The fee, and any pay already promised to a helper, stay untouchable.
        if amount > free_money(&job) {
            panic_with_error!(&env, Error::OverBudget);
        }
        job.spent += amount;
        save(&env, id, &job);
        pay(&env, &job, &seller, amount);
        FactBought { job: id, seller, amount, request }.publish(&env);
    }

    /// Agent hires one allowed helper. The whole visit must fit the budget.
    /// Returns the code that has to be visible in every photo.
    pub fn hire(env: Env, id: u64, helper: Address) -> u32 {
        let mut job = live(&env, id);
        job.terms.agent.require_auth();
        if job.helper.is_some() {
            panic_with_error!(&env, Error::AlreadyHired);
        }
        if !job.terms.helpers.contains(&helper) {
            panic_with_error!(&env, Error::PayeeNotAllowed);
        }
        job.helper = Some(helper.clone());
        if free_money(&job) < 0 {
            panic_with_error!(&env, Error::OverBudget);
        }
        job.code = env.prng().gen_range::<u64>(1000..=9999) as u32;
        save(&env, id, &job);
        Hired { job: id, helper, code: job.code }.publish(&env);
        job.code
    }

    /// Helper commits to a photo for one check. A photo that was accepted
    /// before, for any job, is refused.
    pub fn send_photo(env: Env, id: u64, check: u32, photo: BytesN<32>) {
        let mut job = live(&env, id);
        let Some(helper) = job.helper.clone() else {
            panic_with_error!(&env, Error::NotHired);
        };
        helper.require_auth();
        if check >= job.terms.checks {
            panic_with_error!(&env, Error::NoSuchCheck);
        }
        if job.paid.contains_key(check) {
            panic_with_error!(&env, Error::CheckAlreadyPaid);
        }
        let used = job.pending.iter().any(|(c, p)| c != check && p == photo);
        if used || env.storage().persistent().has(&Key::Photo(photo.clone())) {
            panic_with_error!(&env, Error::PhotoReused);
        }
        job.pending.set(check, photo.clone());
        save(&env, id, &job);
        PhotoSent { job: id, check, photo }.publish(&env);
    }

    /// Agent accepts a photo, which pays the helper for that check at once.
    /// The agent names the photo it looked at, so a late swap cannot be paid.
    pub fn accept(env: Env, id: u64, check: u32, photo: BytesN<32>) {
        let mut job = live(&env, id);
        job.terms.agent.require_auth();
        match_pending(&env, &job, check, &photo);
        settle_check(&env, id, &mut job, check);
        save(&env, id, &job);
    }

    /// Agent turns a photo down. The helper can send another.
    pub fn reject(env: Env, id: u64, check: u32, photo: BytesN<32>) {
        let mut job = live(&env, id);
        job.terms.agent.require_auth();
        match_pending(&env, &job, check, &photo);
        job.pending.remove(check);
        save(&env, id, &job);
        PhotoRejected { job: id, check, photo }.publish(&env);
    }

    /// Agent delivers the answer. Our fee is only paid here, and the change
    /// returns to the renter in the same transaction. Returns the change.
    pub fn finish(env: Env, id: u64, report: BytesN<32>) -> i128 {
        let mut job = live(&env, id);
        job.terms.agent.require_auth();
        // The agent must decide on every photo before it can be paid.
        if !job.pending.is_empty() {
            panic_with_error!(&env, Error::NoPhoto);
        }
        let done = job.paid.len() == job.terms.checks;
        let fee = if done { job.terms.visit_fee } else { job.terms.desk_fee };
        job.report = Some(report);
        close(&env, id, &mut job, fee)
    }

    /// Take the money back without an answer. The renter can do this any time
    /// before a helper is hired. After the deadline anyone can trigger it, no
    /// fee is paid, and photos the agent never judged are paid to the helper.
    pub fn take_back(env: Env, id: u64) -> i128 {
        let mut job = load(&env, id);
        if job.closed {
            panic_with_error!(&env, Error::JobClosed);
        }
        if env.ledger().timestamp() < job.terms.deadline {
            if job.helper.is_some() {
                panic_with_error!(&env, Error::TooEarly);
            }
            job.renter.require_auth();
        }
        for check in job.pending.keys() {
            settle_check(&env, id, &mut job, check);
        }
        close(&env, id, &mut job, 0)
    }

    pub fn job(env: Env, id: u64) -> Job {
        load(&env, id)
    }

    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }
}

fn check_terms(env: &Env, renter: &Address, t: &Terms) {
    let now = env.ledger().timestamp();
    let me = env.current_contract_address();
    // The agent can never be on a list of people it pays.
    let agent_listed = t.sellers.contains(&t.agent) || t.helpers.contains(&t.agent);
    let self_listed = t.sellers.contains(&me) || t.helpers.contains(&me);
    let ok = t.budget > 0
        && t.fact_cap >= 0
        && t.pay_per_check > 0
        && t.desk_fee >= 0
        && t.visit_fee >= t.desk_fee
        && t.checks > 0
        && t.checks <= MAX_CHECKS
        && t.sellers.len() <= MAX_LIST
        && t.helpers.len() <= MAX_LIST
        && t.deadline > now
        && t.deadline <= now + MAX_LIFE
        && t.budget >= t.visit_fee
        && t.agent != *renter
        && !agent_listed
        && !self_listed;
    if !ok {
        panic_with_error!(env, Error::BadTerms);
    }
}

fn load(env: &Env, id: u64) -> Job {
    match env.storage().persistent().get(&Key::Job(id)) {
        Some(job) => job,
        None => panic_with_error!(env, Error::NoSuchJob),
    }
}

/// A job that is open and still inside its deadline.
fn live(env: &Env, id: u64) -> Job {
    let job = load(env, id);
    if job.closed {
        panic_with_error!(env, Error::JobClosed);
    }
    if env.ledger().timestamp() >= job.terms.deadline {
        panic_with_error!(env, Error::TooLate);
    }
    job
}

fn save(env: &Env, id: u64, job: &Job) {
    let key = Key::Job(id);
    env.storage().persistent().set(&key, job);
    env.storage().persistent().extend_ttl(&key, DAY * 15, DAY * 30);
}

/// Money not yet spent and not promised to the fee or to a hired helper.
fn free_money(job: &Job) -> i128 {
    let promised = if job.helper.is_some() {
        let left = job.terms.checks - job.paid.len();
        job.terms.pay_per_check * i128::from(left)
    } else {
        0
    };
    job.terms.budget - job.spent - job.terms.visit_fee - promised
}

fn match_pending(env: &Env, job: &Job, check: u32, photo: &BytesN<32>) {
    match job.pending.get(check) {
        None => panic_with_error!(env, Error::NoPhoto),
        Some(p) if p != *photo => panic_with_error!(env, Error::PhotoChanged),
        Some(_) => {}
    }
}

/// Move one pending photo to paid and send the helper their money.
fn settle_check(env: &Env, id: u64, job: &mut Job, check: u32) {
    let (Some(photo), Some(helper)) = (job.pending.get(check), job.helper.clone()) else {
        panic_with_error!(env, Error::NoPhoto);
    };
    let key = Key::Photo(photo.clone());
    // The same photo may have been paid on another job since it was sent.
    if env.storage().persistent().has(&key) {
        job.pending.remove(check);
        return;
    }
    env.storage().persistent().set(&key, &id);
    env.storage().persistent().extend_ttl(&key, DAY * 15, DAY * 30);
    let amount = job.terms.pay_per_check;
    job.pending.remove(check);
    job.paid.set(check, photo);
    job.spent += amount;
    pay(env, job, &helper, amount);
    CheckPaid { job: id, check, helper, amount }.publish(env);
}

fn close(env: &Env, id: u64, job: &mut Job, fee: i128) -> i128 {
    let change = job.terms.budget - job.spent - fee;
    job.spent += fee;
    job.closed = true;
    save(env, id, job);
    pay(env, job, &job.terms.fee_to, fee);
    pay(env, job, &job.renter, change);
    Closed { job: id, fee, change }.publish(env);
    change
}

fn pay(env: &Env, job: &Job, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, &job.terms.token).transfer(
            &env.current_contract_address(),
            to,
            &amount,
        );
    }
}

#[cfg(test)]
mod test;
