import {fireEvent, render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {createElement} from "react";
import {describe, expect, it, vi} from "vitest";
import {newObject, objectName, ObjectForm, schemaForKind, variantIndex, type SchemaBundle} from "./schema-form";

const bundle: SchemaBundle = {
  oneOf: [
    {$ref: "#/$defs/Listener"},
    {$ref: "#/$defs/EnvoyResources"},
  ],
  $defs: {
    Listener: {type: "object", properties: {kind: {const: "Listener"}, spec: {$ref: "#/$defs/ListenerSpec"}}},
    ListenerSpec: {type: "object", properties: {port: {type: "integer"}}},
    EnvoyResources: {type: "object", properties: {spec: {type: "object", additionalProperties: true}}},
  },
};

describe("schema form helpers", () => {
  it("resolves a kind definition and nested refs", () => {
    const schema = schemaForKind(bundle, "Listener");
    expect(schema.properties?.spec?.$ref).toBe("#/$defs/ListenerSpec");
    expect(schemaForKind(bundle, "Missing")).toEqual({});
  });

  it("creates a protocol object without inventing spec fields", () => {
    const value = newObject("Listener", "edge");
    expect(value).toEqual({apiVersion: "esgw/v1alpha1", kind: "Listener", metadata: {name: "edge"}, spec: {}});
    expect(objectName(value)).toBe("edge");
  });

  it("does not mistake malformed metadata for an object identity", () => {
    expect(objectName({metadata: {name: 42}})).toBe("");
    expect(objectName({metadata: null})).toBe("");
  });

  it("selects the object variant using required and const properties", () => {
    const variants = [
      {type: "object", properties: {mode: {const: "tcp"}}, required: ["mode"]},
      {type: "object", properties: {mode: {const: "http"}}, required: ["mode"]},
    ];
    expect(variantIndex(variants, {mode: "http"}, bundle)).toBe(1);
  });

  it("seeds required nested defaults without inventing optional fields", () => {
    const value = newObject("Listener", "edge");
    expect(value.spec).toEqual({});
  });

  it("prevents saving while a preserved JSON field is invalid", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const value = {spec: {raw: {enabled: true}}};
    render(createElement(ObjectForm, {bundle, schema: {type: "object", properties: {spec: {type: "object"}}}, value, onChange: vi.fn(), onSave: save, saving: false}));
    const editor = screen.getByRole("textbox");
    await user.clear(editor);
    fireEvent.change(editor, {target: {value: "["}});
    expect(screen.getByRole("button", {name: "Fix JSON before saving"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Fix JSON before saving"}));
    expect(save).not.toHaveBeenCalled();
  });
});
