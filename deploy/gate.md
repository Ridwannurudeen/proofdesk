# Proofdesk release gate

From `app/`, run `npm run gate` for 20 fresh visits to the hosted site. Set
`HOSTED_URL` to check a different site root. The visits read the catalogue link
and open it without a trusted click, which would start channel preparation.
They check the sealed offer and try an ordinary timestamp on the desk. The
rule must hold and submission must stay disabled. Chromium disables its cache.
Sessions 1–10 use a 1440 × 900 desktop. Sessions 11–20 emulate a 375 × 812
phone and check for overflow and 44 × 44 CSS px targets. Sessions 15–20 use
a 150 ms round trip, 1.6 Mbps down and 750 kbps up.

Run `npm run gate -- --local` for the same 20 visits against a loopback app.
Use `--local-quick` for two desktop and two phone sessions, with the last
phone throttled. Both modes use a signed sample, the real browser verifier and
local invoice and node stand-ins. They require a built `verify-wasm/pkg` and
Chrome. Set `PROOFDESK_CHROME` if Chrome lives outside the usual install paths.

## Hosted release sequence

Use the **Hosted check** workflow with `mode=gate`. Preserve the first report
from each stage. The two spending runs each repeat the read checks before
spending. A failed read or a change to inventory during reads blocks spending.

| Stage | Workflow inputs | Environment for `npm run gate` | Required result |
| --- | --- | --- | --- |
| Read | `spend=false` | Defaults | 20/20 visits |
| Buy | `spend=true`, `purchases=3` | `GATE_SPEND=1` | 3/3 reports opened, desktop, phone, throttled phone |
| Recover, in a later handoff window | `spend=true`, `interrupt=true` | `GATE_SPEND=1`, `GATE_INTERRUPT=1` | 1/1 interrupted payment recovered |

Recovery replaces the ordinary purchase stage for that invocation. It closes
a throttled phone context after the send and reopens the original offer with
the same temporary Chromium profile. The 300 s recovery budget runs from when
the reopened page's channel is ready (from the reopen if it never becomes ready),
so slow readiness does not consume the 120 s wait, the next 5 s sample, the
press or loading the fresh offer. It samples the payment status and hub
channels every 5 s. It passes when the same payment's report opens, directly
or after one press of the app's guarded resend, or when the app shows Fiber's
failure verdict backed by a `Failed` status from Fiber. It never accepts a second
send, more than one resend in the purchase record, or a second channel claim
before the press. A payment that finishes before interruption, stays unpaid
and buyable, is released without Fiber reporting `Failed`, is still in flight
at 300 s or remains unresolved fails the release check. The JSON report keeps
every sample as `interruptionLog`.

Closing a tab immediately after a send can leave the browser's payment
wedged. A live run observed this: the reopened node reported `Inflight` with an
offered TLC for the whole 300 s while the payment did not complete, and the
invoice stayed open. Live testnet runs showed the hub receives the payment but
cannot commit it: when the connection drops with the payment pending, the hub
force-closes the channel within about a minute (observed three times on
17 December 2026), the payment did not complete in those runs, and the channel
is settled on chain. The commitment the hub broadcasts when it closes still
holds the pending payment (Fiber builds it with `AnnounceWaitAck` payments
too), locked to its payment hash: if anyone later paid the same hash through
the hub, the hub would learn the preimage and could claim the old payment on
chain as well, so that hash must never be paid again. The server hub check
reports that channel as `closed` only when exactly one entry matches the saved
channel id with state `Closed` (closing is not enough) and its `pending_tlcs`
array is either empty with zero TLC balances or lists only `AnnounceWaitAck`
payments that all carry this offer's payment hash; any other pending or
Outbound TLC, another or a missing hash, balances with no pending TLCs, or a
missing, null or malformed `pending_tlcs` keeps it `busy` or `unknown`, never
closed on doubt.

The server withdraws such offers on the hub's proof alone: whenever the hub's
channel list shows an unpaid offer's payment hash in a pending payment on a
channel that is not ready, the offer is retired at once, during the hub-status
request that sees it and in a quarantine sweep at boot and every 5 minutes. A
retired offer is never served or counted open, its offer GET answers 410, and
it is never marked paid. A hub error or an answer with no channel list retires
nothing; a malformed entry is skipped and every hash that parses still counts.
An empty closed channel proves no hash and withdraws nothing.

