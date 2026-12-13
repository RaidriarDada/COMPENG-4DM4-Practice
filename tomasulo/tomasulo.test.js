"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { MAX_CYCLES, simulate } = require("./tomasulo.js");

function example(file) {
  return readFileSync(join(__dirname, "examples", file), "utf8");
}

function timing(result) {
  return result.instructions.map(({ dispatch, issue, firstX, lastX, write, completion }) =>
    [dispatch, issue, firstX, lastX, write, completion]);
}

test("Review 2 matches all six rows and the four broadcasts through cycle 10", () => {
  const trace = simulate(example("review-2"), "review", 10);
  assert.deepEqual(timing(trace), [
    [1, 2, 3, 3, 4, 1], [2, 4, 5, 6, 7, 2], [4, 5, 6, 6, 8, 3],
    [5, 9, 10, 10, null, null], [6, null, null, null, null, null], [7, 8, 9, 9, 10, 4],
  ]);
  assert.deepEqual(trace.cycles.flatMap(({ number, broadcast }) => broadcast ? [[number, broadcast.tag, broadcast.value]] : []),
    [[4, 2, "[f0]·I1"], [7, 4, "[f2]·I2"], [8, 2, "[f0]·I3"], [10, 1, "[r0]·I6"]]);
  const fourth = trace.cycles[3];
  assert.deepEqual(fourth.registerStatus.f0, { tag: 2, instruction: 3, value: "[f0]·I1" });
  assert.deepEqual(fourth.broadcast.recipients, [2]);
  assert.deepEqual(fourth.reservations.find(({ tag }) => tag === 4).values, ["[f1]", "[f0]·I1"]);
  assert.deepEqual(trace.cycles[6].reservations.find(({ tag }) => tag === 5).tags, [null, 2]);
  const eighth = trace.cycles[7];
  assert.deepEqual(eighth.reservations.find(({ tag }) => tag === 5).values, ["[f2]·I2", "[f0]·I3"]);
  assert.ok(eighth.events.includes("IS wait · I4 yields to an already-ready instruction."));
  assert.deepEqual(trace.cycles[9].reservations.find(({ tag }) => tag === 3).values, [null, "[r0]"]);
});

test("Tutorial 08 matches the full 60-cycle trace, parallel issue and saved divide operand", () => {
  const trace = simulate(example("tutorial-08"), "tutorial", 60);
  assert.deepEqual(timing(trace), [
    [1, 2, 3, 3, 4, 1], [5, 6, 7, 7, 8, 2], [6, 8, 9, 18, 19, 5],
    [7, 8, 9, 10, 11, 3], [8, 19, 20, 59, 60, 6], [12, 13, 14, 15, 16, 4],
  ]);
  assert.equal(trace.cycles[15].registerStatus.f6.value, "[f6]·I6");
  const divide = trace.cycles[18].reservations.find(({ unit }) => unit === "Divider");
  assert.deepEqual(divide.values, ["[f0]·I3", "[f6]·I1"]);
  assert.deepEqual(divide.tags, [null, null]);
  assert.equal(trace.completed, 6);
});

test("a superseded result can wake an older reader and preserve the newest rename", () => {
  const source = `ldf f0, X(r1)
mulf f4, f0, f2
stf f4, Z(r1)
addi r1, r1, #4
ldf f0, X(r1)
mulf f4, f0, f2
stf f4, Z(r1)`;
  const trace = simulate(source, "review", 15);
  const seventh = trace.cycles[6];
  assert.deepEqual(seventh.broadcast, { tag: 4, instruction: 2, value: "[f4]·I2", destination: "f4",
    writesRegister: false, recipients: [3] });
  assert.equal(seventh.registerStatus.f4.instruction, 6);
  assert.deepEqual(seventh.reservations.find(({ tag }) => tag === 3).values, ["[f4]·I2", "[r1]"]);
  assert.equal(trace.cycles[9].broadcast.value, "[f0]·I5");
  assert.equal(trace.cycles[14].broadcast, null);
  assert.equal(trace.completed, 7);
});

test("an older result also leaves the register alone after a younger writer has finished", () => {
  const source = "ldf f3, 0(r0)\nmulf f0, f3, f4\naddf f0, f5, f6";
  const trace = simulate(source, "review", 8);
  assert.equal(trace.cycles[6].broadcast.instruction, 3);
  assert.equal(trace.cycles[7].broadcast.instruction, 2);
  assert.equal(trace.cycles[7].broadcast.writesRegister, false);
  assert.deepEqual(trace.cycles[7].registerStatus.f0, { tag: null, instruction: null, value: "[f0]·I3" });
});

test("accepts extensionless worksheet syntax and validates programs, presets and cycle bounds", () => {
  const trace = simulate("# program\r\nADDI R01, r1, #0x4 ; increment\r\nSW R1, -4(r2)", "review", 3);
  assert.deepEqual(trace.registers, ["r1", "r2"]);
  assert.deepEqual(timing(trace), [[1, 2, 3, 3, null, null], [2, null, null, null, null, null]]);
  assert.equal(trace.cycles[2].reservations.find(({ tag }) => tag === 3).address, "-4 + [r2]");
  assert.throws(() => simulate("stf f0, 0(r0)", "tutorial", 60), /Line 1.*no station/);
  assert.throws(() => simulate("\nldf f0, 0(r0", "review", 10), /Line 2.*Expected an address/);
  assert.throws(() => simulate("addi r1, r1, r2", "review", 10), /Expected an integer/);
  assert.throws(() => simulate("add r1, r1, r3\n".repeat(9), "review", 10), /between 1 and 8/);
  assert.throws(() => simulate("", "review", 10), /between 1 and 8/);
  assert.throws(() => simulate("add r1, r1, r3", "bogus", 10), /timing preset/);
  assert.throws(() => simulate("add r1, r1, r3", "review", MAX_CYCLES + 1), /whole number/);
});
