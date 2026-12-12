# Scoreboarding simulator

Open `index.html` in a browser. The simulator runs offline with no server or package installation.

1. Type or paste up to eight instructions, one per line. **Open file** also accepts an extensionless UTF-8 text file. The `examples` folder has two files you can import.
2. Set **Cycles** to a whole number from 1 through 15 and select **Run simulation**. **Load example** runs either built-in example immediately.
3. Use **Cycle**, the arrow buttons, or a cycle column heading to inspect the five reservation rows for that cycle. **All cycles** shows the full reservation trace. Edited input marks displayed results as the previous run until you run again.

## Instruction set

| Instructions | Example syntax | Unit |
| --- | --- | --- |
| `add` | `add r3, r1, r2` | ALU |
| `addi` | `addi r1, r1, #4` | ALU |
| `ldf`, `lw` | `ldf f0, 4(r1)` | Load |
| `stf`, `sw` | `stf f0, Z(r1)` | Store |
| `addf`, `subf`, `mulf`, `divf` | `mulf f4, f0, f2` | FPU1 or FPU2 |

FP arithmetic also accepts `addd`, `subd`, `muld`, `divd`, and `multf`. Registers such as `r0`, `f2`, and `$3` are case-insensitive. `r0` is writable, as in Review Session 1. An address can use a signed integer offset, a symbolic offset such as `X`, or just a base such as `(r1)`. Integer immediates accept decimal and hex with an optional `#`. Blank lines and full-line `#` comments are allowed. `;` and `//` start end-of-line comments.

## Timing model

- Dispatch is in program order and reserves one compatible unit. It waits for a free unit and checks WAW on the destination before capturing source tags and setting the destination tag.
- At most one instruction enters each of DS, IS, and W per cycle. The oldest eligible instruction wins issue and writeback. Independent units can overlap in X, as they do in Review Session 1.
- IS reads both operands together once their RAW tags have cleared. X starts in the following cycle. The ALU, load, and store take one execution cycle each. Each FPU takes two cycles, including when running the lecture program.
- W can clear a RAW tag for same-cycle IS and release a slot or clear a destination tag for same-cycle DS. Before a younger writer can write, older instructions must already have read the old value. Since writes precede reads, an older read during cycle N only releases a conflicting younger write in cycle N + 1.
- The register and FU tables show end-of-cycle state. A unit remains busy until W, including when execution has finished and writeback is stalled. A store uses W for completion and has no destination register. The simulator models timing and register dependencies. It does not compute operand values or analyze memory-address aliasing.

The Review Session 1 instruction timing and register tags match the course answer for cycles 1–10. The reservation rows apply updates consistently at the end of each cycle. In particular, ALU stays busy in cycles 9–10 while it still owns the pending `r0` write.

## Verification

Run `node --test scoreboard.test.js` with Node.js 18 or newer. The tests cover the review trace, the lecture program under Review 1 timing, issue and writeback priority, WAR on an unread operand, and input bounds.
