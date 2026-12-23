#!/usr/bin/env node
// Builds and cross-checks feature artifacts from one definition file. No dependencies.
//   node artifacts.mjs check  <PREFIX.artifacts.json>
//   node artifacts.mjs build  <PREFIX.artifacts.json>
//   node artifacts.mjs import <PREFIX.artifacts.json> <newman-report.json>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [cmd, specFile, reportFile] = process.argv.slice(2);
if (!['check', 'build', 'import'].includes(cmd) || !specFile || (cmd === 'import' && !reportFile)) {
  console.error('Usage: artifacts.mjs check|build <PREFIX.artifacts.json>\n       artifacts.mjs import <PREFIX.artifacts.json> <newman-report.json>');
  process.exit(2);
}
const dir = path.dirname(path.resolve(specFile));
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const spec = readJson(specFile);
for (const k of ['apiDocs', 'roles', 'variables', 'requirements', 'endpoints', 'flows', 'finalState', 'limitations']) spec[k] ??= [];
for (const f of spec.flows) f.tests ??= [];

const BUILTIN = ['BASE_URL', 'RUN_ID', 'RUN_LETTERS', 'TODAY_UTC'];
for (const t of spec.flows.flatMap(f => f.tests)) if (typeof t.covers === 'string') t.covers = [t.covers];
const tests = spec.flows.flatMap(f => f.tests.map(t => ({ ...t, flow: f.name })));
const errors = [], warnings = [];
const arr = x => x === undefined || x === null ? [] : Array.isArray(x) ? x : [x];
const hash = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const testHash = t => { const { covers, title, flow, expected, ...run } = t; return hash(run).slice(0, 12); };
const statuses = t => arr(t.expect?.status);
const isNegative = t => statuses(t).length > 0 && statuses(t).every(s => s >= 400);
// "{{num:X}}" (as a whole JSON string) becomes an unquoted {{X}} so numeric IDs stay numbers.
const bodyText = t => t.body === undefined ? undefined : JSON.stringify(t.body, null, 2).replace(/"\{\{num:(\w+)\}\}"/g, '{{$1}}');
const varsIn = x => [...new Set([...JSON.stringify(x ?? '').matchAll(/\{\{(?:num:)?(\w+)\}\}/g)].map(m => m[1]))];
const requestVars = t => [...new Set(['BASE_URL', ...arr(t.token), ...varsIn([t.path, t.body, t.form, t.headers])])];
const producedBy = t => [...Object.keys(t.capture ?? {}), ...arr(t.sets)];
const captured = [...new Set(tests.flatMap(producedBy))];
const declared = new Map(spec.variables.map(v => [v.key, v]));

// ---------- route matching ----------
const segs = p => p.split('?')[0].replace(/^\{\{BASE_URL\}\}/, '').replace(/\/+$/, '').split('/').filter(Boolean);
const isParam = s => /^(\{.*\}|:\w+|<.*>)$/.test(s);
const norm = (m, p) => `${m.toUpperCase()} /${segs(p).map(s => isParam(s) ? '{}' : s.toLowerCase()).join('/')}`;
function endpointFor(t) {
  const a = segs(t.path);
  return spec.endpoints
    .filter(e => e.method.toUpperCase() === t.method.toUpperCase())
    .map(e => ({ e, b: segs(e.path) }))
    .filter(({ b }) => b.length === a.length && b.every((s, i) => isParam(s) || s.toLowerCase() === a[i].toLowerCase()))
    .sort((x, y) => y.b.filter(s => !isParam(s)).length - x.b.filter(s => !isParam(s)).length)[0]?.e;
}

