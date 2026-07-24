import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {afterEach, describe, expect, it, vi} from "vitest";
import {KubernetesSnapshot} from "./kubernetes-snapshot";

const mocks = vi.hoisted(() => ({get: vi.fn()}));

vi.mock("../../api/client", () => ({
  api: {GET: mocks.get},
  unwrap: ({data}: {data: unknown}) => data,
}));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
});

describe("Kubernetes snapshot UI", () => {
  it("searches an active cache, previews endpoints, and applies the static snapshot", async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === "/disco/environment") return result({state: "active", kubernetes: true, namespaces: ["team-a"], observedAt: "2026-07-24T12:00:00Z", stale: false});
      if (path === "/disco/k8s/services") return result({items: [{namespace: "team-a", name: "api", readyEndpoints: 1, ports: [{name: "http", port: 80, targetPort: "8080", protocol: "TCP"}]}], total: 1});
      return result({namespace: "team-a", name: "api", headless: false, snapshots: [{port: {name: "http", port: 80, targetPort: "8080", protocol: "TCP"}, endpoints: [{address: "10.0.0.8", port: 8080}]}]});
    });
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithQuery(<KubernetesSnapshot value={{spec: {dns: {hostname: "old", port: 80}}}} onChange={onChange} />);

    await user.click(await screen.findByRole("button", {name: /snapshot a kubernetes service/i}));
    await user.selectOptions(await screen.findByLabelText("Service"), "team-a/api");
    await user.selectOptions(await screen.findByLabelText("Service port"), "80");
    expect(await screen.findByText("10.0.0.8:8080")).toBeVisible();
    await user.click(screen.getByRole("button", {name: "Use 1 endpoints"}));

    expect(onChange).toHaveBeenCalledWith({spec: {endpoints: [{address: "10.0.0.8", port: 8080}]}});
    expect(screen.queryByText("10.0.0.8:8080")).not.toBeInTheDocument();
  });

  it("explains degraded discovery without querying candidates", async () => {
    mocks.get.mockResolvedValue(result({state: "degraded", kubernetes: true, reasonCode: "API_UNAVAILABLE", message: "watch reconnecting", namespaces: [], observedAt: "2026-07-24T12:00:00Z", stale: true}));
    const user = userEvent.setup();
    renderWithQuery(<KubernetesSnapshot value={{spec: {}}} onChange={vi.fn()} />);

    await user.click(await screen.findByRole("button", {name: /snapshot a kubernetes service/i}));
    expect(screen.getByText("Kubernetes discovery is temporarily unavailable.")).toBeVisible();
    expect(screen.getByText("watch reconnecting")).toBeVisible();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });
});

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function result(data: unknown) {
  return {data, response: {ok: true}};
}
