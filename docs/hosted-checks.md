# Hosted checks and verification history

These are the automated results behind the short summary in the README. They are history, not instructions.

## Hosted check, 18 December 2026

The final hosted gate ran on commit `518a058` (run 50385316397) against the testnet site: 20 of 20 read sessions and 3 of 3 purchases passed, with no console errors, failed requests, overflow or undersized tap targets.

| Purchase | First screen | Offer checks |
| --- | --- | --- |
| Desktop | 1,909 ms | 2,826 ms |
| Phone (emulated) | 1,952 ms | 5,706 ms |
| Throttled phone (emulated) | 2,996 ms | 30,873 ms |

The interrupted payment test (close the tab mid-payment, reopen, recover) failed on hosted runs on 16 December (twice), on 17 December (payment still in flight) and on 18 December at 14:51 UTC, when the page kept testing a channel the hub had closed and logged 565 route errors. After the fix it passed on the hosted site twice on 18 December (run 50359870773 on `7cc8a8a`, and run 50386741546 on the final commit `518a058`): the hub closed the stuck channel, the payment was set aside, the old offer was withdrawn and its invoice stayed unpaid, and a fresh browser bought a different offer, with 0 console errors. It has passed twice, not repeatedly. The extra check for a channel the hub closes before the reopened page is ready has unit-test coverage but has not been seen to trigger on the hosted site.

## Historical local verification baseline

These checks ran on 15 December 2026 in a separate Windows checkout based on `1e23546` with the website and gate changes applied. The [release gate](deploy/gate.md) used the browser verifier, a signed sample, an ordinary timestamp and local payment stand-ins. Hosted results are in the section above.

| Check | Result |
| --- | --- |
| Selected app unit tests, including signature, proof, purchase, server and gate checks | 79/79 passed |
| Browser UI suite | 32/32 passed |
| Selected maintainer and researcher UI checks | 14/14 passed |
| Selected catalogue, payment, recovery and verification checks | 27/27 passed |
| Deploy suite | 17 passed, one Windows permission-test skip |
| First load in local Chrome | Offer visible after 1,344 ms cold and 493 ms warm |
| First local gate attempt | 10/20 read sessions passed. All ten phone sessions missed the 44 px target size. |
| Local gate after the phone fix | 20/20 reads passed. Ten desktop and ten emulated phone visits, including six throttled phone visits. All 40 phone targets met 44 × 44 CSS px. No purchases or channel claims. |