// ---------- checks ----------
// A misspelled key would otherwise be ignored and quietly weaken the package.
const KEYS = {
  definition: 'prefix title scope codeRoot apiDocs headers roles variables requirements endpoints flows finalState limitations',
  role: 'key description value', variable: 'key description value secret keep',
  requirement: 'id story text source status code autoTests endpoints note',
  endpoint: 'method path permission auth handler external params fields title purpose response example errors screen images', image: 'file alt', response: 'name type description values nullable', exampleOf: 'query body response', error: 'status when error show', param: 'name type description required values default example', flow: 'name description stateFlow tests',
  test: 'id title setup method path token headers body form covers expect capture sets expected script example', expect: 'status checks',
};
function check() {
  const err = m => errors.push(m), warn = m => warnings.push(m);
  if (!/^[A-Za-z0-9_-]+$/.test(spec.prefix ?? '')) err('prefix is required (letters, digits, - or _)');
  if (!spec.title) err('title is required');
  const dup = (list, what) => list.filter((x, i) => list.indexOf(x) !== i).forEach(x => err(`duplicate ${what}: ${x}`));
  const keys = (kind, o, name) => Object.keys(o).filter(k => !KEYS[kind].split(' ').includes(k)).forEach(k => err(`${name}: unknown key "${k}"`));
  keys('definition', spec, 'definition');
  for (const [kind, xs] of [['role', spec.roles], ['variable', spec.variables], ['requirement', spec.requirements], ['endpoint', spec.endpoints], ['flow', spec.flows]]) xs.forEach(x => keys(kind, x, x.id ?? x.key ?? x.name ?? `${x.method} ${x.path}`));
  for (const e of spec.endpoints) {
    const name = `${e.method} ${e.path}`;
    dup(arr(e.params).map(p => p.name), `param of ${name}`);
    dup(arr(e.fields).map(p => p.name), `field of ${name}`);
    for (const [kind, p] of [...arr(e.params).map(p => ['param', p]), ...arr(e.fields).map(p => ['field', p])]) {
      keys('param', p, `${name} ${kind} ${p.name}`);
      if (!p.name || !p.description) err(`${name}: ${kind} ${p.name ?? '?'} needs a name and a description`);
      for (const v of varsIn(p.example)) if (![...BUILTIN, ...captured, ...spec.variables.map(x => x.key)].includes(v)) err(`${name}: ${kind} ${p.name} example uses undeclared variable {{${v}}}`);
    }
  }
  for (const e of spec.endpoints) {
    const name = `${e.method} ${e.path}`;
    dup(arr(e.response).map(p => p.name), `response field of ${name}`);
    keys('exampleOf', e.example ?? {}, `${name} example`);
    for (const x of arr(e.images)) {
      keys('image', x, `${name} image`);
      if (!x.file || !fs.existsSync(path.join(dir, x.file))) err(`${name}: image not found: ${x.file}`);
    }
    for (const p of arr(e.response)) {
      keys('response', p, `${name} response ${p.name}`);
      if (!p.name || !p.type || !p.description) err(`${name}: response field ${p.name ?? '?'} needs a name, a type and a description`);
    }
    for (const x of arr(e.errors)) { keys('error', x, `${name} error ${x.status}`); if (!Number.isInteger(x.status) || !x.when || !x.show) err(`${name}: each error needs a status, when it happens and what to show`); }
    if (e.external) continue;
    // The example and the described fields must be the same set, or the frontend builds on a field that is not there.
    if (!arr(e.response).length || e.example?.response === undefined) warn(`${name}: no response fields and example, so the frontend guide does not say what comes back`);
    else {
      const shown = leaves(e.example.response, '');
      for (const k of shown) if (!describedBy(e.response, k)) err(`${name}: the example response has ${k}, which "response" does not describe`);
      for (const p of e.response) if (!shown.some(k => k === p.name || describedBy([p], k))) err(`${name}: response field ${p.name} is not in the example response`);
      for (const p of e.response) for (const v of valuesAt(e.example.response, p.name)) if (v === null && !p.nullable) err(`${name}: response field ${p.name} is null in the example but not marked nullable`);
    }
    for (const s of new Set(tests.filter(t => endpointFor(t) === e && isNegative(t)).flatMap(statuses))) if (!arr(e.errors).some(x => x.status === s)) warn(`${name}: a test expects ${s}, but "errors" does not tell the frontend what to do with it`);
  }
  for (const t of spec.flows.flatMap(f => f.tests)) { keys('test', t, t.id); keys('expect', t.expect ?? {}, t.id); }
  const reqIds = new Set(spec.requirements.map(r => r.id));
  dup(spec.requirements.map(r => r.id), 'requirement ID');
  dup(tests.map(t => t.id), 'test ID');
  dup(spec.endpoints.map(e => norm(e.method, e.path)), 'endpoint');
  dup([...spec.variables, ...spec.roles].map(v => v.key), 'variable');

  for (const v of spec.variables) if (v.secret && v.value) err(`variable ${v.key} is secret but has a value; leave it empty`);
  for (const r of spec.roles) if (r.value) err(`role ${r.key} has a token value; leave it empty`);

  const known = new Set([...BUILTIN, ...declared.keys(), ...spec.roles.map(r => r.key)]);
  const roleKeys = new Set(spec.roles.map(r => r.key));
  const available = new Set(known);
  for (const t of tests) {
    if (/\s/.test(t.id ?? ' ')) err(`test ID "${t.id}" is missing or contains spaces`);
    if (t.token && !roleKeys.has(t.token)) err(`${t.id}: token ${t.token} is not declared in roles`);
    if (!statuses(t).length || !statuses(t).every(Number.isInteger)) err(`${t.id}: expect.status must be an exact HTTP status read from the code`);
    if (statuses(t).length > 1) warn(`${t.id}: accepts several statuses (${statuses(t)}); use the one the code returns`);
    for (const c of arr(t.covers)) if (!reqIds.has(c)) err(`${t.id}: covers unknown requirement ${c}`);
    if (!arr(t.covers).length && !t.setup) warn(`${t.id}: covers no requirement (set "setup": true if it only prepares data)`);
    for (const v of [...requestVars(t), ...varsIn(t.expect)]) {
      if (available.has(v)) continue;
      err(captured.includes(v) ? `${t.id}: uses {{${v}}} before any test captures it` : `${t.id}: uses undeclared variable {{${v}}}`);
    }
    producedBy(t).forEach(v => available.add(v));
    if (t.body !== undefined && t.form) err(`${t.id}: has both body and form`);
    const params = arr(endpointFor(t)?.params);
    if (params.length) for (const [k] of queryOf(t)) if (!params.some(p => p.name === k)) err(`${t.id}: query param ${k} is not declared in the endpoint's params`);
    const fields = arr(endpointFor(t)?.fields);
    // A warning, not an error: a test may send an unknown field on purpose to prove it is ignored.
    if (fields.length) for (const k of bodyFields(t)) if (!describedBy(fields, k)) warn(`${t.id}: body field ${k} is not declared in the endpoint's fields`);
    if (!endpointFor(t)) err(`${t.id}: ${t.method} ${t.path} matches no declared endpoint`);
    const proves = arr(t.expect?.checks).length || arr(t.script).length;
    if (!proves && !t.setup && ![204, 401, 403].includes(statuses(t)[0])) {
      warn(isNegative(t) ? `${t.id}: checks only the status, so it passes when rejected for the wrong reason; assert the error code, field or message`
        : `${t.id}: checks only the status; assert the resulting state or data`);
    }
    for (const c of arr(t.expect?.checks)) {
      const ops = Object.keys(c).filter(k => k !== 'path');
      if (c.path === undefined || ops.length !== 1 || !OPS.includes(ops[0])) err(`${t.id}: invalid check ${JSON.stringify(c)}; use path plus one of ${OPS.join(', ')}`);
    }
    if (arr(t.script).length) try { new Function(testScript(t).join('\n')); } catch (e) { err(`${t.id}: script does not parse: ${e.message}`); }
  }

  for (const v of varsIn(spec.finalState)) if (!available.has(v)) err(`finalState uses undeclared variable {{${v}}}`);

  const root = spec.codeRoot ? path.resolve(dir, spec.codeRoot) : null;
  if (root && !fs.existsSync(root)) err(`codeRoot does not exist: ${root}`);
  const refOk = (ref, owner) => {
    if (!root) return;
    const m = ref.match(/^(.*?)(?::(\d+)(?:-\d+)?)?$/);
    const f = path.join(root, m[1]);
    if (!fs.existsSync(f)) err(`${owner}: code reference not found: ${ref}`);
    else if (m[2] && fs.readFileSync(f, 'utf8').split('\n').length < +m[2]) err(`${owner}: line is past the end of the file: ${ref}`);
  };
  for (const r of spec.requirements) {
    if (!['implemented', 'partial', 'missing', 'out-of-scope'].includes(r.status)) err(`${r.id}: status must be implemented, partial, missing or out-of-scope`);
    if (['implemented', 'partial'].includes(r.status) && !arr(r.code).length) err(`${r.id}: ${r.status} needs at least one code reference`);
    if (['partial', 'missing', 'out-of-scope'].includes(r.status) && !r.note) err(`${r.id}: ${r.status} needs a note saying what is absent or why`);
    if (!r.source) warn(`${r.id}: no source (story, ticket or document)`);
    arr(r.code).forEach(c => refOk(c, r.id));
    for (const c of arr(r.autoTests)) {
      const [file, name] = c.split('::'), f = root && path.join(root, file);
      refOk(file, r.id);
      if (name && f && fs.existsSync(f) && !fs.readFileSync(f, 'utf8').includes(name)) err(`${r.id}: ${name} not found in ${file}`);
    }
    for (const e of arr(r.endpoints)) { const [m, p = ''] = e.split(' '); if (!spec.endpoints.some(x => norm(x.method, x.path) === norm(m, p))) err(`${r.id}: endpoint ${e} is not declared`); }
    if (['implemented', 'partial'].includes(r.status) && !coverage(r).length && !arr(r.autoTests).length) warn(`${r.id}: no test covers it`);
  }
  for (const e of spec.endpoints) {
    const name = `${e.method} ${e.path}`;
    if (e.handler) refOk(e.handler, name);
    if (e.external) continue;
    const ts = tests.filter(t => endpointFor(t) === e);
    if (!ts.length) warn(`${name}: no API test`);
    if (e.permission && !ts.some(t => statuses(t).includes(403))) warn(`${name}: needs "${e.permission}" but has no 403 test`);
  }
  if (spec.endpoints.some(e => !e.external && (e.permission || e.auth)) && !tests.some(t => statuses(t).includes(401))) warn('no test sends a request without a valid token (401)');

  // API documents and declared endpoints must agree in both directions.
  const documented = new Map(), sections = new Map();
  for (const d of spec.apiDocs) {
    const f = path.join(dir, d);
    if (!fs.existsSync(f)) { err(`API document not found: ${d}`); continue; }
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/^(GET|POST|PUT|PATCH|DELETE) (\S+)/gm)) {
      documented.set(norm(m[1], m[2]), d);
      sections.set(norm(m[1], m[2]), text.slice(m.index).split(/^## /m)[0]);
    }
    const table = new Set([...text.matchAll(/\| *`?(GET|POST|PUT|PATCH|DELETE)`? *\| *`([^`]+)`/g)].map(m => norm(m[1], m[2])));
    for (const [k, doc] of documented) if (doc === d && !table.has(k)) err(`${d}: ${k} has a section but is missing from the endpoint table`);
    for (const k of table) if (!documented.has(k)) err(`${d}: ${k} is in the endpoint table but has no section`);
  }
  const ours = new Set(spec.endpoints.map(e => norm(e.method, e.path)));
  for (const e of spec.endpoints) if (!e.external && !documented.has(norm(e.method, e.path))) err(`${e.method} ${e.path}: not documented in ${spec.apiDocs.join(', ') || 'any apiDocs file'}`);
  for (const e of spec.endpoints) {
    if (e.external) continue;
    const name = `${e.method} ${e.path}`, section = sections.get(norm(e.method, e.path));
    if (!arr(e.params).length && tests.some(t => endpointFor(t) === e && queryOf(t).length)) warn(`${name}: takes query params but declares none in "params", so Postman does not explain them`);
    if (!arr(e.fields).length && tests.some(t => endpointFor(t) === e && bodyFields(t).length)) warn(`${name}: takes a body but declares no "fields", so Postman does not explain them`);
    if (section) for (const [kind, p] of [...arr(e.params).map(p => ['param', p]), ...arr(e.fields).map(p => ['field', p])]) if (!section.includes(`\`${p.name}\``)) err(`${name}: ${kind} ${p.name} is not described in the endpoint's section of the API document`);
  }
  for (const [k, d] of documented) if (!ours.has(k)) err(`${d}: documents ${k}, which is not declared in endpoints`);
}
const coverage = r => tests.filter(t => arr(t.covers).includes(r.id));

