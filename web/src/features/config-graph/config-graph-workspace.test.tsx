import {cleanup, render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {afterEach, beforeAll, describe, expect, it, vi} from "vitest";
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
});
