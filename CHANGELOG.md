# Changelog

## 0.3.0-beta.7 — 2026-12-01

- A leftover connection lease whose process ID now belongs to a protected
  process no longer makes `agentlink doctor` report an error or stops
  `agentlink bridge prune`. Such a lease counts as still running.

## 0.3.0-beta.6 — 2026-11-30

- Clear earlier profile login failures when interactive or ACP sign-in finishes, including failures reported while the user was signing in.
- The ACP client gives Windows time to terminate its owned process tree before applying the child's configured exit grace.

- Native Antigravity Google profiles now report login using `agy models` and can
  open the profile's terminal Google sign-in with `agentlink login <profile>`.
  Network failures and catalogues that can be served offline leave login unverified.
- `agentlink status` now checks every saved bridge and shows one row per profile
  with its connection, login health, and any recovery action. The JSON array
  includes the current connection and verdict. The single-profile login query
  stays lightweight for applications.
- Add `agentlink status [profile]` for provider login and `agentlink login <profile>`
  for interactive Claude and Codex sign-in. Status reports locally present credentials,
  a login requirement, or unknown. A recorded ACP authentication rejection remains visible
  in status, check, refresh and doctor until a successful login or prompt for that profile.
  Doctor also checks supported vendor login commands. Use `--local-only` for file inspection.

## 0.3.0-beta.5 — 2026-11-25

- ACP v1 apps can request a temporary provider chat per new session. AgentLink
  reports whether the bridge supports native non-saving sessions, archives an
  owned Codex session at close, or leaves history under provider control.
- Setup, check and refresh report the installed ACP v1 session history strategy.
  Codex profiles also report whether their direct CLI advertises `exec --ephemeral`.
- A client can send a close or archive request and finish writing immediately.
  The gateway waits briefly for the reply and avoids issuing a duplicate archive.
- Model listing uses read-only session options when the bridge advertises them.
  Model and effort validation requests a temporary session when it needs one.
- Reorganize the README around connecting a first app, sharing model defaults,
  and updating a bridge across projects.

## 0.3.0-beta.4 — 2026-11-21

- Allow bridges up to five seconds to exit after the client closes stdin.
  This fixes a spurious exit code of 1 during normal Codex shutdown on Windows.
- Fix a beta.3 regression: an unreadable profile file at `session/new` ended
  the whole connection, including for profiles without saved defaults. That
  request now receives JSON-RPC error `-32603` and other sessions continue.
  Exceeding the limit of pending session creations is handled the same way.
- Engineering work records are now kept locally and are no longer part of
  the repository.
- Management commands preserve their result when process cleanup times out
  and report the owned PID on stderr. Windows tree termination allows a slow
  `taskkill` to finish.
- `agentlink doctor` reports a lease whose owner exited as a note.
  `agentlink bridge prune` removes the abandoned lease.

## 0.3.0-beta.3 — 2026-11-19

- Inspect model and effort choices from an existing ACP profile and save
  shared defaults. New sessions inherit edits across projects, including
  sessions created on an open gateway connection.
- Retry transient Windows sharing errors when acquiring and releasing operation
  locks. A persistent denial retains the operating system error.

## 0.3.0-beta.2 — 2026-11-11

- Retry transient Windows file-sharing conflicts during atomic profile and
  bridge metadata replacement, including profile rollback. Persistent failures
  preserve the old file and remain errors. No runtime dependency is added.

## 0.3.0-beta.1 — 2026-11-09

- Prepare the first public beta as `@prplkane/agentlink`, retaining zero runtime
  dependencies and the existing standard ACP boundary.

- Preserve Windows external references and active leases when an installation
  path uses different letter casing; pruning uses the same reference resolver.
- Include live qualification in the package and clarify runtime lease writes,
  custom home placement and source-only development links.

- Fix v2 discovery to use its actual initialization fields and retain v1 downgrade
  metadata. Update the independent check example and protocol fixtures.
- Keep explicit and managed launch arguments during refresh, and retry transient
  Windows probe-directory cleanup failures without masking a completed probe.
- Recognize native Antigravity `agy acp` and record live Roundtable qualification
  for Codex, Claude, agy and an offline small-agent mimic, including remaining limits.

- Add an explicit offline Roundtable integration check using managed fake bridges,
  full reviews through standard ACP, central updates, cancellation and usage limits.
  Document the Roundtable ACP client setup; AgentLink's runtime is unchanged.

- Establish a private repository, Apache-2.0 licensing, contribution guidance
  and a compact cross-agent engineering ledger.
- Adapt reusable working, testing and review practices from Roundtable and
  Career Hub, with a document-by-document selection record.
- Add repository checks and maintenance configuration.

## 0.2.1 — 2026-11-05

- Fix failed profile/bridge publication, blocked-output cancellation and archive
  extraction accounting.
- Reduce connection startup work, preserve terminal-auth JSON values and add
  read-only doctor diagnostics.
- Validate with 92 offline tests on Windows/Node 24 and an installed-package check.

## 0.2.0 — 2026-11-04

- Add the standard ACP gateway, centrally managed bridges, local discovery,
  explicit updates and live-installation leases.
- Retain the original text-only ACP v1 library for compatibility.