// ---------- collection ----------
const OPS = ['equals', 'notEquals', 'exists', 'empty', 'contains', 'length', 'every'];
// Runs inside Postman. Path syntax: data.items[0].id and data.lookups[domain=Scope].id ("" is the whole body).
const HELPERS = `function pick(root, path) {
  const parts = path.match(/\\[[^\\]]+\\]|[^.\\[\\]]+/g) || [];
  return parts.reduce((v, p) => {
    if (v === undefined || v === null) return undefined;
    if (p[0] !== "[") return v[p];
    const q = p.slice(1, -1), i = q.indexOf("=");
    if (i < 0) return v[q];
    return Array.isArray(v) ? v.find(x => String(pick(x, q.slice(0, i))) === q.slice(i + 1)) : undefined;
  }, root);
}
const isEmpty = v => v === undefined || v === null || v === "" || (typeof v === "object" && Object.keys(v).length === 0);
const want = v => typeof v === "string" ? pm.variables.replaceIn(v) : v;
const same = (actual, expected) => typeof expected === "string" && expected.includes("{{")
  ? pm.expect(String(actual)).to.eql(want(expected)) : pm.expect(actual).to.eql(expected);`.split('\n');

function checkCode(c) {
  const op = Object.keys(c).find(k => k !== 'path'), v = c[op], p = JSON.stringify(c.path), x = JSON.stringify(v);
  const label = `${c.path || 'body'} ${{ equals: 'equals', notEquals: 'is not', exists: v ? 'exists' : 'is absent', empty: v ? 'is empty' : 'is not empty', contains: 'contains', length: 'has length', every: 'all items match' }[op]}${['exists', 'empty'].includes(op) ? '' : ' ' + x}`;
  const code = {
    equals: `same(pick(json, ${p}), ${x});`,
    notEquals: `pm.expect(String(pick(json, ${p}))).to.not.eql(String(want(${x})));`,
    exists: `pm.expect(pick(json, ${p}) !== undefined).to.eql(${x});`,
    empty: `pm.expect(isEmpty(pick(json, ${p}))).to.eql(${x});`,
    contains: `{ const a = pick(json, ${p}); pm.expect(typeof a === "string" ? a : JSON.stringify(a ?? null)).to.include(String(want(${x}))); }`,
    // No fallback for a missing value, or a wrong path would pass as "empty".
    length: `{ const a = pick(json, ${p}); pm.expect(Array.isArray(a) || typeof a === "string", "is a list or string").to.eql(true); pm.expect(a.length).to.eql(${x}); }`,
    // An empty list would pass vacuously, so it must hold at least one item.
    every: `{ const a = pick(json, ${p}); pm.expect(a).to.be.an("array").that.is.not.empty; a.forEach(i => Object.entries(${x}).forEach(([k, e]) => same(pick(i, k), e))); }`,
  }[op];
  return [`pm.test(${JSON.stringify(label)}, () => { ${code} });`];
}

