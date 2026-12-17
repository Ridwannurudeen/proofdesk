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
send, more than one resend in the purchase record, or a second channel claim.
A payment that finishes before interruption, stays unpaid and buyable, is
released without Fiber reporting `Failed`, is still in flight at 300 s or
remains unresolved fails the release check. The JSON report keeps every sample
as `interruptionLog`.

Closing a tab immediately after a send can leave the browser's payment
wedged. A live run observed this: the reopened node reported `Inflight` with an
offered TLC for the whole 300 s, while the hub never received the payment and
the invoice stayed open. The app then offers "Start over with a fresh offer",
only after the reopened channel has been ready for 120 s while it still offers
a TLC, and only while the hub reports nothing in flight on that channel on two
separate checks a few seconds apart and the payee reports the invoice unpaid.
The fresh offer is then paid over the same channel, which still holds the
stuck TLC; this path is not proven on the live network until this row has
passed. The gate stops waiting once that control appears and presses it at most
twice: a second press is allowed only after the fresh hub or payee answer was
unknown or the page did not abandon (not ready), never after busy or paid, and
each press logs its outcome. It waits within the remaining budget for the fresh
offer and buys it, then polls the old invoice at the payee on a fixed
schedule every 5 s for 45 s, requiring `unpaid` each time. The poll is
judged by its span: at least 45 s of wall clock, at least 6 checks, the last
check within 10 s of the end, and no unknown or error answer. The log records every
status, the old payment's last node status, the offered TLC and the hub answer
at the end. The row passes as `stuck payment released after hub confirmation`
only when the control appeared at least 120 s after readiness with both
confirmations, the press that abandoned logged two fresh `idle` hub answers and
an `unpaid` payee answer, the record ends `abandoned`, no second send or resend
happened for the old payment, no channel was claimed before or after the press
(`handoffsAfterExit` is zero), the page showed a fresh offer, exactly one
payment for a different hash settled over the same buyer channel and opened
its report, the old record stayed abandoned with its hash never sent again
from the page, the old invoice stayed `unpaid` with no unknown or error answer,
the buyer channel is still `ChannelReady`, and the stock paid and open counts
moved by exactly one with one pool claim. A failed fresh purchase fails the row.
The old attempt stays stuck in that browser profile and could in theory still
complete later; if it ever did, the buyer would have paid for two offers and
could not open the first report from this browser. Fiber route-build log lines from the
reopened page's own readiness dry run, logged before the gate first sees that
page's channel ready and only when its readiness record shows a failed dry run
that later succeeded, are set aside and counted like those before Pay.

Reserve one ready channel and one open stock offer per attempt, plus one extra
open stock offer for the interrupted stage: the interrupted attempt and its
fresh offer are two stock offers over one channel. The app defaults to
three handoff attempts per client per hour. Use a fresh handoff window and keep
other traffic off the scratch inventory so that pool and offer deltas are
attributable to the gate. `GATE_PURCHASES` accepts 0–6 ordinary attempts
(default 3). Counts above three require a scratch deployment with a matching
handoff limit. The gate does no automatic retries of failed purchases.

The runner writes `gate-report.json` and `gate-report.txt` in the current
directory. Set `GATE_REPORT` to change the output prefix. A failed session or
inventory assertion makes the command exit nonzero. The workflow summary
shows the table and the artifact contains the JSON report.

For the [state D rehearsal](states.md#d-app-down), select `mode=states` and
`expect_state=D`. Supply `fallback_video_url` and `verifier_url` as direct
HTTPS links on the independent host. Check playback and verification separately.
