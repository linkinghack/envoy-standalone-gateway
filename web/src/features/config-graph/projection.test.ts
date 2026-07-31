import {describe, expect, it} from "vitest";
import {canConnect, designMaxGraphFixture, diffObjects, listenerRouteIntent, projectConfig, smallGraphFixture} from ".";

describe("config graph projection", () => {
  it("is deterministic, does not mutate input, and produces no no-op mutations", () => {
    const input = smallGraphFixture();
    const before = structuredClone(input);
    const first = projectConfig(input, "rv-1");
    const second = projectConfig([...input].reverse(), "rv-1");

    expect(input).toEqual(before);
    expect(first.nodes).toEqual(second.nodes);
    expect(first.edges).toEqual(second.edges);
    expect(diffObjects(first)).toEqual([]);
  });

  it("keeps canonical shared nodes and distinct attachment identities", () => {
    const model = projectConfig(smallGraphFixture(), "rv-1");
    expect(model.nodes.filter((node) => node.id === "config:Route:public-api")).toHaveLength(1);
    expect(model.edges.filter((edge) => edge.kind === "listener-route" && edge.target === "config:Route:public-api")).toHaveLength(2);
    expect(model.nodes.filter((node) => node.id === "config:Certificate:public-cert")).toHaveLength(1);
    expect(model.edges.filter((edge) => edge.kind === "certificate-attachment")).toHaveLength(1);
    expect(model.nodes.find((node) => node.id === "config:Route:public-api")?.inlinePolicyCount).toBe(1);
  });

  it("labels route conditions, ordered rules, complex matches, weights, and terminal actions", () => {
    const model = projectConfig(smallGraphFixture(), "rv-1");
    const host = model.edges.find((edge) => edge.id === "attachment:listener-route:public-http:public-api");
    const backend = model.edges.find((edge) => edge.id.includes("rule-backend:public-api:users:0"));
    const redirect = model.edges.find((edge) => edge.kind === "terminal" && edge.label.secondary === "redirect 301");

    expect(host?.label.primary).toBe("host api.example.com +1");
    expect(backend?.label.primary).toBe("#1 GET,POST · /users/*");
    expect(backend?.label.secondary).toBe("+1 header · +1 query · weight 90");
    expect(backend?.label.ariaLabel).toContain("header x-tenant is present");
    expect(backend?.label.ariaLabel).toContain("query version equals 2");
    expect(redirect?.label.primary).toBe("#2 ANY · /legacy/*");
  });

  it("keeps unknown fields and generates only changed object mutations", () => {
    const model = projectConfig(smallGraphFixture(), "rv-1");
    const route = model.objects["Route:public-api"];
    route.working = structuredClone(route.working);
    if (route.working) route.working.spec.hostnames = ["new.example.com"];

    const mutations = diffObjects(model);
    expect(mutations).toHaveLength(1);
    expect(mutations[0]).toMatchObject({op: "upsert", object: {spec: {unknownFutureField: {preserved: true}}}});
  });

  it("enforces the listener and L4 connection matrix", () => {
    const model = projectConfig(smallGraphFixture(), "rv-1");
    expect(canConnect(listenerRouteIntent("public-http", "public-api"), model)).toEqual({allowed: false, reason: "This relationship already exists."});

    const tcpObjects = smallGraphFixture().concat([
      {apiVersion: "esgw/v1alpha1", kind: "Listener", metadata: {name: "tcp"}, spec: {port: 9000, protocol: "TCP"}},
      {apiVersion: "esgw/v1alpha1", kind: "Route", metadata: {name: "tcp-route"}, spec: {listeners: [], forward: {upstream: "users-v1"}}},
    ]);
    const tcp = projectConfig(tcpObjects, "rv-1");
    expect(canConnect(listenerRouteIntent("tcp", "public-api"), tcp)).toEqual({allowed: false, reason: "TCP listeners require an L4 forward Route."});
    expect(canConnect(listenerRouteIntent("tcp", "tcp-route"), tcp)).toEqual({allowed: true});
  });

  it("allows a shared Policy on a whole Route or one ordered rule", () => {
    const model = projectConfig(smallGraphFixture(), "rv-1");
    expect(canConnect({
      kind: "policy-attachment",
      source: "config:Policy:audit",
      target: "config:Route:public-api",
      targetHandle: "policy",
    }, model)).toEqual({allowed: true});
    expect(canConnect({
      kind: "policy-attachment",
      source: "config:Policy:security-defaults",
      target: "config:Route:public-api",
      targetHandle: "rule:public-api:users:policy",
    }, model)).toEqual({allowed: true});
  });

  it("lays out the design maximum without losing nodes or edges", () => {
    const model = projectConfig(designMaxGraphFixture(), "rv-max");
    expect(model.nodes).toHaveLength(320);
    expect(model.edges.filter((edge) => edge.participatesInLayout)).toHaveLength(400);
    expect(model.nodes.every((node) => Number.isFinite(node.position.x) && Number.isFinite(node.position.y))).toBe(true);
  }, 10_000);

  it("keeps traffic objects in deterministic Listener, Route, Upstream lanes even without relationships", () => {
    const input = [
      {apiVersion: "esgw/v1alpha1", kind: "Listener" as const, metadata: {name: "detached-listener"}, spec: {port: 8080, protocol: "HTTP"}},
      {apiVersion: "esgw/v1alpha1", kind: "Route" as const, metadata: {name: "detached-route"}, spec: {listeners: [], rules: []}},
      {apiVersion: "esgw/v1alpha1", kind: "Upstream" as const, metadata: {name: "detached-upstream"}, spec: {endpoints: []}},
    ];
    const model = projectConfig(input, "rv-lanes");
    const listener = model.nodes.find((node) => node.role === "listener");
    const route = model.nodes.find((node) => node.role === "route");
    const upstream = model.nodes.find((node) => node.role === "upstream");

    expect(listener).toBeDefined();
    expect(route).toBeDefined();
    expect(upstream).toBeDefined();
    expect(listener!.position.x).toBeLessThan(route!.position.x);
    expect(route!.position.x).toBeLessThan(upstream!.position.x);
    expect(route!.position.x - listener!.position.x).toBeGreaterThanOrEqual(750);
    expect(upstream!.position.x - route!.position.x).toBeGreaterThanOrEqual(750);
  });
});