function testScript(t) {
  const out = [`pm.test("HTTP status is ${statuses(t).join(' or ')}", () => pm.expect(pm.response.code).to.be.oneOf(${JSON.stringify(statuses(t))}));`];
  const checks = arr(t.expect?.checks), caps = Object.entries(t.capture ?? {});
  if (checks.length || caps.length || arr(t.script).length) {
    out.push('let json; try { json = pm.response.json(); } catch (_) { json = undefined; }', ...HELPERS);
    checks.forEach(c => out.push(...checkCode(c)));
    for (const [k, p] of caps) {
      const keep = declared.get(k)?.keep ? `if (!pm.environment.get(${JSON.stringify(k)})) ` : '';
      out.push(`pm.test(${JSON.stringify(`Captured ${k}`)}, () => { ${keep}{ const v = pick(json, ${JSON.stringify(p)}); pm.expect(isEmpty(v), ${JSON.stringify(p)}).to.eql(false); pm.environment.set(${JSON.stringify(k)}, v); } });`);
    }
    out.push(...arr(t.script));
  }
  return out;
}

const SET_RUN = [
  'const now = new Date();',
  'pm.environment.set("RUN_ID", now.toISOString().replace(/\\D/g, "").slice(2, 14) + String(Math.floor(Math.random() * 100)).padStart(2, "0"));',
  'pm.environment.set("RUN_LETTERS", Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(""));'];
function preScript(t, first) {
  const out = [];
  if (first) {
    out.push('// First request of a run: new RUN_ID, and forget IDs captured by the previous run.', ...SET_RUN);
    const reset = captured.filter(k => !declared.get(k)?.keep && declared.get(k)?.value === undefined);
    if (reset.length) out.push(`${JSON.stringify(reset)}.forEach(k => pm.environment.unset(k));`);
  }
  const need = requestVars(t).filter(v => !['RUN_ID', 'RUN_LETTERS', 'TODAY_UTC'].includes(v));
  out.push(`const missing = ${JSON.stringify(need)}.filter(k => !pm.environment.get(k));`,
    'if (missing.length) throw new Error("Set these environment variables first: " + missing.join(", "));');
  return out;
}

