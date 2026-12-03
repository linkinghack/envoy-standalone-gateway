import { describe, expect, it } from "vitest";
import {
  createDefaultObjectYaml,
  getPolicyType,
  parseConfigObjectYaml,
  patchObjectSpecInYaml,
} from "./yaml-sync";
import type { ConfigKind } from "@/api/types";

describe("yaml-sync lossless AST engine", () => {
  it("preserves user comments and envoyPatch escape hatch during form updates", () => {
    const original = `# Production upstream for user service
apiVersion: esgw/v1alpha1
kind: Upstream
metadata:
  name: user-svc
spec:
  # Primary backend endpoints
  endpoints:
    - address: 10.0.0.1
      port: 8080
  envoyPatch:
    - target: cluster
      op: merge
      value:
        dns_lookup_family: V4_ONLY
`;
    const parsedBefore = parseConfigObjectYaml(original);
    expect(parsedBefore.ok).toBe(true);
    expect(parsedBefore.hasEscapeHatch).toBe(true);
    expect(parsedBefore.escapeHatchYaml).toContain("dns_lookup_family");

    const updated = patchObjectSpecInYaml(original, (curSpec) => ({
      spec: {
        ...curSpec,
        loadBalancer: { policy: "leastRequest" },
      },
    }));

    expect(updated).toContain("# Production upstream for user service");
    expect(updated).toContain("dns_lookup_family: V4_ONLY");
    expect(updated).toContain("policy: leastRequest");
    const parsedAfter = parseConfigObjectYaml(updated);
    expect(parsedAfter.ok).toBe(true);
    expect(parsedAfter.hasEscapeHatch).toBe(true);
  });

  it("rejects invalid YAML and reports error cleanly", () => {
    const broken = "apiVersion: esgw/v1alpha1\nkind: Route\nmetadata: [broken\n";
    const parsed = parseConfigObjectYaml(broken);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBeTruthy();
  });

  it("generates valid starter templates for all 6 config kinds", () => {
    const kinds: ConfigKind[] = [
      "Gateway",
      "Listener",
      "Route",
      "Upstream",
      "Policy",
      "EnvoyResources",
    ];
    for (const kind of kinds) {
      const yaml = createDefaultObjectYaml(kind);
      const parsed = parseConfigObjectYaml(yaml);
      expect(parsed.ok).toBe(true);
      expect(parsed.object?.kind).toBe(kind);
    }
  });

  it("detects policy type accurately", () => {
    expect(getPolicyType({ rateLimit: { requests: 10, unit: "minute" } })).toBe("rateLimit");
    expect(getPolicyType({ cors: { allowOrigins: ["*"] } })).toBe("cors");
    expect(getPolicyType({})).toBe("unknown");
  });
});
