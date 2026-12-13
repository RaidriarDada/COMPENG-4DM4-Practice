"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate, examples } = require("./coherence");

const invalid = { state: "I" };
const empty = [invalid, invalid];
const stepSummary = ({ before, outcome, actions }) => [contents(before), outcome, actions.join(" + ")];

function contents(lines) {
  return lines.map(({ tag, state }) => state === "I" ? state : `${tag}${state}`).join(" ");
}

test("MSI Practice 1 matches the cheat sheet, including the clean replacement", () => {
  const { protocol, initial, source } = examples.msi;
  const trace = simulate(protocol, initial, source);
  assert.deepEqual(trace.steps.map(stepSummary), [
    ["0S 1S", "Miss", "Frame 00 Eviction + Send StM"],
    ["1M 1S", "", "Frame 01 Eviction"],
    ["1M I", "Coherence Miss", "Send LdM"],
    ["1M 1S", "Hit", ""],
    ["1M 1S", "", "Frame 01 Eviction"],
    ["1M I", "", "Send Data + WB"],
    ["1S I", "Miss", "Send LdM"],
    ["1S 0S", "Hit", "Send UpgM"],
    ["1M 0S", "", ""],
  ]);
  assert.equal(contents(trace.final), "1M 0S");
});

test("MESI Practice 2 models the silent store, dirty snoops, and write-back before refill", () => {
  const { protocol, initial, source } = examples.mesi;
  const trace = simulate(protocol, initial, source);
  assert.deepEqual(trace.steps.map(stepSummary), [
    ["0E 1M", "Hit", ""],
    ["0M 1M", "", "Send Data + WB"],
    ["0M 1S", "", "Send Data + WB"],
    ["0S 1S", "", "Frame 01 Eviction"],
    ["0S I", "Hit", "Send UpgM"],
    ["0M I", "Miss", "Send LdM"],
    ["0M 0E", "Miss", "WB + Frame 00 Eviction + Send LdM"],
    ["1S 0E", "", "Frame 00 Eviction"],
    ["I 0E", "Coherence Miss", "Send LdM"],
  ]);
  assert.equal(contents(trace.final), "1S 0E");
});

test("snoops use both index bits and the tag, ignoring an offset difference", () => {
  const trace = simulate("MSI", [{ tag: "0", state: "M" }, invalid], "0100 StM\n1000 StM\n0001 StM");
  assert.deepEqual(trace.steps.map(stepSummary), [
    ["0M I", "", ""], ["0M I", "", ""], ["0M I", "", "Send Data + WB + Frame 00 Eviction"],
  ]);
  assert.equal(contents(trace.final), "I I");
});

test("E supplies clean data; a peer upgrade cannot coexist with E or M", () => {
  for (const state of ["E", "M"]) {
    const trace = simulate("MESI", [{ tag: "0", state }, invalid], "0001 UpgM\n0000 LdM");
    assert.deepEqual(trace.steps[0].actions, ["Impossible"]);
    assert.equal(contents(trace.steps[0].after), `0${state} I`);
    assert.deepEqual(trace.steps[1].actions, state === "E" ? ["Send Data"] : ["Send Data", "WB"]);
    assert.equal(contents(trace.final), "0S I");
  }
  const exclusiveStoreSnoop = simulate("MESI", [{ tag: "0", state: "E" }, invalid], "0000 StM");
  assert.deepEqual(exclusiveStoreSnoop.steps[0].actions, ["Send Data", "Frame 00 Eviction"]);
  assert.equal(contents(exclusiveStoreSnoop.final), "I I");
});

test("miss classification tracks displacement separately from peer invalidation", () => {
  const justSnooped = simulate("MSI", empty, "0000 Ld\n0001 UpgM\n0010 Ld\n0001 Ld");
  assert.deepEqual(justSnooped.steps.map(({ missKind }) => missKind), ["Compulsory", undefined, "Compulsory", "Coherence"]);
  const conflict = simulate("MSI", empty, "0000 Ld\n0001 UpgM\n1000 Ld\n0000 Ld");
  assert.equal(conflict.steps.at(-1).missKind, "Conflict");
  const capacity = simulate("MSI", empty, "0000 Ld\n1000 Ld\n0010 Ld\n0000 Ld");
  assert.equal(capacity.steps.at(-1).missKind, "Capacity");
});

test("inputs validate frame indices and MESI load fills", () => {
  assert.throws(() => simulate("MSI", empty, "# header\n0111 Ld"), /Line 2: frame 11/);
  assert.throws(() => simulate("MSI", empty, "000 Ld"), /four-bit address/);
  assert.throws(() => simulate("MESI", empty, "0000 Ld"), /MESI load miss needs/);
  assert.throws(() => simulate("MESI", empty, "0000 LdM (E)"), /fill state applies to Ld only/);
  const trace = simulate("MESI", empty, "0000 ld (e) # exclusive fill\n0001 Ld");
  assert.equal(contents(trace.final), "0E I");
  assert.equal(trace.steps[1].outcome, "Hit");
});