function headersOf(t) {
  const h = { Accept: 'application/json', ...(t.token ? { Authorization: `Bearer {{${t.token}}}` } : {}), ...(t.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(spec.headers ?? {}), ...(t.headers ?? {}) };
  return Object.entries(h);
}
const url = t => `{{BASE_URL}}${t.path}`;
const queryOf = t => (t.path.split('?')[1] ?? '').split('&').filter(Boolean).map(q => { const i = q.indexOf('='); return i < 0 ? [q, ''] : [q.slice(0, i), q.slice(i + 1)]; });
// Names of the body fields a test sends: "vendor.name", "items[].price". Form keys such as items[0][price] become the same.
function leaves(value, root) {
  const walk = (v, name) => Array.isArray(v) ? (v.length ? v.flatMap(x => walk(x, `${name}[]`)) : [name])
    : v && typeof v === 'object' && Object.keys(v).length ? Object.entries(v).flatMap(([k, x]) => walk(x, name ? `${name}.${k}` : k)) : [name];
  return [...new Set(walk(value, root).filter(Boolean))];
}
const bodyFields = t => t.form ? [...new Set(t.form.map(x => fieldName(x.key)))] : t.body === undefined ? [] : leaves(t.body, '');
// Every value found at a field name such as "data.items[].price".
const valuesAt = (value, name) => name.replace(/\[\]/g, '.[]').split('.').filter(Boolean).reduce((vs, k) => vs.flatMap(v => k === '[]' ? arr(v) : v && typeof v === 'object' && k in v ? [v[k]] : []), [value]);
const fieldName = k => k.replace(/\[(\d*)\]/g, '[]').replace(/\[([^\]]+)\]/g, '.$1');
// A declared parent such as "settings" or "tags" also describes what is inside it.
const describedBy = (fields, k) => fields.filter(f => k === f.name || k.startsWith(`${f.name}.`) || k.startsWith(`${f.name}[`)).sort((a, b) => b.name.length - a.name.length)[0];
// required is true, false or the condition, such as "when period is custom".
const requiredText = (p, yes, no) => typeof p.required === 'string' ? `${yes} ${p.required}` : p.required ? yes : no;
const paramRules = p => [requiredText(p, 'Required', 'Optional'), p.type && `Type: ${p.type}`, p.values ? `Allowed: ${arr(p.values).join(', ')}` : '', p.default !== undefined ? `Default: ${p.default}` : ''].filter(Boolean).join('. ') + '.';
// Every declared query param is listed on every request; the ones a test does not send are there but switched off.
function postmanUrl(t) {
  const params = arr(endpointFor(t)?.params);
  if (!params.length) return url(t);
  const used = queryOf(t), about = k => { const p = params.find(x => x.name === k); return p ? `${p.description} ${paramRules(p)}` : ''; };
  return {
    raw: url(t), host: ['{{BASE_URL}}'], path: segs(t.path),
    query: [
      ...used.map(([key, value]) => ({ key, value, description: about(key) })),
      ...params.filter(p => !used.some(([k]) => k === p.name)).map(p => ({ key: p.name, value: String(p.example ?? arr(p.values)[0] ?? ''), description: about(p.name), disabled: true }))],
  };
}
function postmanDescription(t) {
  const about = (title, head, ps) => ps.length ? [`**${title}**`, table([head, 'Type', 'Required', 'Allowed values', 'Default', 'Description'],
    ps.map(p => [code(p.name), p.type ?? 'string', requiredText(p, 'Yes', 'No'), arr(p.values).map(code).join(', '), p.default ?? '', p.description]))] : [];
  return [arr(t.covers).length ? `Covers: ${t.covers.join(', ')}` : 'Setup',
    ...about('Query params', 'Param', arr(endpointFor(t)?.params)), ...about('Body fields', 'Field', arr(endpointFor(t)?.fields))].join('\n\n');
}

