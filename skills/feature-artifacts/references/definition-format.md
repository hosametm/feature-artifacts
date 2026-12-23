# `<PREFIX>.artifacts.json` format

```json
{
  "prefix": "SP5",
  "title": "Vendor contracts",
  "scope": "Create, approve and list vendor contracts. Email sending is excluded.",
  "codeRoot": "../..",
  "apiDocs": ["CONTRACT_API.md"],
  "headers": { "Accept-Language": "en" },
  "roles": [
    { "key": "AUTHOR_TOKEN", "description": "User with Create Contracts" },
    { "key": "NO_ACCESS_TOKEN", "description": "Signed-in user without contract permissions" }
  ],
  "variables": [
    { "key": "VENDOR_ID", "description": "Active vendor", "keep": true },
    { "key": "PNG_BASE64", "description": "Small valid PNG", "value": "iVBORw0..." }
  ],
  "requirements": [
    {
      "id": "US12-AC1",
      "story": "Create contract",
      "text": "Contract code must be unique",
      "source": "US-12",
      "status": "implemented",
      "code": ["app/Http/Requests/StoreContractRequest.php:24"],
      "autoTests": ["tests/Feature/ContractTest.php::test_code_is_unique"]
    },
    {
      "id": "US12-AC2",
      "story": "Create contract",
      "text": "The owner is notified by email",
      "source": "US-12",
      "status": "missing",
      "note": "No notification is sent anywhere in the create flow."
    }
  ],
  "endpoints": [
    { "method": "POST", "path": "/api/contracts", "permission": "Create Contracts", "handler": "app/Http/Controllers/ContractController.php:31" },
    { "method": "GET", "path": "/api/vendors", "auth": true, "external": true }
  ],
  "flows": [
    {
      "name": "00 - Setup",
      "tests": [
        { "id": "SETUP-01", "title": "Get vendors", "setup": true, "method": "GET", "path": "/api/vendors", "token": "AUTHOR_TOKEN",
          "expect": { "status": 200 }, "capture": { "VENDOR_ID": "data[status=active].id" } }
      ]
    },
    {
      "name": "01 - Create contract",
      "stateFlow": "Create -> Draft",
      "tests": [
        { "id": "CON-01", "title": "Create contract", "method": "POST", "path": "/api/contracts", "token": "AUTHOR_TOKEN",
          "covers": ["US12-AC1"],
          "body": { "code": "SP5-{{RUN_ID}}", "vendor_id": "{{num:VENDOR_ID}}" },
          "expect": { "status": 201, "checks": [ { "path": "data.status", "equals": "draft" } ] },
          "capture": { "CONTRACT_A_ID": "data.id" },
          "expected": ["An audit entry is written (check in the database)"] },
        { "id": "CON-02", "title": "Duplicate code is rejected", "method": "POST", "path": "/api/contracts", "token": "AUTHOR_TOKEN",
          "covers": ["US12-AC1"],
          "body": { "code": "SP5-{{RUN_ID}}", "vendor_id": "{{num:VENDOR_ID}}" },
          "expect": { "status": 422, "checks": [ { "path": "errors.code", "exists": true } ] } }
      ]
    }
  ],
  "finalState": [ { "record": "Contract A: SP5-{{RUN_ID}}", "state": "draft" } ],
  "limitations": ["Contracts have no tenant column, so codes are unique across all tenants."]
}
```

## Fields

