# Peephole

**Look before you pay.** You found a home in a city you can't visit. Give Peephole $30 and an AI finds out if it's worth renting. It buys cheap facts first, pays a local person to visit only if it has to, and returns the change with a straight answer: *rent it*, *fix first* or *walk away*.

It's the AI that knows when **not** to spend your money.

- **Live:** https://peephole-stellar.vercel.app (no wallet, no sign-up, test money)
- **Contract on Stellar testnet:** [`CALNJSIN26O6XCPYVRXRNFSJWUT6RBKRXL5VURU7A5NABPMMY7Z7N7JZ`](https://stellar.expert/explorer/testnet/contract/CALNJSIN26O6XCPYVRXRNFSJWUT6RBKRXL5VURU7A5NABPMMY7Z7N7JZ)

## The problem

You got the job. It starts in three weeks, in a city you've never been to. You find a flat online, and they want the deposit today.

- Of 457 international students who booked a shared house from their home country, **19% found it was not what was described** and **5% paid for a place that didn't exist** ([Berg & Farbenblum, *Living Precariously*, UTS and UNSW Sydney, 2019](https://opus.lib.uts.edu.au/bitstream/10453/139132/1/Living%20Precariously%20Report_2019.pdf), 2,440 students asked).
- One student in a peer-reviewed study paid a deposit after a narrated video tour, then never heard back ([Zhang et al., IEEE S&P 2026](https://arxiv.org/abs/2510.18715)).
- In the US, **39% of renters who moved to another state did it for a job-related reason** ([NMHC, from 2024 census data](https://www.nmhc.org/research-insight/research-notes/2025/impact-of-new-development-on-renter-mobility-in-a-changing-housing-market/)).

The best numbers come from students, because they are the ones researchers asked. We found no study this careful about people moving for work. Peephole checks a home's facts and condition. It does not prove who owns it.

## Try it in two minutes

1. Open the **white and blue house** (Ajuda, Lisbon). The listing says the metro is 8 minutes away. The AI pays 2¢ to check, learns the real walk is about half an hour, sends nobody, and $27.98 comes back.
2. Open the **yellow house** (Arroios, Lisbon). The metro is close, so a visit is worth it. You play the helper: press **Cheat: send an old photo** first and watch it fail, then use the sample photos.
3. Type any address into the search bar and check it, with your own must-haves. The AI writes the checks.
4. On any check, press **Try to cheat it**. Each button asks the live contract to break its own rules.

## How it works

```
you lock $30 ──► contract ──► AI buys a fact (1¢ to 2¢)
                                 │
                 must-have broken? ── yes ──► answer + change (fee $2)
                                 │ no
                                 ▼
                 AI hires an approved helper ──► contract makes a 4-digit number
                                 ▼
                 photo with that number ──► AI checks it ──► $7 per passed check
                                 ▼
                          answer + change (fee $5)
```

The AI decides. The contract holds the money and has the final say.

| Rule | Who enforces it |
|---|---|
| The AI can't spend more than your budget, or more than 10¢ on one fact | contract |
| It can only pay sellers and helpers you approved | contract |
| The helper's pay is set aside before they travel | contract |
| One photo can't be paid for twice, even across two homes | contract |
| If the AI goes silent, waiting photos are paid and the rest comes back to you with no fee | contract |
| The photo must show a number created when the helper was hired | contract makes it, AI reads it, plain code compares it |
| The report can't be edited later without anyone noticing | fingerprint saved by the contract |

### Why Stellar

You can't hand an AI your bank card. Here it gets a budget with rules it can't break. The same job pays 2 cents to a data seller and $7 at a time to a person in another country, in seconds, in USDC. Card fees alone would be bigger than the 2 cents.

Facts are sold the way HTTP always meant to: the seller answers `402 Payment Required` with a price, the AI pays through the contract, and the seller reads the ledger before handing over the answer. A payment works once, for that one question.

## Proof on testnet

| What happened | Transaction |
|---|---|
| Contract deployed | [f5ee4eda…](https://stellar.expert/explorer/testnet/tx/f5ee4edaa761fd6e9a2a08bf9e4aa8bb896b264a5337bc2719ae727835543cce) |
| $30 locked for Arroios | [f37330d1…](https://stellar.expert/explorer/testnet/tx/f37330d14b510111ac25acb2f8e256c92f408eb1cf02a8f8b22c7e01064ee074) |
| AI pays 2¢ for the metro fact | [1eb07b7a…](https://stellar.expert/explorer/testnet/tx/1eb07b7ad61ecbb90386e7468c6f254500be8dc090cf12fcc6e8cb40cac472a6) |
| Helper hired, number created | [0d46cbb9…](https://stellar.expert/explorer/testnet/tx/0d46cbb9ae18177d668a65d48da5ab2deb1b9f6d1d0fdc76e738656a2709cc40) |
| Photo with the wrong number turned down | [6b601017…](https://stellar.expert/explorer/testnet/tx/6b6010173f5ff8b37992a74b9863487cd68d582c063bd8be8cf81404f6eb5e7d) |
| Helper paid $7 for a good photo | [24cb82e9…](https://stellar.expert/explorer/testnet/tx/24cb82e9450e9cd3c6b188ff4d07bb323937fa2a4d42d1e56c668d444ae66477) |
| Report saved and change returned | [78f890f4…](https://stellar.expert/explorer/testnet/tx/78f890f45141b67265ee0ce9f89688749a47a7133e1b0a65eed231d5d885fea8) |
| Berlin: 1¢ fact, no visit, $27.99 back | [7d0623bb…](https://stellar.expert/explorer/testnet/tx/7d0623bbe268ae42d8a51e37114e5eb3d0e1a1eca86564754ee2281d3aafa291) |

## Run it yourself

You need Node 22 or newer. To rebuild the contract you also need Rust and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli).

```bash
npm ci
npm run setup            # makes six testnet wallets and fills them with test money
export SERV_KEY=...      # an OpenServ inference key, for the AI
npm start                # http://127.0.0.1:8787
```

Put your own contract on testnet with `STELLAR=stellar scripts/deploy.sh`.

### Tests

```bash
cargo test               # 16 contract tests
npm test                 # 11 server tests
```

The contract tests cover overspending, strangers, reused photos, a photo swapped after review, the same photo waiting on two jobs, a silent AI, and that every job adds up to the cent.

### We tried to break it

We looked for ways a real person could lose money, lose their answer or get stuck. Each one failed a test first ([`test/breaks.test.mjs`](test/breaks.test.mjs)), then was fixed.

| What could go wrong | What happens now |
| --- | --- |
| The server restarts just after $30 is locked, and forgets the job number. The money stays in the contract. | It finds the job again on the ledger and sends the money back. We killed a real server mid-job to check: [$30.00 came home](https://stellar.expert/explorer/testnet/tx/2265ee7bbd86fd673f945a1996e7717df23d482fdea371c528d37d095d4b79a4). |
| The renter pays for a visit, then the AI fails on the last step. No answer ever comes. | It keeps trying until the deadline, and never seals two reports. |
| The server restarts while looking at a photo. The helper is told "still looking" forever. | The helper is asked to send it again, and it doesn't use up a try. |

## What's where

| Path | What it does |
|---|---|
| `contracts/peephole/src/lib.rs` | The rules and the money |
| `server/jobs.mjs` | One job from start to finish |
| `server/ai.mjs` | The four AI decisions, with strict answer shapes |
| `server/facts.mjs` | The fact seller, on OpenStreetMap data |
| `server/chain.mjs` | Everything that touches Stellar |
| `web/` | The site, in plain HTML, CSS and JavaScript |

## Honest limits

- It runs on **testnet with test money**. The four homes are invented and their photos, including the sample visit photos, are AI-made. The map facts are real.
- The helper and the fact seller are our own test wallets, and the visitor plays the helper. Those wallets send their test money back to the demo renter so it doesn't run dry. A real launch needs real helpers with ID checks.
- The number stops old photos from being reused as they are. Someone could still edit the number onto an old photo, or photograph the wrong home. Live video and location checks come next.
- Walking times are estimates: straight-line distance with a street allowance, not a route.
- Our server holds the demo wallets' keys and the AI's key. In a real launch the renter signs with their own wallet.
- The contract has not been audited.

## Credits

Map data © OpenStreetMap contributors (ODbL), tiles by OpenFreeMap, map drawn with MapLibre GL JS (BSD-3). AI through OpenServ. Code is MIT.