The hash is locked from the moment the buyer's payment reaches the hub, about a
minute before the close, so the server also holds every unpaid offer whose hash
is pending on any hub channel, ready ones included (and, while any channel that
is not ready lists pending payments, every offer whose invoice the hub cannot
parse). A held offer is not served by `next`, which never falls back to its
lease, and its GET answers 410 saying a payment to it is in flight;
`invoice-status` reports `held` (or `withdrawn`) and the page never sends
it again. The hold is recomputed from one channel list reused for 5 s, is never
stored, and lifts when the payment leaves the list. A hub that cannot be read
holds nothing; a failed read is reused for 5 s, so a hanging hub delays at most
one request every 5 s, by up to 2 s. The boot sweep delays serving by at most
10 s. Holding stops nobody who already holds an offer's invoice from paying it
with their own node. Withdrawing also cancels the invoice on the researcher
node (best effort, only while that node reports it open and unpaid; never for a
held or paid offer), after which Fiber fails any payment to it. The page hides
the invoice while this browser has an unsettled purchase of the offer, the
dead-channel flag is set, or the server said withdrawn or held.

Offers known to be tainted before this release, whose channels the hub may no
longer list, are retired once at deploy, as the service user and with the
service stopped (it rewrites `retired.json` from memory; a root-owned file
would stop the service writing it, so the script refuses to run as root):

    runuser -u proofdesk -- node --env-file=/etc/proofdesk/server.conf deploy/retire-offers.mjs chrono-1705-a938d18f4c41b311 chrono-1705-b6f4d307b9341bc2

It prints `retired` or `already retired` with the invoice cancel's outcome
(`cancelled`, `failed`, or why it was skipped), `already paid, not retired`,
or `no such offer` for each id, and exits 1 for an id that is not an offer on
disk. Run again on offers already retired, it cancels their invoices. The
server also tries those cancels after its boot sweep, for every withdrawn
unpaid offer, and again after each 5-minute sweep until the payee node answers.

In the interrupted row the gate also logs, as an observation that never fails
a row, how soon after the tab closes the old offer's GET answers 410 (polled
every 2 s for 60 s); the hold rests on the hub listing the payment as pending,
which this records but does not yet prove.

The app offers the start-over only after the reopened channel has been ready
for 120 s while it still offers a TLC, the hub check gives the same quiet answer
(`idle` or `closed`, never mixed) on two consecutive page requests whose answers
arrived at least 3 s apart, and the payee reports the invoice unpaid. The page
sends that request at most every 5 s while it follows the payment and the
server asks the hub at most every 2 s per channel; only the press asks with
`fresh=1`. The gate records every hub answer the page receives on the page's
own clock and requires, for either kind, at least two answers of the shown kind
in a row immediately before the control appeared. An `idle` hub shows "Start over with
a fresh offer"; a `closed` hub shows "Set this payment aside". The gate stops
waiting once that control appears and presses it at most twice: a second press
is allowed only after the fresh hub or payee answer was unknown or the page did
not abandon (not ready), never after busy or paid, and each press logs its
outcome.

The idle path is unchanged. The press must log two fresh `idle` hub answers
and an unpaid payee answer, the record ends `abandoned` without a reason, a
fresh offer is shown and bought over the same buyer channel, and the old
record, hash and invoice stay separate. The row passes as `stuck payment
released after hub confirmation` only when the control appeared at least 120 s
after readiness with both confirmations, the press that abandoned logged two
fresh `idle` hub answers and an `unpaid` payee answer, no second send or resend
and no channel claim happened before or after the press, exactly one payment
for a different hash settled over the same buyer channel and opened its report,
the old record stayed abandoned with its hash never sent again from the page,
the old invoice stayed `unpaid` through the 45 s poll, the buyer channel is
still `ChannelReady`, and the stock paid and open counts moved by exactly one
with one pool claim. The old attempt stays stuck in that browser profile and
could in theory still complete later; if it ever did, the buyer would have paid
for two offers and could not open the first report from this browser.

