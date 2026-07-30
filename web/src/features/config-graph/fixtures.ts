import type {ConfigObject} from "./types";

const envelope = <T extends ConfigObject["kind"]>(kind: T, name: string, spec: Record<string, unknown>): ConfigObject => ({
  apiVersion: "esgw/v1alpha1",
  kind,
  metadata: {name},
  spec,
});

export function smallGraphFixture(): ConfigObject[] {
  return [
    envelope("Gateway", "default", {policies: ["security-defaults"]}),
    envelope("Listener", "public-http", {port: 8080, protocol: "HTTP", policies: ["security-defaults"]}),
    envelope("Listener", "public-https", {port: 8443, protocol: "HTTPS", tls: {certificates: [{ref: "public-cert"}]}}),
    envelope("Route", "public-api", {
      listeners: ["public-http", "public-https"],
      hostnames: ["api.example.com", "*.api.example.com"],
      policies: [{headerModifier: {request: {set: {"x-gateway": "capstan"}}}}],
      rules: [
        {
          name: "users",
          match: {path: {prefix: "/users/"}, methods: ["GET", "POST"], headers: [{name: "x-tenant", present: true}], queryParams: [{name: "version", exact: "2"}]},
          backends: [{upstream: "users-v1", weight: 90}, {upstream: "users-v2", weight: 10}],
          policies: ["audit"],
        },
        {name: "legacy", match: {path: {prefix: "/legacy"}}, redirect: {code: 301}},
        {name: "health", match: {path: {exact: "/healthz"}, methods: ["GET"]}, directResponse: {status: 200}},
      ],
      unknownFutureField: {preserved: true},
    }),
    envelope("Upstream", "users-v1", {endpoints: [{address: "10.0.0.10", port: 8080}]}),
    envelope("Upstream", "users-v2", {dns: {hostname: "users-v2.internal", port: 8080}}),
    envelope("Policy", "security-defaults", {rateLimit: {requests: 100, unit: "second"}}),
    envelope("Policy", "audit", {headerModifier: {request: {add: {"x-audit": "true"}}}}),
    envelope("EnvoyResources", "native-filters", {resources: []}),
  ];
}

export function designMaxGraphFixture(listenerCount = 20, upstreamCount = 100, ruleCount = 200): ConfigObject[] {
  const objects: ConfigObject[] = [];
  for (let index = 0; index < listenerCount; index++) {
    objects.push(envelope("Listener", `listener-${index}`, {port: 8000 + index, protocol: "HTTP"}));
  }
  for (let index = 0; index < upstreamCount; index++) {
    objects.push(envelope("Upstream", `upstream-${index}`, {endpoints: [{address: `10.${Math.floor(index / 255)}.${index % 255}.1`, port: 8080}]}));
  }
  for (let index = 0; index < ruleCount; index++) {
    objects.push(envelope("Route", `route-${index}`, {
      listeners: [`listener-${index % listenerCount}`],
      hostnames: [`service-${index}.example.com`],
      rules: [{name: "main", match: {path: {prefix: `/service-${index}/`}, methods: ["GET"]}, backends: [{upstream: `upstream-${index % upstreamCount}`}]}],
    }));
  }
  return objects;
}
