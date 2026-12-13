# Cache coherence simulator

Open `index.html` in a browser. The simulator runs offline with no installation. It follows `MSI-MESI-Cheat-Sheet.pdf`, pp. 1–4, and includes both corrected practice traces.

1. Load **MSI · Practice 1** or **MESI · Practice 2**, or choose a protocol and enter the initial tag and state for each frame.
2. Enter one request per line, for example `1001 St`, `1011 LdM`, or `0011 Ld (E)`. Blank lines and `#` or `//` comments are accepted.
3. Run the trace. Each row shows the local cache **before** its request. Select a step to see its decoded address, transition, and reasoning. The **End** row gives the final state.

## Worksheet rules

- Addresses have one tag bit, two frame bits, and one offset bit. `1 00 1` selects tag `1`, frame `00`, and offset `1`. The two modeled frames are `00` and `01`. Local accesses to `10` or `11` receive a validation error, and snoops for those indices have no effect.
- `Ld` and `St` are local. `LdM`, `StM`, and `UpgM` are incoming snoops. The **Send** prefix marks an outgoing transaction in the results. A matched incoming `UpgM` against M or E is flagged as impossible and leaves the state unchanged.
- MESI load misses need `(S)` or `(E)` to describe whether a peer holds the block. The simulator tracks one cache and takes peer activity from the worksheet. Load hits keep their state regardless of the fill hint. MSI load misses fill S. Switching to MSI changes any initial E to S and treats fill hints as unused.
- A local replacement of M writes back dirty data before fetching the new block. A matched incoming `LdM` or `StM` sends data from M or E, with a write-back for M. State changes are shown separately from bus actions.
- Regular misses display **Miss** in the trace. Step detail distinguishes compulsory, conflict, and capacity misses. Preloaded blocks count as previously accessed, and frame `01` starts more recent than `00` if both are valid. A comparison cache with the same frame mapping tracks which blocks would remain without snoops. A fully associative two-line LRU cache distinguishes conflict and capacity misses.

## Verification

Run `node --test coherence.test.js` with Node.js 18 or newer. The tests cover all rows of both corrected traces, clean and dirty snoop responses, missing MESI fill hints, and miss classification.
