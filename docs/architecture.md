# AgentLink implementation

AgentLink is one per-user installation that exposes configured agents through
standard ACP. The first release uses on-demand local subprocesses, not a daemon.
An application selects a profile in its launch arguments. It supplies its own
ACP client, so no AgentLink SDK or custom RPC contract is required.

## Runtime path

`ACP client -> agentlink acp PROFILE -> resolved bridge/native ACP executable`

The launcher reads the profile and, for managed profiles, the active shared
bridge record. It creates a lease before starting the bridge. Launch arguments
are arrays; there is no shell interpretation. The caller's working directory
and standard ACP session parameters are preserved.
The ACP command does not import management, installer, archive, discovery or
legacy client modules. External launches outside the managed store need no
lease lock or filesystem writes. External profiles that explicitly point into
the managed store still acquire leases so pruning cannot remove running files.
On Windows, installation-key casing is normalized for both saved references and
leases. Reference tracking recognizes explicit absolute executable/argument paths;
use a managed bridge reference for ownership through aliases or embedded arguments.

The wire layer validates newline-delimited UTF-8 JSON-RPC and bounds individual
frames. It preserves messages rather than maintaining a list of supported ACP
methods. Backpressure follows Node streams. It does not initialize or create a
session on the application's behalf, approve tools, retry a prompt, or record
conversation content.

One exception to byte-preserving forwarding is an initialize response containing
terminal authentication methods. Their argv receives an AgentLink marker so a
client's subsequent standard interactive relaunch is recognized even if the
upstream method only supplies environment variables. The launcher strips that
marker and appends the original arguments to the original bridge invocation.
Only the affected argument spans are rewritten. Large numeric IDs, numeric
extensions, unrelated fields and whitespace retain their original JSON bytes.

On each new session the gateway reads the profile's optional model and effort
defaults. With pins present, it waits for the bridge's session options and
uses standard ACP setters to apply the model, then the effort advertised for
that model. It returns the confirmed options to the client before the first
prompt. A rejected or unconfirmed choice fails that session creation. Future
sessions on the same connection read later edits. Existing sessions, resume
operations and explicit client setters pass through. The connection keeps
its original bridge lease throughout.

If the gateway cannot prepare a creation, for example because the profile
file is unreadable at that moment, it answers that request with JSON-RPC
error `-32603` and the AgentLink or OS code in `data.code`. The request is
not forwarded to the bridge, and the reason is also written to stderr. The
connection and its other sessions continue.

Each configured creation keeps its own outstanding request ID. The gateway
reuses that ID upstream after the bridge's creation response and holds the
downstream response until configuration finishes. It replaces only the JSON
span for the options. Session notifications received during this exchange
follow the creation reply. Intermediate configuration notifications are
superseded by the setter's complete option list. Pending setup and buffered
notifications have per-connection limits.

The connection owns one bridge process. When the client closes stdin, the
gateway forwards EOF and allows up to five seconds for the bridge to finish
and report its own exit status. If the bridge is still running, the gateway
stops its process tree where the host supports it. Existing ACP sessions
stay with that process when profiles or installations change.
Normal shutdown drains queued responses even for slow readers. Explicit
termination cancels both pumps and interrupts a blocked output drain, allowing
the connection to release its installation lease.

## Session history

An ACP v1 client opts in by sending `{"version":1}` under
`initialize.params.clientCapabilities._meta["agentlink.dev/session-history"]`.
The same key on `result.agentCapabilities._meta` returns the version and a
`strategy` of `ephemeral`, `archive-on-close` or `provider-managed`.

On an individual `session/new`, put `{"mode":"prefer-ephemeral"}` or
`{"mode":"require-ephemeral"}` under `params._meta["agentlink.dev/session-history"]`.
Omitting the key selects the provider's usual behavior. Each managed creation
returns `{"status":"..."}` under that key on `result._meta`. Check this actual
status before sending a prompt. Strict requests to a provider without native
non-saving support fail before session creation with
`error.data.code="SESSION_HISTORY_UNSUPPORTED"`. A Codex adapter that advertises
native support must also acknowledge it for the new thread. Missing or negative
acknowledgement fails creation with `SESSION_HISTORY_UNCONFIRMED`.

### Inspecting an installed transport

`add`, `inspect`, `check` and `refresh` expose `verification.sessionHistory` in
their JSON output. A stock Codex profile can produce the following result.

~~~json
{ "acpV1Strategy": "archive-on-close", "codexExecEphemeral": "advertised" }
~~~

