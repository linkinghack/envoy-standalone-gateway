import {describe, expect, it} from "vitest";
import {createObject, projectConfig, setNodePosition, smallGraphFixture} from ".";
import {commitJournal, createJournal, redoJournal, undoJournal} from "./history";

describe("config graph command history", () => {
  it("stores and applies minimal reversible entity patches", () => {
    const initial = projectConfig(smallGraphFixture(), "rv-1");
    const next = createObject(initial, "Listener", "internal");
    const journal = commitJournal(createJournal(initial), next);

    expect(journal.past[0].patch.objects.map((change) => change.key)).toEqual(["Listener:internal"]);
    expect(journal.past[0].patch.nodes.length).toBeLessThan(next.nodes.length);
    expect(undoJournal(journal).present).toEqual(initial);
    expect(redoJournal(undoJournal(journal)).present).toEqual(next);
  });

  it("merges continuous movement and caps history at 100 commands", () => {
    const initial = projectConfig(smallGraphFixture(), "rv-1");
    let journal = createJournal(initial);
    journal = commitJournal(journal, setNodePosition(journal.present, "config:Listener:public-http", {x: 10, y: 10}), "move:listener", 100);
    journal = commitJournal(journal, setNodePosition(journal.present, "config:Listener:public-http", {x: 20, y: 20}), "move:listener", 300);
    expect(journal.past).toHaveLength(1);
    expect(undoJournal(journal).present).toEqual(initial);

    for (let index = 0; index < 105; index++) {
      journal = commitJournal(journal, setNodePosition(journal.present, "config:Listener:public-http", {x: 100 + index, y: index}), undefined, 1_000 + index);
    }
    expect(journal.past).toHaveLength(100);
  });
});