function collection() {
  const script = (listen, exec) => ({ listen, script: { type: 'text/javascript', exec } });
  let first = true;
  const h = hash(spec.prefix);
  return {
    info: {
      _postman_id: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`,
      name: `${spec.prefix} API Automated Test Round`,
      description: `${spec.title}. Generated from ${path.basename(specFile)}; run folders in order.`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    event: [script('prerequest', ['if (!pm.environment.get("RUN_ID")) {', ...SET_RUN, '}',
      'const today = new Date(); today.setUTCHours(0, 0, 0, 0);', 'pm.environment.set("TODAY_UTC", today.toISOString());'])],
    item: spec.flows.map(f => ({
      name: f.name,
      item: f.tests.map(t => {
        const request = { method: t.method, header: headersOf(t).map(([key, value]) => ({ key, value, type: 'text' })), url: postmanUrl(t), description: postmanDescription(t) };
        if (t.body !== undefined) request.body = { mode: 'raw', raw: bodyText(t), options: { raw: { language: 'json' } } };
        if (t.form) request.body = { mode: 'formdata', formdata: t.form.map(x => {
          const f = describedBy(arr(endpointFor(t)?.fields), fieldName(x.key)), description = f ? { description: `${f.description} ${paramRules(f)}` } : {};
          return x.file ? { key: x.key, type: 'file', src: x.file, ...description } : { key: x.key, type: 'text', value: String(x.value), ...description };
        }) };
        const item = {
          name: `${t.id} ${t.title}`, request,
          response: t.example ? [{ name: `${t.example.status} example`, originalRequest: request, code: t.example.status, status: '', _postman_previewlanguage: 'json', header: [{ key: 'Content-Type', value: 'application/json' }], body: JSON.stringify(t.example.body, null, 2) }] : [],
          event: [script('prerequest', preScript(t, first)), script('test', testScript(t))],
        };
        first = false;
        return item;
      }),
    })),
  };
}

function environment() {
  const h = hash(spec.prefix + ':env');
  const v = (key, value = '', secret = false) => ({ key, value: String(value), type: secret ? 'secret' : 'default', enabled: true });
  return {
    id: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`,
    name: `${spec.prefix} API Test Environment`,
    values: [
      ...BUILTIN.filter(k => !declared.has(k)).map(k => v(k)),
      ...spec.roles.map(r => v(r.key, '', true)),
      ...spec.variables.map(x => v(x.key, x.value ?? '', !!x.secret)),
      ...captured.filter(k => !declared.has(k)).map(k => v(k, '', /TOKEN|SECRET|PASSWORD/.test(k))),
    ],
    _postman_variable_scope: 'environment',
  };
}

// ---------- results ----------
const resultsPath = path.join(dir, `${spec.prefix}.results.json`);
const results = fs.existsSync(resultsPath) ? readJson(resultsPath) : { tests: {} };
function resultOf(t) {
  const r = results.tests[t.id];
  if (!r?.result) return 'Not run';
  return r.hash === testHash(t) ? r.result : 'Stale';
}
function importReport() {
  const run = readJson(reportFile).run;
  if (!run?.executions) throw new Error('Not a Newman JSON report (run.executions is missing)');
  const seen = {};
  for (const x of run.executions) {
    const t = tests.find(q => q.id === x.item?.name?.split(' ')[0]);
    if (!t) continue;
    const failures = [
      ...arr(x.assertions).filter(a => a.error && !a.skipped).map(a => `${a.assertion}: ${a.error.message}`),
      ...[...arr(x.prerequestScript), ...arr(x.testScript)].filter(s => s.error).map(s => s.error.message),
      ...(x.requestError ? [x.requestError.message ?? 'request error'] : [])];
    if (!x.response && !failures.length) failures.push('no response');
    // Only results are kept. Newman reports contain bearer tokens, so the raw report is never stored here.
    const old = results.tests[t.id];
    seen[t.id] = { result: failures.length || seen[t.id]?.result === 'Fail' ? 'Fail' : 'Pass', httpStatus: x.response?.code ?? null, actual: failures.join('; '), hash: testHash(t), ...(old?.defect ? { defect: old.defect } : {}) };
  }
  Object.assign(results.tests, seen);
  results.lastRun = run.timings?.started ? new Date(run.timings.started).toISOString() : new Date().toISOString();
  fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2) + '\n');
  console.log(`Imported ${Object.keys(seen).length} of ${tests.length} test results.`);
}

