import {Plus, Trash2} from "lucide-react";
import {useCallback, useEffect, useMemo, useState, type ReactNode} from "react";
import {Button} from "../../components/ui/button";
import {Field, Input, Textarea} from "../../components/ui/field";
import {cn} from "../../lib/utils";

export type SchemaNode = {
  $ref?: string;
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
  enum?: unknown[];
  const?: unknown;
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  additionalProperties?: boolean | SchemaNode;
};

export type SchemaBundle = {
  oneOf?: SchemaNode[];
  $defs?: Record<string, SchemaNode>;
  definitions?: Record<string, SchemaNode>;
};

type FormValue = Record<string, unknown>;

const fieldOrder = ["apiVersion", "kind", "metadata", "spec"];

export function schemaForKind(bundle: SchemaBundle, kind: string): SchemaNode {
  const entry = (bundle.oneOf ?? []).find((candidate) => refName(candidate.$ref) === kind);
  return resolveSchema(entry ?? {}, bundle);
}

export function SchemaForm({bundle, schema, value, onChange, readOnlyPaths = [], className, onValidityChange}: {
  bundle: SchemaBundle;
  schema: SchemaNode;
  value: FormValue;
  onChange: (value: FormValue) => void;
  readOnlyPaths?: string[];
  className?: string;
  onValidityChange?: (valid: boolean) => void;
}) {
  const [invalidPaths, setInvalidPaths] = useState<Set<string>>(() => new Set());
  const setPathValidity = useCallback((path: string, valid: boolean) => {
    setInvalidPaths((current) => {
      const hasPath = current.has(path);
      if (hasPath === !valid) return current;
      const next = new Set(current);
      if (valid) next.delete(path); else next.add(path);
      return next;
    });
  }, []);
  useEffect(() => { onValidityChange?.(invalidPaths.size === 0); }, [invalidPaths, onValidityChange]);
  return <div className={cn("grid gap-6", className)}><SchemaObject bundle={bundle} schema={schema} value={value} onChange={onChange} path="" readOnlyPaths={readOnlyPaths} root onValidityChange={setPathValidity} /></div>;
}

function SchemaObject({bundle, schema, value, onChange, path, readOnlyPaths, root = false, onValidityChange}: {
  bundle: SchemaBundle;
  schema: SchemaNode;
  value: FormValue;
  onChange: (value: FormValue) => void;
  path: string;
  readOnlyPaths: string[];
  root?: boolean;
  onValidityChange: (path: string, valid: boolean) => void;
}) {
  const resolved = resolveSchema(schema, bundle);
  const properties = resolved.properties ?? {};
  const keys = Object.keys(properties).sort((left, right) => orderOf(left) - orderOf(right) || left.localeCompare(right));
  const unknown = Object.keys(value).filter((key) => !Object.prototype.hasOwnProperty.call(properties, key));
  const unknownValue = Object.fromEntries(unknown.map((key) => [key, value[key]]));
  return <div className={cn("grid gap-5", root ? "" : "border-t border-line/70 pt-5")}>
    {keys.map((key) => <SchemaField
      key={key}
      bundle={bundle}
      name={key}
      schema={properties[key]}
      value={value[key]}
      required={resolved.required?.includes(key) ?? false}
      path={joinPath(path, key)}
      readOnly={readOnlyPaths.includes(joinPath(path, key))}
      readOnlyPaths={readOnlyPaths}
      onValidityChange={onValidityChange}
      onChange={(next) => onChange({...value, [key]: next})}
    />)}
    {unknown.length > 0 ? <JsonField
      label="Preserved fields"
      hint="These fields are not represented by the form. They remain part of the object and are saved as JSON."
      value={unknownValue}
      onChange={(next) => {
        const nextValue = {...value};
        unknown.forEach((key) => { delete nextValue[key]; });
        Object.assign(nextValue, isRecord(next) ? next : {});
        onChange(nextValue);
      }}
      readOnly={false}
      path={path ? `${path}._preserved` : "_preserved"}
      onValidityChange={onValidityChange}
    /> : null}
    {unknown.length === 0 && Object.keys(properties).length === 0 ? <JsonField label="Object value" value={value} onChange={(next) => onChange(isRecord(next) ? next : {})} readOnly={false} path={path || "_object"} onValidityChange={onValidityChange} /> : null}
  </div>;
}

