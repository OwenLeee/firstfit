# 0005. Dentist answers through a magic link

## Status

Accepted

## Context

The dentist who gets a clearance question is usually at the chair, often on a phone, and has no account with the lab. The answer has to come back in minutes, before the patient leaves. Asking the dentist to sign up or sign in would lose most answers. The page still must not let a stranger read or change other cases.

## Decision

- **One link per sent request.** When a request is sent, `issueToken` (`apps/api/src/decisions/magic-link.ts`) makes a token of 32 random bytes, base64url-encoded. The database stores only its SHA-256 (`Decision.tokenHash`, unique) and an expiry 24 hours later. The raw token appears only in the link `/d/<token>`.
- **The token opens one decision.** `DentistService` (`apps/api/src/dentist/dentist.service.ts`) looks the decision up by the token's hash and returns that decision, its message and the measurement of the QC run the dentist was asked about, with presigned URLs for the heatmap and the opposing arch. Nothing else of the case or the lab is read into the response. An unknown token and a replaced one get the same 404, so the response does not say whether a case exists.
- **Single use for deciding.** `POST /d/:token/decision` runs under the case lock. It checks, in order, that the token is still the decision's token, that it has not expired (410), and that the decision is still `SENT`. A second answer gets 409 with the answer already recorded. The choice must be one of the options the message offered. The answer sets `tokenConsumedAt`. The page can still be viewed until the link expires and then shows the recorded answer.
- **The lab can replace a link.** `POST /cases/:id/decision-request/link` issues a new token for the request that is out; the old one stops working. A link already past its expiry is not renewed: the sweep moves that case to `FOLLOW_UP` and marks the request `EXPIRED`.
- **Who answered is declared, not proven.** The page asks whether the dentist or an assistant is answering. It is stored as `decidedBy` (`DENTIST` or `ASSISTANT`) and in the event's `actor`.

## Consequences

- A leaked link lets its holder see that one request and answer it once, for at most 24 hours. Nothing else is reachable with it.
- A database dump does not contain usable links, only their hashes.
- `decidedBy` records what the person on the page said. The app cannot tell a dentist from an assistant, or from anyone else who has the link. It is a record of the claim, not an identity.
- Links are shown in the lab UI for the technician to pass on; they are not emailed. A request sent automatically by a policy keeps no raw token, so it has no link until the lab issues one. Both are listed in [Limits](../limits.md).

## Alternatives considered

- **Dentist accounts with a password.** Proper identity, but a sign-up step at the chair. It is the right step once dentists use the page often.
- **A one-time code sent by text message.** Better proof of who answered, but it needs a phone number on file and a messaging provider, and adds a step.
- **Storing the token itself.** It would let the lab show the same link again, but a database leak would expose every live link.
