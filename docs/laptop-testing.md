# AgentLink setup and troubleshooting

Install the public beta with Node.js 22 or newer and npm. AgentLink ships with zero
npm runtime dependencies. Agents and bridges have their own prerequisites. When moving
to a new machine, configure local executable paths for any externally installed agents.

## Install once

~~~sh
npm install -g @prplkane/agentlink@beta
agentlink --version
agentlink --help
agentlink where
agentlink doctor
~~~

Compare `agentlink --version` with `npm view @prplkane/agentlink@beta version`.
Managed bridges install when you add the corresponding provider.

## Configure the agents you have

For an installed native ACP agent:

~~~sh
agentlink add kimi --command kimi
~~~

For centrally managed Codex and Claude bridges:

~~~sh
agentlink add codex --provider codex
agentlink add claude --provider claude
~~~

These commands download only the selected upstream bridges and their
dependencies, then check initialization. Complete vendor sign-in separately,
or through a compatible client's standard ACP authentication flow.

To retain control of an already installed bridge:

~~~sh
agentlink add codex-external --provider codex --external
~~~

For another executable:

~~~sh
agentlink inspect --command your-agent
agentlink add personal --command your-agent
~~~

If help discovery is inconclusive, supply the documented help invocation with
`--help-args` or exact ACP launch arguments with `--acp-args`. Supply argument
arrays as quoted JSON. A bridge that has no ACP launch mode cannot be created
merely by changing its flags.

For a known existing distribution outside the built-in recipes, use
`agentlink add NAME --manifest PATH-OR-URL` with an individual ACP registry entry.
Only use a distribution you intend to install and execute.

## Custom bridges and offline installs

To share a specific bridge version, install it under a bridge ID, then point one or
more profiles at that ID. Replace `PACKAGE_NAME` and `VERSION` with a published npm
package and version.

```sh
agentlink bridge install review-bridge --package PACKAGE_NAME --version VERSION
agentlink add review --bridge review-bridge
agentlink bridge show review-bridge
```

An ACP registry entry can supply an npm package (`npx`), a native artifact (`binary`),
or a Python package (`uvx`). Python installs use a shared virtual environment and
require Python with venv and pip. Use `--bin` to select an executable from a package.
For an offline install, supply a local tarball or wheel with `--source`, or use the
package manager's cache. Set `--offline` to disable registry downloads by AgentLink.
Third-party install hooks and agent processes run with the current user's permissions.

Native artifacts can be raw executables, ZIP files, or tar.gz archives. The default
limits are 256 MiB per download, 512 MiB of extracted data, and 10,000 entries.
For other installer formats, use an externally installed executable.

Use `agentlink bridge update review-bridge --version VERSION` to switch versions.
Once sessions finish, `agentlink bridge prune` removes unused installations.
Add `--cache` to clear the package cache as well.

## Check the standard ACP connection

~~~sh
agentlink check kimi --json
agentlink check codex --json
agentlink check claude --json
agentlink config codex
~~~

Save diagnostics for failed checks. `initialize-passed` is an initialization
result, not proof that a logged-in agent can complete a task.

Copy the ordinary executable and argument fields from `agentlink config NAME`
into your ACP client's launch configuration. On Windows this selects Node
directly and avoids requiring the client to execute a `.cmd` shell shim.

With the source checkout, this independent ACP example performs initialization
through the actual gateway:

~~~sh
node examples/acp-check.mjs codex
~~~

It sends no coding task and does not authenticate automatically. Vendor startup
itself may access the network.

## Verify your actual workflow

In your chosen ACP application, test one small task with each agent, then:

1. Open two projects and use the same saved agent name in each.
2. Confirm streamed responses, the intended working directory and permission
   requests reach the requesting project.
3. Cancel a task; confirm the cancellation and subsequent connection work.
4. Use different configured agents simultaneously.
5. Run an explicit bridge update or select a known version. Confirm new
   connections use it while an existing session can finish on the old version.
6. End those sessions, then run `agentlink bridge prune` to remove unused versions.

## Roundtable integration

The [2026-11-09 qualification](acp-qualification.md) includes live results for
Codex, Claude and agy, plus a deterministic small-agent mimic. The installed
Roundtable must contain the ACP integration; a direct-CLI-only release will not
offer AgentLink seats. Use the updated integration checkout for the test below.