- Unknown keys are errors, so a misspelled field cannot be ignored.
- **codeRoot**: repository root, relative to this file or absolute. When set, every `code`, `handler` and `autoTests` reference is checked. Set it. Make the reference point at the line that enforces the requirement.
- **headers**: added to every request. `Accept: application/json`, the bearer token and the JSON content type are added already.
- **requirements[].status**: `implemented`, `partial`, `missing` or `out-of-scope`. All but the first need a `note`; the first two need `code`.
- **requirements[].endpoints**: optional `"METHOD /path"` list. Endpoints called by the covering tests are added already.
- **endpoints[].permission**: the role or permission the code enforces; it needs a 403 test. For endpoints open to every signed-in user use `"auth": true` instead, and for public ones neither. One or two 401 tests for the whole round are enough when the endpoints share the same authentication middleware.
- **endpoints[].params**: the query params, read from the validation rules: `[{ "name": "period", "type": "string", "description": "Reporting period.", "values": ["all_time", "custom"], "default": "all_time", "example": "all_time", "required": false }]`. `required` is true, false or a condition such as `"when period is custom"`. Declare them for every endpoint that takes any. Postman then lists all of them, with their rules, on each request of that endpoint; those a test does not send are switched off. A test may only send declared params, and each one must appear as `` `name` `` in the endpoint's section of the API document. An endpoint tested with a query string but without `params` gets a warning.
- **endpoints[].fields**: the body fields, JSON or form, with the same keys as `params`. Write nested fields as `vendor.name` and list items as `items[].price`; a declared parent also covers what is inside it. Put limits such as the maximum length in `description`. Postman lists them in the description of each request, and beside each form field. As with `params`, each one must appear as `` `name` `` in the endpoint's section of the API document. A test that sends an undeclared field gets a warning; declare a field that is accepted but ignored and say so.
- **endpoints[].title**, **purpose**: the name of the call and what the interface uses it for, in one sentence.
- **endpoints[].example**: `{ "query": "?period=this_month", "body": {...}, "response": {...} }`. A real call: `response` is the whole body as the code returns it, with invented values. Leave out `query` or `body` when not used.
- **endpoints[].response**: every field of that example: `[{ "name": "data.items[].price", "type": "number", "nullable": true, "description": "Price without VAT. null = not priced yet." }]`, plus `values` for a fixed list. Say what a field means and what it already includes, so it is not calculated again. The checker compares it with the example both ways.
- **endpoints[].screen**: short rules for showing the data: how to show null and zero, units and rounding, what must not be added or subtracted, when to load it again. Only what the code, story or design says.
- **endpoints[].images** (optional): pictures of the screen, as `[{ "file": "images/orders.png", "alt": "Orders card" }]`. `file` is relative to the package folder and must exist. They appear at the top of the endpoint in `FRONTEND_GUIDE.md`.
- **endpoints[].errors**: `[{ "status": 422, "when": "Code already exists", "error": "errors.code", "show": "Show it under the code field" }]`.
- **endpoints[].external**: the test round calls it but another feature owns it. It needs no documentation here.
- **variables[].secret**: the value is hidden in Postman and must stay empty here.
- **variables[].keep**: the tester may set the value; a capture will not replace it.
- `BASE_URL`, `RUN_ID` (14 digits), `RUN_LETTERS` (6 capital letters) and `TODAY_UTC` exist already. Check them against field limits. When a unique value must come from a small pool, capture a free one in setup.
- **flows[].description**: optional text above the flow's tests.

## Tests

- `path`: starts after the host and includes any prefix such as `/api`. Query strings are allowed.
- `headers`: extra or replacement headers for this test.
- `token`: a role key. Omit it for an anonymous request.
- `body`: JSON. A numeric variable is written `"{{num:VENDOR_ID}}"` and is sent without quotes.
- `form`: multipart instead of `body`: `[{ "key": "title", "value": "x" }, { "key": "file", "file": "sample.pdf" }]`. File paths are relative to the folder where the collection runs.
- `covers`: only the requirements this test would fail for if they broke.
- `setup`: true for steps that only prepare data.
- `capture`: variable name to response path. The test fails if the value is empty.
- `expected`: extra bullets for a person to verify; not checked automatically.
- `script`: extra lines of Postman JavaScript, with `json` and `pick(json, path)` available. Use only when checks cannot express it.
- `sets`: names of variables that `script` saves with `pm.environment.set`, so their order is checked and they are cleared on each run.
- `example`: `{ "status": 201, "body": {...} }`, saved in the collection as an example response.

## Checks

Each check has a `path` and exactly one operator:

| Operator | Passes when |
|---|---|
| `equals` / `notEquals` | The value is (not) this. Strings may contain variables, e.g. `"ITEM-{{CODE_A}}-0001"` |
| `exists` | `true`: the key is present, even if null. `false`: absent |
| `empty` | `true`: absent, null, `""`, `[]` or `{}`. `false`: has a value |
| `contains` | The string, or the JSON text of a list or object, contains this |
| `length` | The list or string has this length |
| `every` | The list is not empty and every item matches, e.g. `{ "status": "active" }` |

Paths: `data.id`, `data.items[0].id`, `data.lookups[domain=Scope].id` (first item where `domain` is `Scope`), or `""` for the whole body. Put a key that itself contains dots in brackets: Laravel returns `name.ar` as one key, so write `errors[name.ar]`. Use `data.items[code=SP5-1]` only with literal values; to find a record by variable, filter in the request or use `contains`.
