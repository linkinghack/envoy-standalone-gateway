import type {ConfigObject, RouteConditionLabel} from "./types";

type UnknownRecord = Record<string, unknown>;

export function formatListenerRouteLabel(route: ConfigObject, listener?: ConfigObject): RouteConditionLabel {
  const routeSpec = asRecord(route.spec);
  const listenerSpec = asRecord(listener?.spec);
  const protocol = stringValue(listenerSpec.protocol).toUpperCase();
  if (protocol === "TLS") {
    const sniHosts = strings(asRecord(routeSpec.forward).sniHosts);
    const value = summarizeValues(sniHosts.length ? sniHosts : ["*"]);
    return {
      primary: `SNI ${value}`,
      ariaLabel: `TLS server name ${sniHosts.length ? sniHosts.join(", ") : "any"}`,
      details: sniHosts.map((host) => `SNI ${host}`),
    };
  }

  const hostnames = strings(routeSpec.hostnames);
  const visible = hostnames.length ? hostnames : ["*"];
  return {
    primary: `host ${summarizeValues(visible)}`,
    ariaLabel: `Host ${hostnames.length ? hostnames.join(", ") : "any hostname"}`,
    details: visible.map((hostname) => `host ${hostname}`),
  };
}

export function formatRuleConditionLabel(rule: unknown, priority: number, action?: {kind: "backend"; weight?: number} | {kind: "redirect"; status?: number} | {kind: "directResponse"; status?: number}): RouteConditionLabel {
  const value = asRecord(rule);
  const match = asRecord(value.match);
  const methods = strings(match.methods);
  const methodLabel = methods.length ? methods.join(",") : "ANY";
  const path = formatPath(asRecord(match.path));
  const headers = records(match.headers);
  const query = records(match.queryParams);
  const details = [
    `priority ${priority}`,
    methods.length ? `methods ${methods.join(", ")}` : "any HTTP method",
    path.aria,
    ...headers.map((item) => `header ${formatKeyValue(item)}`),
    ...query.map((item) => `query ${formatKeyValue(item)}`),
  ];
  const secondary: string[] = [];
  if (headers.length) secondary.push(`+${headers.length} ${plural(headers.length, "header")}`);
  if (query.length) secondary.push(`+${query.length} ${plural(query.length, "query")}`);
  if (action?.kind === "backend" && action.weight !== undefined) secondary.push(`weight ${action.weight}`);
  if (action?.kind === "redirect") secondary.push(`redirect ${action.status || 301}`);
  if (action?.kind === "directResponse") secondary.push(`direct ${action.status || 200}`);
  return {
    primary: `#${priority} ${methodLabel} · ${path.visible}`,
    secondary: secondary.join(" · ") || undefined,
    ariaLabel: `Rule priority ${priority}; ${details.slice(1).join("; ")}${secondary.length ? `; ${secondary.join("; ")}` : ""}`,
    details,
  };
}

export function formatL4ForwardLabel(route: ConfigObject, listener?: ConfigObject): RouteConditionLabel {
  const protocol = stringValue(asRecord(listener?.spec).protocol).toUpperCase() || "L4";
  const forward = asRecord(asRecord(route.spec).forward);
  const sni = strings(forward.sniHosts);
  const primary = protocol === "TLS" && sni.length
    ? `TLS · SNI ${summarizeValues(sni)}`
    : `${protocol} forward`;
  return {
    primary,
    secondary: stringValue(forward.upstream) || undefined,
    ariaLabel: protocol === "TLS"
      ? `TLS forward; server names ${sni.length ? sni.join(", ") : "any"}; upstream ${stringValue(forward.upstream)}`
      : `${protocol} forward to upstream ${stringValue(forward.upstream)}`,
    details: [primary, `upstream ${stringValue(forward.upstream)}`],
  };
}

export function controlLabel(primary: string, path: string): RouteConditionLabel {
  return {primary, ariaLabel: `${primary}; configuration path ${path}`, details: [primary, path]};
}

function formatPath(path: UnknownRecord): {visible: string; aria: string} {
  const exact = stringValue(path.exact);
  if (exact) return {visible: `exact ${exact}`, aria: `exact path ${exact}`};
  const prefix = stringValue(path.prefix);
  if (prefix) {
    const visible = prefix === "/" ? "/*" : `${prefix.replace(/\/$/, "")}/*`;
    return {visible, aria: `path prefix ${prefix}`};
  }
  const regex = stringValue(path.regex);
  if (regex) return {visible: `regex /${truncate(regex, 30)}/`, aria: `path regular expression ${regex}`};
  return {visible: "/*", aria: "any path"};
}

function formatKeyValue(value: UnknownRecord): string {
  const name = stringValue(value.name) || "unnamed";
  if (typeof value.present === "boolean") return `${name} is ${value.present ? "present" : "absent"}`;
  const regex = stringValue(value.regex);
  if (regex) return `${name} matches regular expression ${regex}`;
  return `${name} equals ${stringValue(value.exact)}`;
}

function summarizeValues(values: string[]): string {
  return values.length > 1 ? `${values[0]} +${values.length - 1}` : values[0];
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}

function truncate(value: string, maximum: number): string {
  return value.length <= maximum ? value : `${value.slice(0, maximum - 1)}…`;
}

export function asRecord(value: unknown): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : {};
}

export function records(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}
