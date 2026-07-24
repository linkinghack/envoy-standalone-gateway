import {describe, expect, it} from "vitest";
import {applyKubernetesSnapshot} from "./kubernetes-snapshot";

describe("Kubernetes snapshot helper", () => {
  it("replaces endpoint sources with a platform-neutral static snapshot", () => {
    const value = {
      apiVersion: "esgw/v1alpha1",
      kind: "Upstream",
      metadata: {name: "api"},
      spec: {dns: {hostname: "api.internal", port: 80}, kubernetesService: {namespace: "old", name: "api", port: 80}, loadBalancer: {policy: "roundRobin"}},
    };
    const result = applyKubernetesSnapshot(value, {
      port: {name: "http", port: 80, protocol: "TCP"},
      endpoints: [{address: "10.0.0.2", port: 8080}, {address: "10.0.0.1", port: 8080}],
    });
    expect(result.spec).toEqual({
      loadBalancer: {policy: "roundRobin"},
      endpoints: [{address: "10.0.0.2", port: 8080}, {address: "10.0.0.1", port: 8080}],
    });
    expect(value.spec).toHaveProperty("dns");
  });

  it("keeps an explicit empty snapshot instead of inventing endpoints", () => {
    expect(applyKubernetesSnapshot({spec: {endpoints: [{address: "old", port: 80}]}}, {
      port: {port: 80, protocol: "TCP"}, endpoints: [],
    })).toEqual({spec: {endpoints: []}});
  });
});
