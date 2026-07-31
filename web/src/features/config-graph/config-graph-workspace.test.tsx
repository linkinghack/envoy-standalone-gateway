import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {afterEach, beforeAll, describe, expect, it, vi} from "vitest";
import {ManagementAPIError} from "../../api/client";
import ConfigGraphWorkspace from "./config-graph-workspace";
import {smallGraphFixture} from "./fixtures";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(cleanup);

describe("configuration graph workspace", () => {
  it("offers keyboard-equivalent create/connect and one atomic save", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(undefined);
    const dirty = vi.fn();
    render(<ConfigGraphWorkspace
      objects={smallGraphFixture()}
      resourceVersion="rv-1"
      schemas={{oneOf: []}}
      saving={false}
      onSave={save}
      onNotice={vi.fn()}
      onDirtyChange={dirty}
    />);

    await user.type(screen.getByPlaceholderText("orders-api"), "internal");
    await user.click(screen.getByRole("button", {name: "Add to draft"}));
    expect(await screen.findByText("1 pending")).toBeVisible();

    await user.selectOptions(screen.getByLabelText("Relationship target"), "Route|public-api");
    await user.click(screen.getByRole("button", {name: "Connect"}));
    expect(await screen.findByText("2 pending")).toBeVisible();

    await user.click(screen.getByRole("button", {name: "Save graph"}));
    expect(save).toHaveBeenCalledTimes(1);
    const mutations = save.mock.calls[0][0];
    expect(mutations).toEqual(expect.arrayContaining([
      expect.objectContaining({op: "upsert", object: expect.objectContaining({kind: "Listener", metadata: expect.objectContaining({name: "internal"})})}),
      expect.objectContaining({op: "upsert", object: expect.objectContaining({kind: "Route", metadata: expect.objectContaining({name: "public-api"})})}),
    ]));
    expect(dirty).toHaveBeenCalledWith(true);
  });

  it("uses Escape and Delete without bypassing impact confirmation", async () => {
    const user = userEvent.setup();
    render(<ConfigGraphWorkspace
      objects={smallGraphFixture()}
      resourceVersion="rv-1"
      schemas={{oneOf: []}}
      saving={false}
      onSave={vi.fn()}
      onNotice={vi.fn()}
      onDirtyChange={vi.fn()}
    />);

    const workspace = screen.getByLabelText("Configuration graph editor");
    const publicHTTP = screen.getAllByRole("button").find((button) => button.textContent?.startsWith("public-httplistener"));
    if (!publicHTTP) throw new Error("public-http fallback node missing");
    await user.click(publicHTTP);
    expect(screen.getByRole("button", {name: "Close graph inspector"})).toBeVisible();
    fireEvent.keyDown(workspace, {key: "Delete"});
    expect(screen.getByText("Delete Listener/public-http?")).toBeVisible();
    fireEvent.keyDown(workspace, {key: "Escape"});
    expect(screen.queryByRole("button", {name: "Close graph inspector"})).not.toBeInTheDocument();
    expect(screen.getByLabelText("Configuration graph list fallback")).toBeInTheDocument();
  });

  it("preserves local changes and exposes recovery actions after a 409", async () => {
    const user = userEvent.setup();
    render(<ConfigGraphWorkspace
      objects={smallGraphFixture()}
      resourceVersion="rv-1"
      schemas={{oneOf: []}}
      saving={false}
      onSave={vi.fn().mockRejectedValue(new ManagementAPIError(409, "CONFLICT", "resource version is stale"))}
      onNotice={vi.fn()}
      onDirtyChange={vi.fn()}
    />);

    await user.type(screen.getByPlaceholderText("orders-api"), "conflicting");
    await user.click(screen.getByRole("button", {name: "Add to draft"}));
    await user.click(screen.getByRole("button", {name: "Save graph"}));
    expect(await screen.findByText(/Your local graph is preserved/)).toBeVisible();
    expect(screen.getByRole("button", {name: "Download changes"})).toBeVisible();
    expect(screen.getByRole("button", {name: "Reload saved draft"})).toBeVisible();
    expect(screen.getByText("1 pending")).toBeVisible();
  });
});
