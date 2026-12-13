"use strict";

const Coherence = (() => {
  const frames = ["00", "01"];
  const states = { MSI: ["I", "S", "M"], MESI: ["I", "S", "E", "M"] };
  const remoteRules = {
    S: { LdM: ["S", []], StM: ["I", []], UpgM: ["I", []] },
    E: { LdM: ["S", ["Send Data"]], StM: ["I", ["Send Data"]], UpgM: null },
    M: { LdM: ["S", ["Send Data", "WB"]], StM: ["I", ["Send Data", "WB"]], UpgM: null },
  };

  const examples = {
    msi: {
      protocol: "MSI",
      initial: [{ tag: "0", state: "S" }, { tag: "1", state: "S" }],
      source: "1000 St\n1010 UpgM\n1011 Ld\n1001 Ld\n1010 StM\n1001 LdM\n0011 Ld\n1001 St\n0000 StM",
    },
    mesi: {
      protocol: "MESI",
      initial: [{ tag: "0", state: "E" }, { tag: "1", state: "M" }],
      source: "0001 St\n1011 LdM\n0000 LdM\n1010 UpgM\n0000 St\n0011 Ld (E)\n1000 Ld (S)\n1001 StM\n1000 Ld (S)",
    },
  };

  function addresses(tag, frame) {
    return [`${tag}${frame}0`, `${tag}${frame}1`];
  }

  function parseRequests(source) {
    const operations = { ld: "Ld", st: "St", ldm: "LdM", stm: "StM", upgm: "UpgM" };
    return source.split(/\r?\n/).flatMap((line, index) => {
      const text = line.replace(/(?:#|\/\/).*$/, "").trim();
      if (!text) return [];
      const match = /^([01]{4})\s+(LdM|StM|UpgM|Ld|St)(?:\s*\(\s*([SE])\s*\))?$/i.exec(text);
      if (!match) {
        throw new Error(`Line ${index + 1}: use a four-bit address followed by Ld, St, LdM, StM, or UpgM.`);
      }
      const [, address, op, hint] = match;
      const operation = operations[op.toLowerCase()];
      if (hint && operation !== "Ld") {
        throw new Error(`Line ${index + 1}: a fill state applies to Ld only.`);
      }
      const tag = address[0];
      const frame = address.slice(1, 3);
      return [{
        address, tag, frame, index: frames.indexOf(frame), offset: address[3],
        operation, local: operation === "Ld" || operation === "St", fill: hint?.toUpperCase(), line: index + 1,
      }];
    });
  }

  function initialLines(protocol, initial) {
    if (!Object.hasOwn(states, protocol)) throw new Error("Choose MSI or MESI.");
    if (!Array.isArray(initial) || initial.length !== frames.length) {
      throw new Error("Provide initial states for frames 00 and 01.");
    }
    return initial.map(({ tag, state }, index) => {
      if (!states[protocol].includes(state)) {
        throw new Error(`Frame ${frames[index]}: ${state} is not a ${protocol} state.`);
      }
      if (state === "I") return { state, tag: null };
      if (tag !== "0" && tag !== "1") {
        throw new Error(`Frame ${frames[index]}: choose tag 0 or 1.`);
      }
      return { tag, state };
    });
  }

  function classifyMiss(request, history) {
    const { tag, index, frame } = request;
    const [block] = addresses(tag, frame);
    if (history.direct[index] === block) return "Coherence";
    if (!history.seen.has(block)) return "Compulsory";
    return history.lru.includes(block) ? "Conflict" : "Capacity";
  }

  function recordAccess(request, history) {
    const [block] = addresses(request.tag, request.frame);
    history.seen.add(block);
    history.direct[request.index] = block;
    history.lru = [...history.lru.filter((entry) => entry !== block), block].slice(-frames.length);
  }

  function localAccess(request, protocol, previous, history) {
    const { operation, tag, frame, fill, line } = request;
    const load = operation === "Ld";
    if (previous.state !== "I" && previous.tag === tag) {
      if (load || previous.state === "M") {
        return { next: previous, outcome: "Hit", actions: [], reason: "The matching block already has the required permission." };
      }
      const upgrade = previous.state === "S";
      return {
        next: { tag, state: "M" }, outcome: "Hit", actions: upgrade ? ["Send UpgM"] : [],
        reason: upgrade ? "The block is present in S. Request write permission before storing."
          : "The block is exclusive and clean. The store makes it M without a bus request.",
      };
    }

    if (load && protocol === "MESI" && !fill) {
      throw new Error(`Line ${line}: a MESI load miss needs Ld (S) if a peer has the block, or Ld (E) if none does.`);
    }
    const kind = classifyMiss(request, history);
    const state = load ? (protocol === "MESI" ? fill : "S") : "M";
    const actions = [];
    if (previous.state === "M") actions.push("WB");
    if (previous.state !== "I") actions.push(`Frame ${frame} Eviction`);
    actions.push(load ? "Send LdM" : "Send StM");
    const reasons = {
      Coherence: "The block would still be resident without a peer invalidation.",
      Compulsory: "This is the block’s first local access in the modeled history.",
      Conflict: "The index forced a replacement that a fully associative two-line cache would have avoided.",
      Capacity: "The block would also miss in a fully associative two-line cache using LRU.",
    };
    return {
      next: { tag, state }, outcome: kind === "Coherence" ? "Coherence Miss" : "Miss",
      missKind: kind, actions, reason: reasons[kind],
    };
  }

  function snoop(request, previous) {
    const { frame, operation, tag } = request;
    if (!previous || previous.state === "I" || previous.tag !== tag) {
      const reason = !previous ? `Frame ${frame} is outside the two modeled frames.`
        : previous.state === "I" ? "The indexed frame is invalid."
          : "The frame index matches but its resident tag differs.";
      return { next: previous, actions: [], reason };
    }

    const rule = remoteRules[previous.state][operation];
    if (!rule) {
      return {
        next: previous, actions: ["Impossible"],
        reason: `A peer issuing UpgM would already hold a shared copy, which cannot coexist with local ${previous.state}.`,
      };
    }
    const [state, response] = rule;
    const actions = state === "I" ? [...response, `Frame ${frame} Eviction`] : response;
    const reason = state === previous.state ? "A peer read can coexist with the local shared copy."
      : state === "S" ? `The local ${previous.state} copy supplies data and downgrades to S.`
        : "The peer requests exclusive write permission, so the matching local copy becomes invalid.";
    return { next: { state, tag: state === "I" ? null : tag }, actions, reason };
  }

  function simulate(protocol, initial, source) {
    let lines = initialLines(protocol, initial);
    const startingBlocks = lines.map(({ tag }, index) => tag === null ? null : addresses(tag, frames[index])[0]);
    const preloaded = startingBlocks.filter((block) => block !== null);
    // Both shadow caches see local accesses only, so a snoop cannot create a conflict or capacity miss.
    const history = { direct: startingBlocks, seen: new Set(preloaded), lru: preloaded };

    const steps = parseRequests(source).map((request) => {
      const { index, frame, local, line } = request;
      const before = lines;
      if (local && index === -1) {
        throw new Error(`Line ${line}: frame ${frame} is outside this worksheet. Use frame 00 or 01 for local accesses.`);
      }
      const result = local ? localAccess(request, protocol, lines[index], history) : snoop(request, lines[index]);
      if (local) recordAccess(request, history);
      lines = lines.map((entry, slot) => slot === index ? result.next : entry);
      return {
        request, before, after: lines, outcome: result.outcome ?? "", actions: result.actions,
        reason: result.reason, missKind: result.missKind,
      };
    });
    return { protocol, steps, final: lines };
  }

  return { addresses, examples, frames, states, simulate };
})();

if (typeof module === "object" && module.exports) module.exports = Coherence;
