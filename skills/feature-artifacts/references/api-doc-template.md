# `<MODULE>_API.md` template

Leave out sections that do not apply. The checker reads the endpoint table (method and path in the first two columns) and the `http` blocks, so every endpoint needs both, with its full path.

````markdown
# <Module> API

## Summary

<Who uses it and what they can do. Then the main behavior as short bullets, with requirement IDs: "Codes are unique (US12-AC1).">

## Conventions

<Authentication, required headers, language handling, response wrapper, and the shape of an error response.>

## Endpoints

| Method | Endpoint | Permission | Purpose |
|---|---|---|---|
| `POST` | `/api/contracts` | Create Contracts | Create a contract |

## 1. Create contract

```http
POST /api/contracts
```

Requires `Create Contracts`. Implements US12-AC1, US12-AC2.

| Field | Type | Required | Rules |
|---|---|---|---|

<Example request. Example response copied from the real response shape.>

Behavior:

- <Defaults, normalization, side effects, what is saved together.>

| Status | When | Error |
|---|---|---|
| 422 | Code already exists | `errors.code` |
| 403 | Permission missing | |

## Status transitions

| From | Action | To | Who |
|---|---|---|---|

## Allowed values

## Data changes

<Tables, columns, seeded permissions and lookups, and how they are applied.>

## Assumptions and limitations

<What the code does not do yet, and what it returns instead.>

## Change history

| Date | Story | Change |
|---|---|---|
````

Guidance:

- Use table rows for query parameters too: name, allowed values and rules, default, what it changes, and whether it accepts several values. List the same ones in the definition's `params`, and body fields in its `fields`, with the same names (`items[].price`); the checker compares the two.
- Include messages the interface shows, in each language the API returns.
- Use invented names, phone numbers and IDs in examples, never values from a real database.
- Test results belong in the matrix, not here, where they go out of date.
