---
name: feature-artifacts
description: Create the API artifact package for a feature, story or sprint - API documentation (MODULE_API.md), an ordered API test round, a Postman collection and environment, a frontend integration guide, and a requirements traceability matrix. Use whenever the user asks for feature artifacts, an API test round, a Postman collection for a new feature, a traceability matrix or RTM, acceptance-criteria coverage, or handover docs for QA or frontend after building an API, even if they name only one of these files. Also use to update an existing package after the code changes.
---

# Feature artifacts

Produce one folder that tells QA, frontend and reviewers what a feature does, how to test it, and which requirement each test proves.

| File | Made by |
|---|---|
| `<PREFIX>.artifacts.json` | You. The single definition of requirements, endpoints and tests |
| `<MODULE>_API.md` (one per module) | You, from the code |
| `<PREFIX>.postman_collection.json`, `<PREFIX>.postman_environment.json` | Script |
| `FRONTEND_GUIDE.md` | Script |
| `API_TEST_ROUND.md` | Script |
| `TRACEABILITY_MATRIX.md`, `TRACEABILITY_MATRIX.csv` | Script |
| `<PREFIX>.results.json` | Script, after a test run is imported |

Never hand-edit the script's files. Keeping the same test in a document and in a collection by hand is how the two end up disagreeing about IDs, variables and results.

## 1. Settle the scope

Find these in the request, the branch, the ticket or the repository before asking:

- **Prefix**: sprint or feature ID, such as `SP5`.
- **Requirements**: the stories and acceptance criteria.
- **Code**: the endpoints that belong to the feature. `git diff` against the base branch helps.
- **Output folder**: the user's choice, else `docs/<PREFIX>-artifacts/` in the repository.

If there are no written requirements, derive them from the code, set each `source` to `Derived from code`, and tell the user. A matrix built this way shows test coverage, but it cannot show that the feature matches what was asked for, so ask for the story if they have it.

Use the IDs the source already has (`US12-AC1`, `R4`). If it has none, number them `<PREFIX>-R01` and name the section they came from in `source`. When the source contradicts itself, the latest decision wins; say so in the note.

For a large feature, take the endpoints that create or change data and the reads needed to prove them. List what you left out as `out-of-scope` requirements so it stays visible.

If the folder already exists, read its `.artifacts.json` and update it. Keep existing requirement and test IDs, since defects and reports refer to them; add new IDs rather than renumbering.

## 2. Read the code

For every endpoint, follow the route through middleware, validation, the handler, the service and the response. Record:

- Exact path including its prefix, method, and permission or policy.
- Every field and query param with its type, limits, allowed values and default, and what it changes in the result. Say so when a param is accepted but has no effect.
- The response shape as it is really returned, including any wrapper such as `data`.
- The exact status and error body for each kind of rejection.
- State transitions, side effects, audit entries and notifications.
- Existing automated tests.

Take all of this from the code, not from the story or from habit. Frameworks differ: validation failures are usually 422 in Laravel and 400 in ASP.NET, and a project may override either. When the code and the story disagree, document what the code does and mark the requirement `partial` or `missing` with a note. That finding is often the most useful thing in the package.

Do not change application code as part of this work. Report bugs you find.

## 3. Write the API document

Read `references/api-doc-template.md` and write one `<MODULE>_API.md` per module. When a later story changes an endpoint, edit that endpoint's section in place. Appending a new section per story leaves two contradicting descriptions of the same endpoint.

## 4. Write the definition

Read `references/definition-format.md`, then write `<PREFIX>.artifacts.json`.

The definition is the file to maintain. If you generate a long one with a throwaway script, delete that script afterwards and edit the JSON from then on.

Declare every query param of an endpoint in its `params` and every body field in its `fields`: description, type, allowed values, default, example, and when it is required. Postman shows them on each request, so a frontend developer can see what may be sent without opening the code. Say the same in the API document.

`FRONTEND_GUIDE.md` is for the developer who builds the screen and never opens the backend. It is generated from each endpoint's `title`, `purpose`, `params`, `fields`, `example`, `response`, `screen` and `errors`, so fill them for every endpoint the interface calls. Copy the response from a real one or from the code that builds it, and mark every field that can be null. Read the generated guide once as that developer: everything needed to build the screen must be there, with nothing about tables, classes or queries. If there is a picture of the design, save it in the package folder and list it in the endpoint's `images`: it appears at the top of that endpoint in the guide.

Split each requirement until it is one testable statement: "code is unique" and "code is normalized to uppercase" are two rows. Then design tests as flows in which each step uses IDs captured by earlier ones:

1. **Setup**: lookups and IDs the other flows need.
2. **Main flow per record**: create, read back, act, reach the final state. Use separate records for paths that end differently (approve, reject, draft).
3. **Lists, filters and search**: assert which record comes back, not only that the call worked.
4. **Rejections**: validation limits, duplicates, stale tokens, invalid state transitions, another owner's record, missing permission.

What makes a test worth having:

- A success test asserts the resulting state or data. A bare 200 also passes when the filter is ignored.
- A rejection test asserts one exact status and the error code, field or message. "Any 4xx" also passes on an expired token or a wrong URL.
- After an important rejection, read the record again and assert it did not change.
- For behavior that is required but missing or broken, assert what the requirement says, not what the code does today. The test then fails until the gap is closed. Say so in `expected`.
- Test data carries `{{RUN_ID}}` or `{{RUN_LETTERS}}` so the round can be repeated. Do not delete records at the end unless deletion is part of the feature; list what is left behind in `finalState`.
- Where requests send real SMS, email or payments, say so in `scope` and leave them out unless the user wants them.

Leave every token and secret empty. Never copy one from `.env`, the code or a database.

## 5. Build and check

```bash
node <skill-dir>/scripts/artifacts.mjs check <folder>/<PREFIX>.artifacts.json
node <skill-dir>/scripts/artifacts.mjs build <folder>/<PREFIX>.artifacts.json
```

Errors stop the build: undeclared variables, variables used before they are captured, unknown requirement IDs, code references that do not exist, and endpoints missing from either the document or the definition. Fix all of them.

Warnings are missing coverage or weak tests. Fix those you can. Those that remain are printed in the matrix under Gaps, so do not silence one by linking a test to a requirement it does not prove.

## 6. Run it, when there is somewhere to run it

Run the collection only against a local or test environment the user has named, because it creates records. They set the tokens themselves. With `newman` available:

```bash
newman run <PREFIX>.postman_collection.json -e <private-env>.json -r cli,json --reporter-json-export <temp>/report.json
node <skill-dir>/scripts/artifacts.mjs import <folder>/<PREFIX>.artifacts.json <temp>/report.json
```

The import fills in the result log and the matrix. The raw report contains bearer tokens, so write it to a temporary folder and delete it afterwards. A test edited after its last run shows as `Stale`. To link a defect, add `"defect": "ID"` to that test in `<PREFIX>.results.json` and rebuild.

If it was not run, say so. Never fill in results by hand or describe the tests as passing.

## 7. Report

Tell the user briefly: where the folder is, how many requirements are implemented and tested, the gaps and code-versus-story differences that matter most, and whether the tests were run.