Use a Roundtable checkout containing `src/adapters/acp.js`. Its new **AgentLink
(ACP)** choice connects seats and the chairman to saved profiles. Existing direct
CLI choices remain available. No AgentLink SDK is imported into Roundtable.

Before testing vendors, this command from the AgentLink checkout runs a full
offline review through the actual Roundtable server and AgentLink gateway:

~~~sh
node scripts/test-roundtable.mjs /absolute/path/to/roundtable
~~~

It creates temporary profiles and managed fake bridges, verifies two discussion
rounds and a ready chairman verdict, updates a bridge centrally, then checks
cancellation and missing-usage behavior. It also packs the current AgentLink checkout
and installs it offline under a temporary npm prefix. A Roundtable seat must find
that installation on the search path and receive its selected profile's reply.
On Windows this exercises the ordinary `Path` spelling with the launcher override unset.
The integration script is developer tooling and is not included in the npm package.

For real agents on the other laptop:

1. Configure/check profiles with the commands above and complete vendor sign-in.
2. Start the updated Roundtable. If AgentLink is not globally installed, set
   `ROUNDTABLE_AGENTLINK_CLI` to its absolute `src/cli.mjs` path in the shell that
   starts Roundtable. Set `AGENTLINK_HOME` there only when using a custom shared store.
3. Choose **AgentLink (ACP)** for two seats and the chairman. Enter the saved
   profile names, leave Model/effort at default and use stateless memory.
4. Use trusted profiles configured to disable their own tools. Roundtable denies
   client tools and stops reported activity, but ACP cannot sandbox an agent's
   built-in tools or suppress all customization. The profile controls its billing.
5. Run a small review and wait for the chairman verdict. Verify cancellation,
   then explicitly update a bridge and run another review with the same profile names.

This client currently supports ACP v1 text reviews, fresh sessions and optional
advertised model selection. It does not offer session resume, web research or
automatic login through ACP. Optional end-turn token usage is not guaranteed;
when a bridge omits it, Roundtable's seat cap stops further calls for that seat.
That may prevent critique rounds even though initialization succeeds. The chairman
can still summarize usable replies. Report this as a vendor qualification gap,
not a successful full review. AgentLink forwards the bridge's capabilities unchanged.

Use a recent `agy acp` for Antigravity (`--provider antigravity`), not a prompt/CLI
output shim. [Google documents native ACP](https://antigravity.google/docs/cli/acp/),
while its [FAQ](https://antigravity.google/docs/faq) separately restricts third-party
wrappers under consumer plans. Protocol compatibility does not settle that policy.
The live qualification obtained the user's explicit terms/isolation acknowledgment.

Reasoning effort is inherited from the profile/vendor configuration. A small model
can still inherit a high effort setting: the qualification observed Codex `max`
during session setup and its chairman timed out at the test's 60-second limit.
The requested rerun used a separate temporary profile with
`model_reasoning_effort: "low"` in the Codex bridge's existing `CODEX_CONFIG` JSON;
the same model then completed chairman synthesis in 12.2 seconds. No AgentLink
runtime change was needed. Bridge defaults are provider-specific; merge the
setting with the profile's existing configuration rather than discarding it.

Since `0.3.0-beta.3`, `agentlink defaults PROFILE --effort ID` saves the same
choice on the profile and checks it against the bridge's advertised levels.
Prefer it for new setups; the environment route above still works.
Choose a suitable profile default and a realistic per-call deadline before a live
review; do not automatically retry a timed-out verdict. Unknown usage remains unknown.

## Useful diagnostics

~~~sh
agentlink show codex
agentlink bridge show codex
agentlink list --json
agentlink check codex --timeout 15000 --json
agentlink doctor --json
~~~

Report the OS, Node version, bridge package/version, initialization result, exact
operation that failed and its stderr. Remove credentials, prompts and private
paths before sharing diagnostics.

`doctor` checks local files and asks supported vendor CLIs for their login status. The check opens no agent session and sends no prompt. `doctor --local-only` reads files and recorded login failures without running a vendor CLI. For `PYTHON_PATH_TOO_LONG` on Windows, choose
a shorter absolute `AGENTLINK_HOME` or `--home` before configuring a managed
Python bridge. Profiles and installations belong to that selected home.

No live vendor results are claimed by the offline suite. This laptop pass is
where account access, vendor-specific features and actual task behavior are
verified.