function SchemaField({bundle, name, schema, value, required, path, readOnly, readOnlyPaths, onChange, onValidityChange}: {
  bundle: SchemaBundle;
  name: string;
  schema: SchemaNode;
  value: unknown;
  required: boolean;
  path: string;
  readOnly: boolean;
  readOnlyPaths: string[];
  onChange: (value: unknown) => void;
  onValidityChange: (path: string, valid: boolean) => void;
}) {
  const resolved = resolveSchema(schema, bundle);
  const label = humanize(name);
  if (resolved.const !== undefined) return <IdentityField label={label} value={String(resolved.const)} />;
  if (readOnly) return <IdentityField label={label} value={String(value ?? resolved.const ?? "—")} />;
  if (resolved.oneOf || resolved.anyOf) return <VariantField bundle={bundle} label={label} schema={resolved} value={value} onChange={onChange} path={path} readOnlyPaths={readOnlyPaths} onValidityChange={onValidityChange} />;
  if (resolved.type === "object" || resolved.properties) {
    if (value === undefined || value === null) return <OptionalField label={label} required={required} onAdd={() => onChange(defaultFor(resolved, bundle))} />;
    return <section className="grid gap-4 border border-line bg-white/35 p-4 sm:p-5"><div><p className="text-sm font-semibold text-ink">{label}</p>{resolved.description ? <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{resolved.description}</p> : null}</div><SchemaObject bundle={bundle} schema={resolved} value={isRecord(value) ? value : {}} onChange={onChange as (value: FormValue) => void} path={path} readOnlyPaths={readOnlyPaths} onValidityChange={onValidityChange} /></section>;
  }
  if (resolved.type === "array" || resolved.items) return <ArrayField bundle={bundle} label={label} schema={resolved} value={value} onChange={onChange} path={path} readOnlyPaths={readOnlyPaths} onValidityChange={onValidityChange} />;
  if (resolved.enum) return <EnumField label={label} hint={resolved.description} values={resolved.enum} value={value} onChange={onChange} required={required} />;
  if (resolved.type === "boolean") return <BooleanField label={label} hint={resolved.description} value={value} onChange={onChange} />;
  if (resolved.type === "integer" || resolved.type === "number") return <Field label={label} hint={resolved.description}><Input type="number" value={value === undefined ? "" : String(value)} onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))} /></Field>;
  if (resolved.type === "string") return <Field label={label} hint={resolved.description}><Input value={value === undefined ? "" : String(value)} onChange={(event) => onChange(event.target.value || undefined)} /></Field>;
  return <JsonField label={label} hint={resolved.description} value={value} onChange={onChange} readOnly={false} path={path} onValidityChange={onValidityChange} />;
}

function VariantField({bundle, label, schema, value, onChange, path, readOnlyPaths, onValidityChange}: {bundle: SchemaBundle; label: string; schema: SchemaNode; value: unknown; onChange: (value: unknown) => void; path: string; readOnlyPaths: string[]; onValidityChange: (path: string, valid: boolean) => void}) {
  const variants = schema.oneOf ?? schema.anyOf ?? [];
  const selected = variantIndex(variants, value, bundle);
  return <div className="grid gap-3 border border-line bg-white/35 p-4"><div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-end"><div><p className="text-sm font-semibold">{label}</p><p className="mt-1 text-xs text-muted">Choose a shape, then edit only the fields that belong to it.</p></div><select className="min-h-11 border border-line bg-paper px-3 text-sm text-ink" value={selected < 0 ? "" : String(selected)} onChange={(event) => { const index = Number(event.target.value); onChange(defaultFor(resolveSchema(variants[index], bundle), bundle)); }}><option value="">Choose variant</option>{variants.map((variant, index) => <option key={index} value={index}>{variantLabel(variant, bundle, index)}</option>)}</select></div>{selected >= 0 ? <SchemaValue bundle={bundle} schema={resolveSchema(variants[selected], bundle)} value={value} onChange={onChange} path={path} readOnlyPaths={readOnlyPaths} label={label} onValidityChange={onValidityChange} /> : null}</div>;
}

function SchemaValue({bundle, schema, value, onChange, path, readOnlyPaths, label, onValidityChange}: {bundle: SchemaBundle; schema: SchemaNode; value: unknown; onChange: (value: unknown) => void; path: string; readOnlyPaths: string[]; label: string; onValidityChange: (path: string, valid: boolean) => void}) {
  const resolved = resolveSchema(schema, bundle);
  if (resolved.type === "object" || resolved.properties) return <SchemaObject bundle={bundle} schema={resolved} value={isRecord(value) ? value : {}} onChange={onChange as (value: FormValue) => void} path={path} readOnlyPaths={readOnlyPaths} onValidityChange={onValidityChange} />;
  if (resolved.type === "string") return <Field label={`${label} value`}><Input value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} /></Field>;
  return <JsonField label={`${label} value`} value={value} onChange={onChange} readOnly={false} path={path} onValidityChange={onValidityChange} />;
}

