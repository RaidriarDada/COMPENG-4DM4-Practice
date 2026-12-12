"use strict";

const Scoreboard = (() => {
  const MIN_CYCLES = 1;
  const MAX_CYCLES = 15;
  const MAX_INSTRUCTIONS = 8;
  const unitsByType = {
    alu: ["ALU"],
    load: ["Load"],
    store: ["Store"],
    fp: ["FPU1", "FPU2"],
  };
  const functionalUnits = Object.values(unitsByType).flat();
  const operations = new Map([
    ["add", "alu"], ["addi", "alu"], ["ldf", "load"], ["stf", "store"],
    ["addf", "fp"], ["subf", "fp"], ["mulf", "fp"], ["divf", "fp"],
    ["lw", "load"], ["sw", "store"],
    ["addd", "fp"], ["subd", "fp"], ["muld", "fp"], ["divd", "fp"], ["multf", "fp"],
  ]);
  const registerPattern = /^(?:[rf]\d+|\$\d+)$/i;
  const immediatePattern = /^[+-]?(?:\d+|0x[\da-f]+)$/i;
  const addressPattern = /^(.*?)\(\s*((?:[rf]\d+|\$\d+))\s*\)$/i;
  const registerOrder = new Intl.Collator("en", { numeric: true });

  function readRegister(token) {
    if (!registerPattern.test(token)) {
      throw new Error(`Expected a register such as r1 or f0, found “${token}”.`);
    }
    return token.toLowerCase().replace(/^([rf$])0+(?=\d)/, "$1");
  }

  function readBase(address) {
    const match = address.match(addressPattern);
    const offset = match?.[1].trim();
    if (!match || (offset && !immediatePattern.test(offset) && !/^[a-z_]\w*$/i.test(offset))) {
      throw new Error(`Expected an address such as 4(r0) or X(r1), found “${address}”.`);
    }
    return readRegister(match[2]);
  }

  function parseInstruction(text) {
    const [opcodeText] = text.split(/\s+/, 1);
    const opcode = opcodeText.toLowerCase();
    const type = operations.get(opcode);
    if (!type) throw new Error(`Unsupported instruction “${opcodeText}”.`);

    const operands = text.slice(opcodeText.length).trim().split(/\s*,\s*/);
    const memory = type === "load" || type === "store";
    const operandCount = memory ? 2 : 3;
    if (operands.length !== operandCount || operands.some((operand) => !operand)) {
      throw new Error(`${opcode} needs ${operandCount} comma-separated operands.`);
    }

    let destination = null;
    let sources;
    if (type === "load") {
      destination = readRegister(operands[0]);
      sources = [null, readBase(operands[1])];
    } else if (type === "store") {
      sources = [readRegister(operands[0]), readBase(operands[1])];
    } else if (opcode === "addi") {
      destination = readRegister(operands[0]);
      sources = [null, readRegister(operands[1])];
      if (!immediatePattern.test(operands[2].replace(/^#\s*/, ""))) {
        throw new Error(`Expected an integer immediate, found “${operands[2]}”.`);
      }
    } else {
      destination = readRegister(operands[0]);
      sources = [readRegister(operands[1]), readRegister(operands[2])];
    }

    return { text: `${opcode} ${operands.join(", ")}`, opcode, type, destination, sources,
      latency: type === "fp" ? 2 : 1 };
  }

  function programLines(source) {
    return source.split(/\r\n?|\n/)
      .map((line, index) => ({ number: index + 1, text: line.split(/\/\/|;/, 1)[0].trim() }))
      .filter(({ text }) => text && !text.startsWith("#"));
  }

  function parseProgram(source) {
    const lines = programLines(source);
    if (lines.length < 1 || lines.length > MAX_INSTRUCTIONS) {
      throw new Error(`Enter between 1 and ${MAX_INSTRUCTIONS} instructions.`);
    }
    return lines.map(({ text, number }) => {
      try {
        return parseInstruction(text);
      } catch (error) {
        throw new Error(`Line ${number} · ${error.message}`);
      }
    });
  }

  function simulate(source, cycleLimit) {
    if (!Number.isInteger(cycleLimit) || cycleLimit < MIN_CYCLES || cycleLimit > MAX_CYCLES) {
      throw new Error(`Choose a whole number from ${MIN_CYCLES} to ${MAX_CYCLES} for the cycle count.`);
    }

    const rows = parseProgram(source).map((instruction, index) => ({
      ...instruction, number: index + 1, unit: null, tags: [null, null],
      dispatch: null, issue: null, execute: [], write: null, completion: null,
    }));
    const registers = [...new Set(rows.flatMap((row) => [row.destination, ...row.sources]).filter(Boolean))]
      .sort(registerOrder.compare);
    const writers = new Map();
    const slots = new Map();
    const cycles = [];
    let nextToDispatch = 0;
    let completed = 0;

    for (let cycle = 1; cycle <= cycleLimit; cycle++) {
      // W precedes reads. A younger write must preserve every older unread source.
      const writing = rows.find((row) => row.write === null && row.execute.length === row.latency
        && (!row.destination || !rows.some((older) => older.number < row.number
          && older.dispatch !== null && older.issue === null && older.sources.includes(row.destination))));
      if (writing) {
        writing.write = cycle;
        writing.completion = ++completed;
        slots.delete(writing.unit);
        if (writing.destination) writers.delete(writing.destination);
        for (const row of slots.values()) {
          row.tags = row.tags.map((producer) => producer === writing ? null : producer);
        }
      }

      // Multiple occupied FUs may spend this cycle in X. A new issue starts X next cycle.
      for (const row of slots.values()) {
        if (row.issue !== null && row.execute.length < row.latency) row.execute.push(cycle);
      }

      const issuing = rows.find((row) => row.dispatch !== null && row.issue === null && row.tags.every((tag) => tag === null));
      if (issuing) issuing.issue = cycle;

      // DS stays in program order. Capture sources before reserving a destination.
      const next = rows[nextToDispatch];
      if (next && !writers.has(next.destination)) {
        const unit = unitsByType[next.type].find((name) => !slots.has(name));
        if (unit) {
          next.unit = unit;
          next.dispatch = cycle;
          next.tags = next.sources.map((register) => writers.get(register) ?? null);
          slots.set(unit, next);
          if (next.destination) writers.set(next.destination, next);
          nextToDispatch++;
        }
      }

      cycles.push({
        number: cycle,
        registerTags: Object.fromEntries(registers.map((register) => [register, writers.get(register)?.unit ?? null])),
        reservations: functionalUnits.map((unit) => {
          const row = slots.get(unit);
          return {
            unit, busy: Boolean(row),
            instruction: row?.opcode ?? null,
            number: row?.number ?? null,
            destination: row?.destination ?? null,
            sources: row?.sources ?? [null, null],
            tags: row ? row.tags.map((producer) => producer?.unit ?? null) : [null, null],
          };
        }),
      });
    }

    const instructions = rows.map(({ number, text, dispatch, issue, execute, write, completion }) =>
      ({ number, text, dispatch, issue, execute, write, completion }));
    return { instructions, registers, cycles, completed };
  }

  return { MIN_CYCLES, MAX_CYCLES, countInstructions: (source) => programLines(source).length, simulate };
})();

if (typeof module === "object" && module.exports) module.exports = Scoreboard;
