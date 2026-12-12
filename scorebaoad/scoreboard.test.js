"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { simulate } = require("./scoreboard.js");

function example(name) {
  return readFileSync(join(__dirname, "examples", name), "utf8");
}

test("reproduces the ten Review Session 1 instruction rows and register snapshots", () => {
  const result = simulate(example("review-1"), 10);
  assert.deepEqual(result.instructions.map(({ dispatch, issue, execute, write, completion }) =>
    [dispatch, issue, execute, write, completion]), [
    [1, 2, [3], 4, 1], [2, 4, [5, 6], 7, 2], [4, 5, [6], 8, 3],
    [5, 8, [9, 10], null, null], [6, null, [], null, null], [7, 9, [10], null, null],
  ]);
  assert.deepEqual(result.registers, ["f0", "f1", "f2", "r0"]);
  assert.deepEqual(result.cycles.map(({ registerTags }) => Object.values(registerTags)), [
    ["Load", null, null, null], ["Load", null, "FPU1", null], ["Load", null, "FPU1", null],
    ["Load", null, "FPU1", null], ["Load", "FPU2", "FPU1", null], ["Load", "FPU2", "FPU1", null],
    ["Load", "FPU2", null, "ALU"], [null, "FPU2", null, "ALU"],
    [null, "FPU2", null, "ALU"], [null, "FPU2", null, "ALU"],
  ]);
  const [alu, load, store, fp1, fp2] = result.cycles[6].reservations;
  assert.equal(alu.number, 6);
  assert.equal(load.number, 3);
  assert.deepEqual(store.tags, ["FPU2", null]);
  assert.equal(fp1.busy, false);
  assert.deepEqual(fp2.tags, [null, "Load"]);
  assert.equal(result.cycles[9].reservations[0].busy, true);
});

test("protects the SAX store's ready but unread r1 and applies the two-cycle Review 1 FP timing", () => {
  const result = simulate(example("lecture-sax"), 15);
  assert.deepEqual(result.instructions.map(({ dispatch, issue, write }) => [dispatch, issue, write]), [
    [1, 2, 4], [2, 4, 7], [3, 7, 9], [4, 5, 8],
    [5, 8, 10], [7, 10, 13], [9, 13, 15],
  ]);
  assert.deepEqual(result.cycles[5].reservations.find(({ unit }) => unit === "Store").tags, ["FPU1", null]);
  assert.equal(result.completed, 7);
});

test("picks the oldest eligible issue even when the younger instruction has the first FPU slot", () => {
  const result = simulate(`mulf f7, f5, f6
ldf f0, 0(r1)
divf f2, f0, f3
addf f4, f0, f5`, 15);
  assert.equal(result.instructions[1].write, 6);
  assert.equal(result.instructions[2].issue, 6);
  assert.equal(result.instructions[3].issue, 7);
  assert.equal(result.cycles[4].reservations.find(({ unit }) => unit === "FPU1").number, 4);
});

test("keeps register tags canonical and caps execution at the selected cycle", () => {
  const result = simulate("# Example\r\nADDI R01, r1, #0x4 ; increment\r\n\r\nSW R1, -4(r2)", 3);
  assert.deepEqual(result.registers, ["r1", "r2"]);
  assert.deepEqual(result.instructions.map(({ dispatch, issue, execute, write }) =>
    [dispatch, issue, execute, write]), [[1, 2, [3], null], [2, null, [], null]]);
  assert.deepEqual(result.cycles[2].reservations.find(({ unit }) => unit === "Store").tags, ["ALU", null]);
  assert.equal(result.completed, 0);
});

test("validates invalid instruction text, program length and cycle count", () => {
  assert.equal(simulate("add r1, r2, r3\n".repeat(8), 15).instructions.length, 8);
  assert.throws(() => simulate("\n jmp r0", 15), /Line 2.*jmp/);
  assert.throws(() => simulate("ldf f0, 4(f0", 15), /Expected an address/);
  assert.throws(() => simulate("addi r1, r1, r2", 15), /integer immediate/);
  assert.throws(() => simulate("add r1, r2, r3\n".repeat(9), 15), /between 1 and 8/);
  assert.throws(() => simulate("", 15), /between 1 and 8/);
  assert.throws(() => simulate("add r1, r2, r3", 16), /from 1 to 15/);
  assert.throws(() => simulate("add r1, r2, r3", 2.5), /whole number/);
});