function ArrayField({bundle, label, schema, value, onChange, path, readOnlyPaths, onValidityChange}: {bundle: SchemaBundle; label: string; schema: SchemaNode; value: unknown; onChange: (value: unknown) => void; path: string; readOnlyPaths: string[]; onValidityChange: (path: string, valid: boolean) => void}) {
  const items = Array.isArray(value) ? value : [];
  const itemSchema = schema.items ?? {};
  return <section className="grid gap-3 border border-line bg-white/35 p-4 sm:p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-semibold">{label}</p><p className="mt-1 text-xs text-muted">{items.length ? `${items.length} entries` : "No entries yet"}</p></div><Button type="button" variant="secondary" size="sm" onClick={() => onChange([...items, defaultFor(resolveSchema(itemSchema, bundle), bundle)])}><Plus size={14} /> Add</Button></div>{items.map((item, index) => <div key={`${path}-${index}`} className="flex items-start gap-3 border-t border-line/70 pt-3"><div className="min-w-0 flex-1"><SchemaField bundle={bundle} name={`${label} ${index + 1}`} schema={itemSchema} value={item} required path={`${path}[${index}]`} readOnly={false} readOnlyPaths={readOnlyPaths} onValidityChange={onValidityChange} onChange={(next) => { const nextItems = [...items]; nextItems[index] = next; onChange(nextItems); }} /></div><Button type="button" variant="ghost" size="icon" aria-label={`Remove ${label} ${index + 1}`} onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={15} /></Button></div>)}</section>;
}

function EnumField({label, hint, values, value, onChange, required}: {label: string; hint?: string; values: unknown[]; value: unknown; onChange: (value: unknown) => void; required: boolean}) {
  return <Field label={label} hint={hint}><select className="min-h-11 w-full border border-line bg-white/65 px-3 text-sm text-ink" value={value === undefined ? "" : String(value)} onChange={(event) => onChange(event.target.value || (required ? undefined : undefined))}><option value="">{required ? "Choose a value" : "Use default"}</option>{values.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select></Field>;
}

function BooleanField({label, hint, value, onChange}: {label: string; hint?: string; value: unknown; onChange: (value: unknown) => void}) {
  return <label className="flex min-h-11 items-start gap-3 border border-line bg-white/35 px-3 py-3 text-sm"><input className="mt-1 h-4 w-4 accent-[rgb(var(--signal))]" type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} /><span><span className="block font-medium">{label}</span>{hint ? <span className="mt-1 block text-xs font-normal leading-5 text-muted">{hint}</span> : null}</span></label>;
}

function JsonField({label, hint, value, onChange, readOnly, path, onValidityChange}: {label: string; hint?: string; value: unknown; onChange: (value: unknown) => void; readOnly: boolean; path: string; onValidityChange: (path: string, valid: boolean) => void}) {
  const formatted = useMemo(() => value === undefined ? "" : JSON.stringify(value, null, 2), [value]);
  const [draft, setDraft] = useState(formatted);
  const [error, setError] = useState("");
  useEffect(() => { setDraft(formatted); setError(""); onValidityChange(path, true); }, [formatted, onValidityChange, path]);
  return <Field label={label} hint={error || hint}><Textarea aria-invalid={Boolean(error)} className={cn("min-h-36 text-xs", error && "border-red-700 bg-red-50")} value={draft} readOnly={readOnly} onChange={(event) => { const next = event.target.value; setDraft(next); if (!next.trim()) { setError(""); onValidityChange(path, true); onChange(undefined); return; } try { const parsed = JSON.parse(next) as unknown; setError(""); onValidityChange(path, true); onChange(parsed); } catch { setError("Valid JSON is required before saving this field."); onValidityChange(path, false); } }} /></Field>;
}

function OptionalField({label, required, onAdd}: {label: string; required: boolean; onAdd: () => void}) {
  return <div className="flex items-center justify-between gap-4 border border-dashed border-line bg-white/20 px-4 py-3"><div><p className="text-sm font-medium">{label}</p><p className="mt-1 text-xs text-muted">{required ? "Required value is missing." : "Not configured; the protocol default applies."}</p></div><Button type="button" variant="secondary" size="sm" onClick={onAdd}><Plus size={14} /> Add</Button></div>;
}

function IdentityField({label, value}: {label: string; value: string}) {
  return <div className="flex items-center justify-between gap-4 border border-line/70 bg-ink/[.035] px-4 py-3"><span className="text-sm font-medium">{label}</span><span className="font-mono text-xs text-muted">{value}</span></div>;
}

