"use strict";

const Tomasulo = (() => {
  const MAX_INSTRUCTIONS = 8;
  const MAX_CYCLES = 360;
  const profiles = {
    review: {
      title: "Review Session 2",
      defaultCycles: 10,
      issueWidth: 1,
      preferAlreadyReady: true,
      dispatchOnRelease: true,
      slots: [
        { tag: 1, unit: "ALU", accepts: ["integer"] },
        { tag: 2, unit: "Load", accepts: ["load"] },
        { tag: 3, unit: "Store", accepts: ["store"] },
        { tag: 4, unit: "FPU1", accepts: ["add", "multiply", "divide"] },
        { tag: 5, unit: "FPU2", accepts: ["add", "multiply", "divide"] },
      ],
      latency: { integer: 1, load: 1, store: 1, add: 2, multiply: 2, divide: 2 },
    },
    tutorial: {
      title: "Tutorial 08",
      defaultCycles: 60,
      issueWidth: 2,
      preferAlreadyReady: false,
      dispatchOnRelease: false,
      slots: [
        { tag: 1, unit: "ALU", accepts: ["integer", "add"] },
        { tag: 2, unit: "Load", accepts: ["load"] },
        { tag: 3, unit: "Multiplier", accepts: ["multiply"] },
        { tag: 4, unit: "Divider", accepts: ["divide"] },
      ],
      latency: { integer: 1, load: 1, add: 2, multiply: 10, divide: 40 },
    },
  };
  const operations = new Map([
    ["add", "integer"], ["sub", "integer"], ["addi", "integer"],
    ["ldf", "load"], ["lw", "load"], ["ld", "load"], ["stf", "store"], ["sw", "store"], ["st", "store"],
    ["addf", "add"], ["subf", "add"], ["addd", "add"], ["subd", "add"],
    ["mulf", "multiply"], ["multf", "multiply"], ["muld", "multiply"], ["multd", "multiply"],
    ["divf", "divide"], ["divd", "divide"],
  ]);
  const registerPattern = /^(?:[rf]\d+|\$\d+)$/i;
  const immediatePattern = /^[+-]?(?:\d+|0x[\da-f]+)$/i;
  const addressPattern = /^(.*?)\(\s*((?:[rf]\d+|\$\d+))\s*\)$/i;
  const registerOrder = new Intl.Collator("en", { numeric: true });

  function programLines(source) {
    return source.split(/\r\n?|\n/)
      .map((line, index) => ({ line: index + 1, text: line.split(/\/\/|;/, 1)[0].trim() }))
      .filter(({ text }) => text && !text.startsWith("#"));
  }

  function register(token) {
    if (!registerPattern.test(token)) throw new Error(`Expected a register such as r1 or f0, found “${token}”.`);
    return token.toLowerCase().replace(/^([rf$])0+(?=\d)/, "$1");
  }

  function parseInstruction(text, profile) {
    const [op] = text.split(/\s+/, 1);
    const opcode = op.toLowerCase();
    const type = operations.get(opcode);
    if (!type) throw new Error(`Unsupported instruction “${op}”.`);
    if (!profile.slots.some(({ accepts }) => accepts.includes(type))) {
      throw new Error(`${profile.title} has no station for ${opcode}.`);
    }
    const parts = text.slice(op.length).trim().split(/\s*,\s*/);
    const memory = type === "load" || type === "store";
    const operandCount = memory ? 2 : 3;
    if (parts.length !== operandCount || parts.some((part) => !part)) {
      throw new Error(`${opcode} needs ${operandCount} comma-separated operands.`);
    }

    const first = register(parts[0]);
    const destination = type === "store" ? null : first;
    let sources;
    let offset = null;
    if (memory) {
      const address = parts[1].match(addressPattern);
      offset = address?.[1].trim();
      if (!address || (offset && !immediatePattern.test(offset) && !/^[a-z_]\w*$/i.test(offset))) {
        throw new Error(`Expected an address such as 4(r0) or X(r1), found “${parts[1]}”.`);
      }
      sources = [type === "store" ? first : null, register(address[2])];
    } else if (opcode === "addi") {
      sources = [null, register(parts[1])];
      if (!immediatePattern.test(parts[2].replace(/^#\s*/, ""))) {
        throw new Error(`Expected an integer immediate, found “${parts[2]}”.`);
      }
    } else {
      sources = [register(parts[1]), register(parts[2])];
    }
    return { text: `${opcode} ${parts.join(", ")}`, opcode, type, destination, sources, offset, latency: profile.latency[type] };
  }

  function parseProgram(source, profile) {
    const lines = programLines(source);
    if (lines.length < 1 || lines.length > MAX_INSTRUCTIONS) {
      throw new Error(`Enter between 1 and ${MAX_INSTRUCTIONS} instructions.`);
    }
    return lines.map(({ text, line }, index) => {
      try {
        const instruction = parseInstruction(text, profile);
        return { ...instruction, number: index + 1, station: null, operands: [],
          dispatch: null, issue: null, firstX: null, lastX: null, write: null, completion: null,
          value: instruction.destination ? `[${instruction.destination}]·I${index + 1}` : null };
      } catch (error) {
        throw new Error(`Line ${line} · ${error.message}`);
      }
    });
  }

  function sourceOperand(source, registerFile, writers) {
    const producer = writers.get(source) ?? null;
    return { producer, value: producer ? null : registerFile.get(source) ?? null };
  }

  function reservationSnapshot(station, row) {
    const operands = row?.operands ?? [];
    const baseOperand = operands[1];
    let address = null;
    if (row && row.offset !== null) {
      const base = baseOperand.producer ? `RS${baseOperand.producer.station.tag}` : baseOperand.value;
      address = row.offset ? `${row.offset} + ${base}` : base;
    }
    return {
      tag: station.tag, unit: station.unit, number: row?.number ?? null, opcode: row?.opcode ?? null,
      destination: row?.destination ?? null, address,
      values: [operands[0]?.value ?? null, operands[1]?.value ?? null],
      tags: [operands[0]?.producer?.station.tag ?? null, operands[1]?.producer?.station.tag ?? null],
    };
  }

  function simulate(source, profileId, cycleLimit) {
    if (!Object.hasOwn(profiles, profileId)) throw new Error("Choose a timing preset.");
    if (!Number.isInteger(cycleLimit) || cycleLimit < 1 || cycleLimit > MAX_CYCLES) {
      throw new Error(`Choose a whole number from 1 to ${MAX_CYCLES} for the cycle count.`);
    }
    const profile = profiles[profileId];
    const rows = parseProgram(source, profile);
    const registers = [...new Set(rows.flatMap(({ destination, sources }) => [destination, ...sources]).filter(Boolean))]
      .sort(registerOrder.compare);
    const registerFile = new Map(registers.map((name) => [name, `[${name}]`]));
    const writers = new Map();
    const occupied = new Map();
    const cycles = [];
    let head = 0;
    let completed = 0;

    for (let cycle = 1; cycle <= cycleLimit; cycle++) {
      const occupiedAtStart = new Set(occupied.keys());
      const events = [];
      const awakened = new Set();
      let broadcast = null;
      const finished = rows.filter((row) => row.write === null && row.lastX !== null && row.lastX < cycle);
      const [writing, ...waitingToWrite] = finished;
      if (writing) {
        // A station tag is reusable. Compare producer identity before making the slot available to DS.
        writing.write = cycle;
        writing.completion = ++completed;
        occupied.delete(writing.station.tag);
        if (writing.destination) {
          const writesRegister = writers.get(writing.destination) === writing;
          if (writesRegister) {
            registerFile.set(writing.destination, writing.value);
            writers.delete(writing.destination);
          }
          for (const reader of occupied.values()) {
            for (const operand of reader.operands) {
              if (operand.producer === writing) {
                operand.value = writing.value;
                operand.producer = null;
                awakened.add(reader);
              }
            }
          }
          broadcast = { tag: writing.station.tag, instruction: writing.number, value: writing.value,
            destination: writing.destination, writesRegister, recipients: [...awakened].map(({ number }) => number) };
          events.push(`W · I${writing.number} broadcasts on RS${writing.station.tag}. ${writesRegister
            ? `${writing.destination} is updated.` : `A newer writer owns ${writing.destination}.`}`);
        } else {
          events.push(`W · I${writing.number} completes the store and frees RS${writing.station.tag}.`);
        }
        for (const row of waitingToWrite) {
          events.push(`W wait · I${row.number} waits for the writeback slot.`);
        }
      }

      const waitingToIssue = rows.filter((row) => row.dispatch !== null && row.issue === null);
      const ready = waitingToIssue.filter((row) => row.operands.every(({ producer }) => producer === null));
      if (profile.preferAlreadyReady) ready.sort((a, b) => Number(awakened.has(a)) - Number(awakened.has(b)) || a.number - b.number);
      const issuing = ready.slice(0, profile.issueWidth);
      for (const row of issuing) {
        row.issue = cycle;
        row.firstX = cycle + 1;
        row.lastX = cycle + row.latency;
        events.push(`IS · I${row.number} issues.`);
      }
      for (const row of waitingToIssue.filter(({ issue }) => issue === null)) {
        const tags = [...new Set(row.operands.map(({ producer }) => producer?.station.tag).filter(Boolean))];
        let reason = "waits for an issue slot";
        if (tags.length) {
          reason = `waits for ${tags.map((tag) => `RS${tag}`).join(" and ")}`;
        } else if (profile.preferAlreadyReady && awakened.has(row) && issuing.some((issued) => !awakened.has(issued))) {
          reason = "yields to an already-ready instruction";
        }
        events.push(`IS wait · I${row.number} ${reason}.`);
      }

      const next = rows[head];
      if (next) {
        const busyTags = profile.dispatchOnRelease ? occupied : occupiedAtStart;
        const station = profile.slots.find(({ accepts, tag }) => accepts.includes(next.type) && !busyTags.has(tag));
        if (station) {
          next.station = station;
          next.dispatch = cycle;
          next.operands = next.sources.map((name) => sourceOperand(name, registerFile, writers));
          if (next.destination) writers.set(next.destination, next);
          occupied.set(station.tag, next);
          head++;
          events.push(`DS · I${next.number} reserves RS${station.tag}.`);
        } else {
          events.push(`DS wait · I${next.number} needs an available compatible station.`);
        }
      }

      cycles.push({ number: cycle, broadcast, events,
        registerStatus: Object.fromEntries(registers.map((name) => {
          const writer = writers.get(name);
          return [name, { tag: writer?.station.tag ?? null, instruction: writer?.number ?? null, value: registerFile.get(name) }];
        })),
        reservations: profile.slots.map((station) => reservationSnapshot(station, occupied.get(station.tag))),
      });
    }

    const instructions = rows.map(({ number, text, dispatch, issue, firstX, lastX, write, completion }) => ({
      number, text, dispatch, issue, write, completion,
      firstX: firstX !== null && firstX <= cycleLimit ? firstX : null,
      lastX: firstX !== null && firstX <= cycleLimit ? Math.min(lastX, cycleLimit) : null,
    }));
    return { instructions, registers, cycles, completed };
  }

  return { MAX_CYCLES, profiles, countInstructions: (source) => programLines(source).length, simulate };
})();

if (typeof module === "object" && module.exports) module.exports = Tomasulo;