`acpV1Strategy` describes the gateway's history policy for an ACP v1 client
using the opt-in above. It can also be `unknown` when the v1 handshake could
not be verified. A client still negotiates on its own connection and checks
the result of each requested creation.

For a bridge identifying itself as Codex ACP, `codexExecEphemeral` reports
whether its Codex executable lists `--ephemeral` in `exec --help`. AgentLink
checks the executable selected by `CODEX_PATH`, or the adapter's bundled CLI
via `codex-acp cli exec --help`. Values are `advertised`, `not-advertised`
and `unknown`. A failed command or unrecognized help format yields `unknown`.
Other agents omit this field. Direct CLI help never enables an ACP policy.

`inspect` and `check` return live observations. `add` and `refresh` save
them for offline reads with `show` or `list --json`. Older profiles and
profiles saved with `--skip-check` may lack this snapshot.

### Provider behavior

| Provider behavior | Creation status | Behavior at close |
| --- | --- | --- |
| Published Claude ACP releases from 0.109.0 through 0.112.0 | `ephemeral` | The gateway sets `_meta.claudeCode.options.persistSession=false` at creation. |
| Codex ACP with the versioned native extension | `ephemeral` | The adapter confirms the app-server started a non-saving thread. |
| Published Codex ACP releases from 2.7.0 through 2.12.0 | `archive-on-close` | The thread is persistent until archived. A successful archive removes it from active history and retains it in the provider's archive. |
| Antigravity and other bridges without qualified support | `provider-managed` | The provider controls storage and sidebar visibility. |

Use standard `session/close` when finished with an owned session. A successful
close reports `ephemeral`, `archived`, `provider-managed` or `unconfirmed` in
the result metadata. Upstream close errors reach the client. An archive error
or timeout produces `unconfirmed`. When the connection ends, the gateway makes
one bounded retry for a failed explicit archive. Sessions remain usable across prompts.
The legacy Codex path sets a fixed title before the first prompt when supported,
so an accepted title suppresses the adapter's automatic title generation.
When AIR session indexing is active, only its explicit archive operation is
eligible. The gateway takes cleanup IDs from managed creations on its own
connection. On disconnect it gives pending client close or removal requests
time to finish. A confirmed client removal completes cleanup. A refused
close can still be followed by an owned archive. Disconnect cleanup is bounded. Process death
or a failed bridge can leave a persistent thread in active history.

The gateway keeps ownership in memory. It records no transcript or list of
provider chats. Non-saving describes local provider conversation history.
Provider-side billing, data retention and the client's own records are separate.

## Management path

Profiles live in `profiles/NAME.json`. They contain a launch definition and
discovery metadata. A managed profile additionally references a bridge ID; the
saved executable snapshot is not used as its active version pointer.

Bridge records live in `bridges/ID.json`. Each contains a selected version, an
installation key and launch metadata. AgentLink does not modify installations
after publication; their owning OS user still can. They are keyed by distribution, exact version, source and platform
(plus Node module ABI for npm packages).

Two bridge IDs using the same installation identity reuse the same files.
Different profiles referencing one bridge ID receive its next central update.
Separate bridge IDs can deliberately pin different versions.

Installations are not activated until the installer finishes, the actual package
identity is checked where available, ACP initialization succeeds, and existing
dependent profile configurations pass initialization. The active record is
replaced atomically. A failed candidate never replaces that pointer.
Combined profile/bridge changes validate discovery options up front and
prepare the installation before publication. Under the lease lock, the profile
is saved and the bridge record is published; a publication error restores the
previous profile (or removes a newly added one). If rollback itself fails, the
command reports `ROLLBACK_FAILED` for manual recovery. This is recovery from
ordinary operation failures, not a power-loss-safe multi-file transaction.
An abrupt process death can leave the publication lock for explicit recovery.

Management mutations are serialized separately from short lease operations.
Installing a bridge therefore does not block established connections or the
startup of already configured agents. Pruning runs under both locks, retains
active installations, externally referenced paths and live leases, and deletes
only checked descendants of the managed installation directory.
Profile and bridge metadata are flushed before publication. A live-process
lease is atomically written without a durability flush: it does not need to
survive a machine restart when its owning process cannot survive either.
On Windows, atomic replacement retries file-sharing conflicts up to five times
with at most 750 ms of retry delay. A persistent failure leaves the old file in
place and reports the error; replacement never deletes the destination first.
Lock acquisition and cleanup also retry short-lived Windows sharing errors.
An acquisition respects the remaining lock deadline and cancellation. A
persistent access error reports its original operating system code.