function resolveSchema(schema: SchemaNode, bundle: SchemaBundle): SchemaNode {
  if (!schema.$ref) return schema;
  const name = refName(schema.$ref);
  if (!name) return schema;
  return (bundle.$defs?.[name] ?? bundle.definitions?.[name] ?? schema);
}

function defaultFor(schema: SchemaNode, bundle: SchemaBundle): unknown {
  const resolved = resolveSchema(schema, bundle);
  if (resolved.const !== undefined) return resolved.const;
  if (resolved.enum?.length) return resolved.enum[0];
  if (resolved.type === "object" || resolved.properties) {
    return Object.fromEntries(Object.entries(resolved.properties ?? {}).flatMap(([key, property]) => {
      const child = resolveSchema(property, bundle);
      if (child.const === undefined && !resolved.required?.includes(key)) return [];
      return [[key, defaultFor(child, bundle)]];
    }));
  }
  if (resolved.type === "array") return [];
  if (resolved.type === "boolean") return false;
  if (resolved.type === "integer" || resolved.type === "number") return 0;
  return "";
}

export function variantIndex(variants: SchemaNode[], value: unknown, bundle: SchemaBundle) {
  if (value === undefined || value === null) return -1;
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  variants.forEach((variant, index) => {
    const resolved = resolveSchema(variant, bundle);
    const score = variantScore(resolved, value, bundle);
    if (score > bestScore) { bestScore = score; bestIndex = index; }
  });
  return bestScore > Number.NEGATIVE_INFINITY ? bestIndex : -1;
}

function variantScore(schema: SchemaNode, value: unknown, bundle: SchemaBundle) {
  if (schema.const !== undefined) return Object.is(schema.const, value) ? 1000 : Number.NEGATIVE_INFINITY;
  if (schema.type === "string") return typeof value === "string" ? 10 : Number.NEGATIVE_INFINITY;
  if (schema.type === "boolean") return typeof value === "boolean" ? 10 : Number.NEGATIVE_INFINITY;
  if (schema.type === "array") return Array.isArray(value) ? 10 : Number.NEGATIVE_INFINITY;
  if (schema.type === "integer" || schema.type === "number") return typeof value === "number" ? 10 : Number.NEGATIVE_INFINITY;
  if (schema.type === "object" || schema.properties) {
    if (!isRecord(value)) return Number.NEGATIVE_INFINITY;
    const properties = schema.properties ?? {};
    let score = 10;
    for (const [key, property] of Object.entries(properties)) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        if (schema.required?.includes(key)) score -= 6;
        continue;
      }
      const resolvedProperty = resolveSchema(property, bundle);
      if (resolvedProperty.const !== undefined && !Object.is(resolvedProperty.const, value[key])) return Number.NEGATIVE_INFINITY;
      score += schema.required?.includes(key) ? 8 : 2;
    }
    return score + Object.keys(value).filter((key) => Object.prototype.hasOwnProperty.call(properties, key)).length;
  }
  return 1;
}

function variantLabel(schema: SchemaNode, bundle: SchemaBundle, index: number) {
  const resolved = resolveSchema(schema, bundle);
  return resolved.title ?? refName(schema.$ref) ?? resolved.type ?? `Variant ${index + 1}`;
}

function refName(ref?: string) {
  return ref?.split("/").pop();
}

function orderOf(value: string) {
  const index = fieldOrder.indexOf(value);
  return index === -1 ? fieldOrder.length : index;
}

function joinPath(path: string, key: string) {
  return path ? `${path}.${key}` : key;
}

function humanize(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase());
}

function isRecord(value: unknown): value is FormValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function ObjectForm({bundle, schema, value, onChange, onSave, saving}: {bundle: SchemaBundle; schema: SchemaNode; value: FormValue; onChange: (value: FormValue) => void; onSave: () => void; saving: boolean}) {
  const [valid, setValid] = useState(true);
  return <form className="grid gap-6" onSubmit={(event) => { event.preventDefault(); if (valid) onSave(); }}><SchemaForm bundle={bundle} schema={schema} value={value} onChange={onChange} readOnlyPaths={["apiVersion", "kind", "metadata.name"]} onValidityChange={setValid} /><div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5"><p className="mr-auto text-xs text-muted">Fields outside the schema stay visible in the preserved-fields editor.</p><Button type="submit" disabled={saving || !valid}>{saving ? "Saving object…" : valid ? "Save object" : "Fix JSON before saving"}</Button></div></form>;
}

export function objectName(value: FormValue) {
  const metadata = isRecord(value.metadata) ? value.metadata : {};
  return typeof metadata.name === "string" ? metadata.name : "";
}

export function newObject(kind: string, name: string): FormValue {
  return {apiVersion: "esgw/v1alpha1", kind, metadata: {name}, spec: {}};
}
