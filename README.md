# feature-artifacts

A Claude Code skill that reads a feature's code and requirements and creates:

- API documentation, one file per module
- A frontend guide: what to send, what comes back, how to show it and what to do on each error, with pictures of the design if you have them
- An ordered API test round
- A Postman collection and environment, with every query param and body field explained: type, allowed values, default and when it is required
- A requirements traceability matrix (Markdown and CSV), linking each requirement to its endpoint, code, tests and result

The frontend guide, test round, collection and matrix are generated from one definition file, so they always agree. A checker reports untested requirements and endpoints, weak tests, undocumented endpoints and code references that do not exist.

It works with any HTTP API, whatever the language or framework.

## Requirements

- Claude Code
- Node.js 18 or later
- Newman, only to run the collection from the command line

## Install as a plugin

In Claude Code:

```text
/plugin marketplace add hosametm/feature-artifacts
/plugin install feature-artifacts@feature-artifacts
```

## Install by copying

Copy `skills/feature-artifacts` into `~/.claude/skills/` for yourself, or into `.claude/skills/` in a project to share it with everyone who uses that project.

## Use

Ask Claude in your own words, and say where the requirements are:

```text
Make the feature artifacts for the contracts API, prefix SP5. The stories are in docs/stories.md
```

The files are written to `docs/<PREFIX>-artifacts/` unless you choose another folder.

## Use the script directly

```bash
node skills/feature-artifacts/scripts/artifacts.mjs check  SP5.artifacts.json
node skills/feature-artifacts/scripts/artifacts.mjs build  SP5.artifacts.json
node skills/feature-artifacts/scripts/artifacts.mjs import SP5.artifacts.json report.json
```

The definition format is described in [definition-format.md](skills/feature-artifacts/references/definition-format.md).

## Keeping tokens safe

Tokens are entered in Postman and never stored in the generated files. Raw Newman reports do contain tokens: do not commit them, and delete them after importing.

## License

[MIT](LICENSE)