No automatic deletion of previous versions occurs during an update. Users can
prune after sessions finish and optionally clear the download cache. External
installations remain user-owned.

## Discovery

Known recipes are shortcuts, not a supported-vendor boundary. An unknown agent
can be configured through bounded help parsing or explicit launch metadata and
saved locally without changing source code.

Default help probes are `--help` and `-h`. Alternative help commands and nested
ACP commands are followed when advertised in command/option rows. An explicit
help argument array handles other conventions. Help is treated as data, never
as executable shell instructions or installation authority.

Discovery and connection checks open no sessions. AgentLink offers the v2
draft using `info` and `capabilities`, then reads the response
fields for the negotiated version (`agentInfo`/`agentCapabilities` in v1,
`info`/`capabilities` in v2). A v2 reply, or a Codex reply to that initial
offer, gets a separate v1 initialization with the history opt-in. The primary
verification retains its negotiated protocol, capabilities and authentication
metadata even if this optional v1 check fails. A gateway connection uses the
caller's handshake and performs no help scans. Setup verification does not
verify model access, permissions enforcement, or complete task behavior. Model
listing uses read-only `session/options` when offered. Inspection that needs
live setters, or operates on a peer without that method, opens a fresh session
with the available non-saving or owned archive strategy and never sends a prompt.
Temporary probe directory cleanup retries transient Windows filesystem contention
for a bounded period; a persistent cleanup failure is still reported.

Refresh retains explicit manual arguments and resolved managed bridge arguments.
It rediscovers help/known external launches only. A failed exact refresh preserves
the profile instead of dropping its options and activating a different launch.

## Modules

| File | Responsibility |
|---|---|
| `cli.mjs`, `runtime.mjs` | Small ACP launch entry, saved records and live-process leases |
| `management-cli.mjs`, `doctor.mjs` | Management commands and read-only local diagnostics |
| `gateway.mjs`, `wire.mjs`, `terminal-auth.mjs`, `json-spans.mjs` | ACP forwarding, framing, backpressure and lossless JSON edits |
| `session-defaults.mjs`, `session-options.mjs` | Per-session defaults and bridge-advertised model and effort choices |
| `session-history.mjs` | Per-creation native history settings and connection-owned archive cleanup |
| `profiles.mjs`, `storage.mjs` | User profiles, atomic records and operation locks |
| `bridges.mjs`, `artifacts.mjs` | Selected distributions, shared installations, integrity and bounded extraction |
| `discovery.mjs`, `probe.mjs` | Help/metadata matching, initialization checks and explicit option inspection |
| `process.mjs`, `child-process.mjs` | Executable resolution, bounded probes/installers and shared process cleanup |
| `providers.mjs` | Small documented launch/install recipes |
| `index.mjs` | Management coordination and compatibility library exports |
| `client.mjs` | Original optional ACP v1 text client; not the gateway protocol engine |

## Validation boundaries

Tests run independent ACP callers against fake agents, install locally created
artifacts, and exercise updates and failures without vendor accounts.
Windows is the execution host for this implementation pass. Python fixture
installation is optional on hosts without Python. Linux/macOS remain unqualified;
the [live qualification report](acp-qualification.md) records the tested vendor
behavior and its limits separately from the offline suite.

Windows process-tree cleanup uses taskkill while the owned bridge is alive.
The ACP client allows at least five seconds for Windows to run taskkill, then waits for the child's configured exit grace. A failure to confirm termination is reported to the caller.
Native Job Object containment is not implemented, so descendants orphaned by a
previously exited parent are a known limitation. Process ownership is not a
sandbox. Abrupt process death may leave a lock or lease; stale locks produce a
diagnostic. Doctor reports a lease whose process has exited as a note, and
pruning removes it. A lease whose process ID exists but cannot be signalled
(for example after the ID was reused by a protected process) counts as
running and is kept. A management probe, help command or installer retains
its result if process cleanup fails. A warning on stderr identifies the PID.
Very deep Python virtual environments can exceed Windows launcher limits.
Installation detects an interpreter path of 260 or more characters before
running venv/pip and requests a shorter store. No path virtualization layer,
extra service or native dependency is added.

Relevant specifications:

- [ACP stdio transport](https://agentclientprotocol.com/protocol/v1/transports)
- [Initialization and capabilities](https://agentclientprotocol.com/protocol/v1/initialization)
- [Terminal authentication](https://agentclientprotocol.com/protocol/v1/authentication)
- [Registry distribution format](https://github.com/agentclientprotocol/registry/blob/main/FORMAT.md)