// ---------- markdown ----------
const cell = x => String(x ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const code = x => `\`${x}\``;
const list = (xs, none = '—') => xs.length ? xs.join(', ') : none;
const generated = `> Generated from \`${path.basename(specFile)}\`. Edit that file and rebuild; changes made here are lost.`;

function testRound() {
  const p = spec.prefix, out = [];
  out.push(`# ${p} API Test Round`, generated, '## 1. Scope', spec.scope ?? spec.title,
    '## 2. How to run',
    `1. Import \`${p}.postman_collection.json\` and \`${p}.postman_environment.json\` into Postman and select **${p} API Test Environment**.\n2. Set \`BASE_URL\` and the token variables. Enter tokens in Postman only; do not save them in these files.\n3. Run the whole collection in order. The first request creates a new \`RUN_ID\` and clears IDs left from the previous run.`,
    'From the command line:',
    '```bash\n' + `newman run ${p}.postman_collection.json -e <your-private-environment>.json -r cli,json --reporter-json-export <temp-folder>/report.json` + '\n```',
    'The raw report contains your tokens. Keep it outside the repository, import it with `artifacts.mjs import`, then delete it.',
    '## 3. Environment variables',
    table(['Variable', 'Source', 'Secret'], [
      ...[['BASE_URL', 'API host, without a trailing slash'], ['RUN_ID', 'Generated on every run'], ['RUN_LETTERS', 'Generated on every run: six random letters'], ['TODAY_UTC', 'Generated: current UTC date']].filter(([k]) => !declared.has(k)).map(([k, d]) => [code(k), d, 'No']),
      ...spec.roles.map(r => [code(r.key), r.description, 'Yes']),
      ...spec.variables.map(v => [code(v.key), [v.description, v.value !== undefined && v.value !== '' ? `default ${String(v.value).length > 40 ? '(long value)' : code(v.value)}` : '', v.keep ? 'a value you set is kept' : ''].filter(Boolean).join('; '), v.secret ? 'Yes' : 'No']),
      ...captured.filter(k => !declared.has(k)).map(k => { const t = tests.find(x => x.capture?.[k]); return [code(k), t ? `Captured from ${t.id}: \`${t.capture[k]}\`` : `Set by the script of ${tests.find(x => arr(x.sets).includes(k)).id}`, /TOKEN|SECRET|PASSWORD/.test(k) ? 'Yes' : 'No']; }),
    ]));
  let n = 4;
  for (const f of spec.flows) {
    out.push(`## ${n++}. ${f.name.replace(/^\d+\s*[-.:]\s*/, '')}`);
    if (f.description) out.push(f.description);
    if (f.stateFlow) out.push('```text\n' + f.stateFlow + '\n```');
    for (const t of f.tests) {
      out.push(`### \`${t.id}\` ${t.title}`, arr(t.covers).length ? `Covers: ${t.covers.map(code).join(', ')}` : 'Setup step',
        '```http\n' + `${t.method} ${url(t)}\n${headersOf(t).map(([k, v]) => `${k}: ${v}`).join('\n')}` + '\n```');
      if (t.body !== undefined) out.push('```json\n' + bodyText(t) + '\n```');
      if (t.form) out.push(table(['Form field', 'Value'], t.form.map(x => [x.key, x.file ? `file: ${x.file}` : x.value])));
      out.push('Expected:', [
        `- HTTP ${statuses(t).join(' or ')}`,
        ...arr(t.expect?.checks).map(c => { const op = Object.keys(c).find(k => k !== 'path'); return `- \`${c.path || 'body'}\` ${op} \`${JSON.stringify(c[op])}\``; }),
        ...arr(t.expected).map(x => `- ${x}`),
        ...Object.entries(t.capture ?? {}).map(([k, v]) => `- Capture \`${v}\` as \`${k}\``)].join('\n'));
    }
  }
  if (spec.finalState.length) out.push(`## ${n++}. Expected final state`, table(['Record', 'Expected state'], spec.finalState.map(x => [x.record, x.state])));
  out.push(`## ${n++}. Result log`, `Last imported run: ${results.lastRun ?? 'none'}`,
    table(['Test ID', 'Expected HTTP', 'Actual HTTP', 'Result', 'Failure', 'Defect ID'], tests.map(t => { const r = results.tests[t.id] ?? {}; return [code(t.id), statuses(t).join('/'), r.httpStatus ?? '', resultOf(t), r.actual ?? '', r.defect ?? '']; })));
  return out.join('\n\n') + '\n';
}

// ---------- frontend guide ----------
function frontendGuide() {
  const own = spec.endpoints.filter(e => !e.external);
  const name = e => e.title ?? `${e.method} ${e.path}`;
  const example = p => p.example === undefined || varsIn(p.example).length ? '' : code(p.example);
  const inputs = (title, head, ps) => ps.length ? [`### ${title}`, table([head, 'Type', 'Required', 'Allowed values', 'Default', 'Example', 'Description'],
    ps.map(p => [code(p.name), p.type ?? 'string', requiredText(p, 'Yes', 'No'), arr(p.values).map(code).join(', '), p.default ?? '', example(p), p.description]))] : [];
  const json = x => '```json\n' + JSON.stringify(x, null, 2) + '\n```';
  const signedIn = own.some(e => e.permission || e.auth);
  const out = [`# ${spec.title} - Frontend Guide`, generated,
    `Rules and calculations are in ${spec.apiDocs.map(d => `[${d}](${d})`).join(', ') || 'the API document'}. To try the requests, import \`${spec.prefix}.postman_collection.json\`.`,
    '## Every request',
    '```http\n' + ['Accept: application/json', ...(signedIn ? ['Authorization: Bearer <token>'] : []), ...Object.entries(spec.headers ?? {}).map(([k, v]) => `${k}: ${v}`)].join('\n') + '\n```',
    table(['#', 'Request', 'Used for', 'Permission'], own.map((e, i) => [i + 1, code(`${e.method} ${e.path}`), e.purpose ?? name(e), e.permission ? code(e.permission) : e.auth ? 'Any signed-in user' : 'Public']))];
  own.forEach((e, i) => {
    out.push(`## ${i + 1}. ${name(e)}`);
    if (e.purpose) out.push(e.purpose);
    out.push(...arr(e.images).map(x => `![${x.alt ?? name(e)}](${x.file})`));
    out.push('```http\n' + `${e.method} ${e.path}${e.example?.query ?? ''}` + '\n```');
    if (e.example?.body !== undefined) out.push(json(e.example.body));
    out.push(...inputs('What you can send', 'Param', arr(e.params)), ...inputs('Body', 'Field', arr(e.fields)));
    if (e.example?.response !== undefined) out.push('### What comes back', json(e.example.response));
    if (arr(e.response).length) out.push(table(['Field', 'Type', 'Can be null', 'Meaning'],
      e.response.map(p => [code(p.name), p.values ? `${p.type}: ${arr(p.values).map(code).join(', ')}` : p.type, p.nullable ? 'Yes' : 'No', p.description])));
    if (arr(e.screen).length) out.push('### On the screen', e.screen.map(x => `- ${x}`).join('\n'));
    if (arr(e.errors).length) out.push('### Errors', table(['Status', 'When', 'In the response', 'What to do'], e.errors.map(x => [x.status, x.when, x.error ? code(x.error) : '', x.show])));
  });
  return out.join('\n\n') + '\n';
}

function reqRow(r) {
  const ts = coverage(r), auto = arr(r.autoTests), rs = ts.map(resultOf);
  const result = !ts.length ? (auto.length ? 'See automated tests' : 'No test') : rs.includes('Fail') ? 'Fail' : rs.every(x => x === 'Pass') ? (r.status === 'implemented' ? 'Pass' : `Pass (${r.status})`) : rs.includes('Stale') ? 'Stale' : rs.every(x => x === 'Not run') ? 'Not run' : 'Partly run';
  const eps = [...new Set([...arr(r.endpoints), ...ts.map(endpointFor).filter(Boolean).map(e => `${e.method} ${e.path}`)])];
  return { id: r.id, story: r.story ?? '', text: r.text, source: r.source ?? '', status: r.status, code: arr(r.code), eps, pos: ts.filter(t => !isNegative(t)).map(t => t.id), neg: ts.filter(isNegative).map(t => t.id), auto, result, defects: [...new Set(ts.map(t => results.tests[t.id]?.defect).filter(Boolean))], note: r.note ?? '' };
}

function matrix() {
  const rows = spec.requirements.map(reqRow), active = rows.filter(r => r.status !== 'out-of-scope');
  const own = spec.endpoints.filter(e => !e.external);
  const pct = (a, b) => b ? `${a} / ${b} (${Math.round(a / b * 100)}%)` : 'n/a';
  const tested = active.filter(r => r.pos.length + r.neg.length + r.auto.length);
  const out = [`# ${spec.prefix} Requirements Traceability Matrix`, generated, `Feature: ${spec.title}`, '## 1. Summary',
    table(['Measure', 'Value'], [
      ['Requirements in scope', active.length],
      ['Fully implemented', pct(active.filter(r => r.status === 'implemented').length, active.length)],
      ['Covered by at least one test', pct(tested.length, active.length)],
      ['Covered by a rejection test', pct(active.filter(r => r.neg.length).length, active.length)],
      ['API tests passing', pct(tests.filter(t => resultOf(t) === 'Pass').length, tests.length)],
      ['Endpoints with an API test', pct(own.filter(e => tests.some(t => endpointFor(t) === e)).length, own.length)],
      ['Last imported run', results.lastRun ?? 'none']]),
    '## 2. Requirements to tests',
    table(['Requirement', 'Story', 'Acceptance criterion', 'Source', 'Implementation', 'Endpoints', 'Code', 'Success tests', 'Rejection tests', 'Automated tests', 'Result', 'Defects'],
      rows.map(r => [code(r.id), r.story, r.text, r.source, r.status, list(r.eps.map(code)), list(r.code.map(code)), list(r.pos.map(code)), list(r.neg.map(code)), list(r.auto.map(code)), r.result, list(r.defects)])),
    '## 3. Endpoints to requirements',
    table(['Endpoint', 'Permission', 'Handler', 'Requirements', 'Tests'], own.map(e => {
      const ts = tests.filter(t => endpointFor(t) === e), name = `${e.method} ${e.path}`;
      return [code(name), e.permission ?? (e.auth ? 'Any signed-in user' : '—'), e.handler ? code(e.handler) : '—', list(rows.filter(r => r.eps.includes(name)).map(r => code(r.id))), list(ts.map(t => code(t.id)), 'No test')];
    })),
    '## 4. Gaps'];
  const gaps = [
    ...rows.filter(r => r.status !== 'implemented').map(r => `- \`${r.id}\` is ${r.status}: ${r.note}`),
    ...warnings.map(w => `- ${w}`)];
  out.push(gaps.length ? gaps.join('\n') : 'No gaps found by the checks.');
  if (spec.limitations.length) out.push('## 5. Assumptions and limitations', spec.limitations.map(x => `- ${x}`).join('\n'));
  return out.join('\n\n') + '\n';
}

function matrixCsv() {
  const q = x => { let s = String(x ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const j = xs => xs.join('\n');
  // BOM so Excel shows Arabic correctly.
  return '﻿' + [['Requirement', 'Story', 'Acceptance criterion', 'Source', 'Implementation', 'Endpoints', 'Code', 'Success tests', 'Rejection tests', 'Automated tests', 'Result', 'Defects', 'Note'],
    ...spec.requirements.map(reqRow).map(r => [r.id, r.story, r.text, r.source, r.status, j(r.eps), j(r.code), j(r.pos), j(r.neg), j(r.auto), r.result, j(r.defects), r.note])].map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}

// ---------- main ----------
check();
errors.forEach(e => console.error(`ERROR  ${e}`));
warnings.forEach(w => console.log(`WARN   ${w}`));
console.log(`${spec.requirements.length} requirements, ${spec.endpoints.length} endpoints, ${tests.length} tests: ${errors.length} errors, ${warnings.length} warnings`);
if (errors.length) { console.error('Nothing written.'); process.exit(1); }
if (cmd === 'import') importReport();
if (cmd !== 'check') {
  const p = spec.prefix;
  const files = {
    [`${p}.postman_collection.json`]: JSON.stringify(collection(), null, 2) + '\n',
    [`${p}.postman_environment.json`]: JSON.stringify(environment(), null, 2) + '\n',
    'API_TEST_ROUND.md': testRound(),
    'FRONTEND_GUIDE.md': frontendGuide(),
    'TRACEABILITY_MATRIX.md': matrix(),
    'TRACEABILITY_MATRIX.csv': matrixCsv(),
  };
  for (const [f, text] of Object.entries(files)) { fs.writeFileSync(path.join(dir, f), text); console.log(`wrote ${f}`); }
}
