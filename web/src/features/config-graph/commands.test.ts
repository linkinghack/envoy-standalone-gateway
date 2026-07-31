import {describe, expect, it} from "vitest";
import {connectObjects, createObject, deleteObject, diffObjects, disconnectEdge, listenerRouteIntent, projectConfig, renameObject, reorderRule, smallGraphFixture} from ".";

describe("config graph commands", () => {
  it("creates, connects, disconnects, and deletes through reversible object mutations", () => {
    let model = projectConfig(smallGraphFixture(), "rv-1");
    model = createObject(model, "Listener", "internal");
    model = connectObjects(model, listenerRouteIntent("internal", "public-api"));
    expect(model.edges.some((edge) => edge.id === "attachment:listener-route:internal:public-api")).toBe(true);

    const edge = model.edges.find((candidate) => candidate.id === "attachment:listener-route:internal:public-api");
    if (!edge) throw new Error("edge missing");
    model = disconnectEdge(model, edge);
    expect(model.edges.some((candidate) => candidate.id === edge.id)).toBe(false);

    model = deleteObject(model, "Listener", "internal");
    expect(diffObjects(model).some((mutation) => mutation.op === "upsert" && mutation.object.kind === "Listener")).toBe(false);
  });

  it("renames a shared upstream and rewrites every attachment in one diff", () => {
    let model = projectConfig(smallGraphFixture(), "rv-1");
    model = renameObject(model, "Upstream", "users-v1", "users-primary");
    const mutations = diffObjects(model);
    expect(mutations).toEqual(expect.arrayContaining([
      expect.objectContaining({op: "delete", kind: "Upstream", name: "users-v1"}),
      expect.objectContaining({op: "upsert", object: expect.objectContaining({kind: "Upstream", metadata: expect.objectContaining({name: "users-primary"})})}),
      expect.objectContaining({op: "upsert", object: expect.objectContaining({kind: "Route"})}),
    ]));
    expect(model.edges.some((edge) => edge.target === "config:Upstream:users-primary")).toBe(true);
  });

  it("reorders rules and therefore their visible route priority", () => {
    let model = projectConfig(smallGraphFixture(), "rv-1");
    model = reorderRule(model, "public-api", 2, 0);
    const health = model.edges.find((edge) => edge.id.includes("terminal:public-api:health"));
    expect(health?.label.primary).toBe("#1 GET · exact /healthz");
  });
});
