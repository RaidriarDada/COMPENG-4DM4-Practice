# Tomasulo simulator

Open `index.html` in a browser from this repository. The app runs offline with no installation or server. It uses the repository's `scorebaoad/styles.css` for the shared layout.

1. Use **Load example** to run a course example, or type or paste up to eight instructions, one per line. **Open file** accepts extensionless UTF-8 text. Both example files are also in `examples/`.
2. Choose a **Timing preset** and an integer from 1 through 360 for **Cycles**. Press **Run simulation**. Results are marked as a previous run after you edit the input.
3. Read DS, IS, X, W, and completion rank in **Instruction status**. A dash marks a stage outside the trace or one the instruction has yet to reach. X ends at the selected run limit if an instruction is still executing.
4. Select a register-table cycle or use **Cycle**, **Prev**, and **Next** to inspect the CDB and reservation stations for that cycle. **Show CDB history** lists broadcasts and idle cycles across the run. Expand **Stage decisions** to see stalls and arbitration for the inspected cycle.

## Timing presets

| Rule | Review Session 2 | Tutorial 08 |
| --- | --- | --- |
| Default trace | 10 cycles | 60 cycles |
| Stations | ALU, Load, Store, FPU1, FPU2 | ALU, Load, Multiplier, Divider |
| X latency | FP 2 cycles, integer/memory 1 | Load 1, FP add/sub 2, multiply 10, divide 40. Integer operations on the ALU take 1 cycle. |
| Issue | 1 per cycle. Already-ready instructions have priority over instructions just awakened by the CDB. Break remaining ties by program order. | Up to 2 per cycle, sufficient to reproduce the tutorial's simultaneous issue in cycle 8. Break ties by program order. |
| Reuse after W | Same-cycle dispatch | Dispatch in the following cycle |

Both presets dispatch at most one instruction per cycle, in order, and use one writeback slot with oldest-first arbitration. CDB results can wake IS in the same cycle. X starts in the cycle after IS and independent units can execute concurrently. Every station stays occupied through W. Stores use W for completion without a CDB broadcast. The Tutorial 08 layout has no store station.

## Worksheet notation

- `RS2` identifies a station. A reused station may produce different results over time. `[f0]·I1` and `[f0]·I3` distinguish two values produced for `f0`. `[f0]` is its initial value.
- In register status, a tag names the current pending writer. A dash means the register file holds the current value. In a reservation, **V1/V2** hold captured operands and **T1/T2** hold pending producer tags. Hover over register-status cells to inspect writer numbers or saved register-file values.
- A superseded writer can still broadcast to any waiting consumers. The register file takes the value only if that instruction still owns the architectural register. The station and tag tables show end-of-cycle state, after all clears and same-cycle dispatches.
- Addresses are symbolic expressions for the tutorial. The simulator tracks timing and register values by provenance. It does not evaluate arithmetic, access memory, or resolve memory-address aliasing.

Supported syntax includes `add`, `sub`, `addi`, `ldf`/`lw`/`ld`, `stf`/`sw`/`st`, and `addf`, `subf`, `mulf`, `divf` with `d` forms and `multf`/`multd` aliases. Registers such as `r0`, `f2`, and `$3` are case-insensitive. `r0` is writable as in Review Session 2. Use `4(r1)`, `X(r1)`, or `(r1)` for addresses. `addi` accepts a signed decimal or hex immediate with an optional `#`. The editor accepts blank lines, full-line `#` comments, and `;` or `//` line comments.

## Verification

Run `node --test tomasulo.test.js` with Node.js 18 or newer. The checks reproduce **Review Sessions 2 Solutions**, section “OoO – Tomasulo,” through cycle 10 and `tutorial_08_ooo_processors.pdf`, pp. 20–36, through cycle 60. They also check station reuse, CDB arbitration, and a late result whose destination has been superseded.