On the closed path the press must log two fresh `closed` hub answers and an
unpaid payee answer, the record ends `abandoned` with `reason: "channel_closed"`
(`channel_closed_empty`, a closed channel listing no pending payment, fails
the row: it expects the observed case), the page stays on the offer, sets the
browser's dead-channel flag (`proofdesk.channel-closed`), says the payee has
not received the payment and the offer has been withdrawn, links the challenge
page and never the old offer, does not say the offer is still available or
that nothing was paid, and offers no fresh offer or Pay action. The gate then
checks the old offer was withdrawn: its GET answers 410 and the challenge's
stock shows exactly one open offer fewer and no more paid than before the row.
It then polls the old invoice at the payee on
a fixed schedule every 5 s for 45 s, requiring `unpaid` each time. The poll is
judged by its span: at least 45 s of wall clock, at least 6 checks, the last
check within 10 s of the end, and no unknown or error answer. It then loads
the other stock challenge in the same browser profile with a full reload and
requires the browser's closed-channel message (which never speaks of a payment
on that offer) and a disabled Pay button there; when that challenge has no open
offer the check is skipped and the report says so. Next it opens the challenge
page in a NEW browser context with fresh storage, which excludes nothing, and
the same viewport; that context must claim exactly one pool channel, pay once
and open the report, with exactly one purchase record, for a DIFFERENT offer of
the same challenge with a different payment hash. After that purchase the old
invoice must still be `unpaid`, the old offer must still answer 410, and the
challenge's stock must show two open offers fewer (one withdrawn, one sold) and
one more paid. Finally it reads the old page again: the record must still be
`abandoned` with `reason: "channel_closed"` and the same hash, the flag still
set, and no send or resend since that page last loaded. The row passes as
`stuck payment set aside after the hub closed the channel` only when all of
that holds: two pool claims in total (one per browser context), stock paid up
by one and open down by two, and no send, resend or channel claim by the
replaced browser before or after the press. A failed step fails the row with
its reason. The old attempt stays stuck in the first browser profile. Not yet
proven: whether the stuck payment can still complete on chain later in real
conditions (withdrawing the offer keeps its hash from being paid again through
Proofdesk, which is what would let the hub claim it, and cancels the invoice on
the payee node, which has not yet been run against a live node), that the hub lists the buyer's payment as pending
on the ready channel in the minute before the close (the hold relies on it),
and a purchase from a new browser identity after a closed channel, which has
passed one live run (18 December 2026, run 50359870773 on commit 7cc8a8a; the final interrupted-payment run 50386741546 on 518a058 also passed). If
the hub closes the channel before the reopened page reaches channel ready while
its node still lists that channel ready, the page stops its readiness dry runs
once the hub answers `closed`, disables Pay, and leaves the usual hub-confirmed
"Set this payment aside" exit to the stuck-payment checks; the gate sets aside
that page's failed dry-run lines up to that stop. This case
has not run on the hosted site. A stuck payment whose channel the reopened node
no longer shows ready has no exit in the page and is not exercised by the gate.

Fiber route-build log lines from the reopened page's own readiness dry run,
logged before the gate first sees that page's channel ready and only when its
readiness record shows a failed dry run that later succeeded, are set aside and
counted like those before Pay. The same rule, with the same line shapes, covers
the closed path's two other pages, each only under its own readiness record: the
old profile's page reloaded onto the other offer (lines from the reload to the
end of that check; that page never presses Pay), and the new browser context
(lines before its own Pay). The new context's lines are never matched against
the reopened page's not-found rule.

A browser whose channel the hub closed has nothing to make ready, so once the
dead-channel flag is set and no purchase is still in flight, its node runs no
readiness checks: no route dry runs on boot, on a reload or in a second tab. The
gate checks this on the old profile's page reloaded onto the other offer: from
the reload until 15 s after its disabled Pay button was read, that page must log
no Fiber route-build line at all (the shapes the readiness rule matches); any such
line fails the row with the count. The live run of 18 December (run
50319805350) failed only on 565 such lines, 113 groups of a readiness dry run
for 100000000 shannons. They came from a readiness loop that never succeeds on
the dead channel, most likely on that reloaded page, and the app now never starts it.

Reserve two ready channels and two open offers on the challenge the catalogue
features (the first stock challenge with an open offer) for the interrupted
stage: the idle path pays its fresh offer over one channel, while the closed
path uses one channel in the reopened profile and one in the new browser
context, and its first offer is withdrawn, so the new context needs a second
open offer on the same challenge. An open offer on the other stock challenge
lets the gate show Pay stays disabled in the closed browser. The gate requires
at least two ready pool channels and two open offers on the featured challenge
before the interrupted row starts. Ordinary purchases need one ready
channel and one open stock offer per attempt. The app defaults to three handoff
attempts per client per hour. Use a fresh handoff window and keep other traffic
off the scratch inventory so that pool and offer deltas are attributable to the
gate. `GATE_PURCHASES` accepts 0 to 6 ordinary attempts (default 3). Counts
above three require a scratch deployment with a matching handoff limit. The
gate does no automatic retries of failed purchases.

The runner writes `gate-report.json` and `gate-report.txt` in the current
directory. Set `GATE_REPORT` to change the output prefix. A failed session or
inventory assertion makes the command exit nonzero. The workflow summary
shows the table and the artifact contains the JSON report.

For the [state D rehearsal](states.md#d-app-down), select `mode=states` and
`expect_state=D`. Supply `fallback_video_url` and `verifier_url` as direct
HTTPS links on the independent host. Check playback and verification separately.
