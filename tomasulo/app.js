"use strict";

// Keep the built-in examples available when index.html is opened as a local file.
const examples = {
  review: ["ldf f0, 4(r0)", "mulf f2, f1, f0", "ldf f0, 8(r0)", "divf f1, f2, f0", "stf f1, 12(r0)", "addi r0, r0, 32"],
  tutorial: ["ldf f6, 34(r2)", "ldf f2, 45(r3)", "mulf f0, f2, f4", "subd f8, f6, f2", "divd f10, f0, f6", "addd f6, f8, f2"],
};
const timingDescriptions = {
  review: "1 issue per cycle. FP takes 2 X cycles. Same-cycle W → DS. An already-ready instruction has issue priority over one awakened this cycle.",
  tutorial: "Up to 2 issues per cycle. X cycles: Load 1, add/sub 2, multiply 10, divide 40. Released stations are reusable next cycle.",
};

const byId = (id) => document.getElementById(id);
const editor = byId("source");
const gutter = byId("editor-lines");
const cycleInput = byId("cycles");
const preset = byId("preset");
const exampleMenu = byId("example");
const fileInput = byId("program-file");
const errorMessage = byId("input-error");
const inspector = byId("inspect-cycle");
const previousButton = byId("previous-cycle");
const nextButton = byId("next-cycle");
const toggleCdb = byId("toggle-cdb");
const instructionTable = byId("instruction-status");
const registerTable = byId("register-status");
const reservationTable = byId("reservation-status");
const cdbTable = byId("cdb-status");

let trace;
let lastRun;
let inspectedCycle = 1;
let showCdbHistory = false;
let importRevision = 0;

function updateEditor() {
  const lineCount = editor.value.split("\n").length;
  gutter.textContent = Array.from({ length: lineCount }, (_, index) => index + 1).join("\n");
  gutter.style.transform = `translateY(${-editor.scrollTop}px)`;
  const count = Tomasulo.countInstructions(editor.value);
  byId("program-count").textContent = `${count} ${count === 1 ? "instruction" : "instructions"}`;
}

function showError(text = "") {
  errorMessage.textContent = text;
  errorMessage.hidden = !text;
}

function updateRunStatus() {
  if (!trace) return;
  const stale = editor.value !== lastRun.source || cycleInput.value !== lastRun.cycles || preset.value !== lastRun.preset;
  byId("run-status").textContent = `${stale ? "Previous run · " : ""}${trace.completed} of ${trace.instructions.length} complete`;
}

function element(kind, text) {
  const node = document.createElement(kind);
  node.textContent = text;
  return node;
}

function heading(text, scope = "col") {
  const cell = element("th", text);
  cell.scope = scope;
  return cell;
}

function dataCell(value) {
  const cell = element("td", value ?? "—");
  if (value === null) cell.className = "empty";
  return cell;
}

function tableBody(table, labels) {
  table.replaceChildren();
  table.createTHead().insertRow().append(...labels.map((label) => heading(label)));
  return table.createTBody();
}

function stationTag(tag) {
  return tag === null ? null : `RS${tag}`;
}

function renderInstructions() {
  const body = tableBody(instructionTable, ["Instruction", "DS", "IS", "X", "W", "Completion"]);
  for (const { number, text, dispatch, issue, firstX, lastX, write, completion } of trace.instructions) {
    const name = heading("", "row");
    const numberLabel = element("span", number);
    numberLabel.className = "instruction-number";
    name.append(numberLabel, text);
    const stages = [[dispatch, dispatch], [issue, issue], [firstX, lastX], [write, write]];
    const cells = stages.map(([start, end]) => {
      const cell = dataCell(start === end ? start : `${start}–${end}`);
      if (start !== null) {
        cell.dataset.start = start;
        cell.dataset.end = end;
      }
      return cell;
    });
    body.insertRow().append(name, ...cells, dataCell(completion));
  }
}

function renderRegisters() {
  const body = tableBody(registerTable, ["Register"]);
  const columns = registerTable.tHead.rows[0];
  for (const { number } of trace.cycles) {
    const column = heading("");
    const button = element("button", number);
    button.type = "button";
    button.className = "cycle-button";
    button.dataset.cycle = number;
    button.setAttribute("aria-label", `Inspect cycle ${number}`);
    button.setAttribute("aria-pressed", "false");
    button.tabIndex = -1;
    button.addEventListener("click", () => selectCycle(number));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      selectCycle(number + (event.key === "ArrowLeft" ? -1 : 1));
      columns.cells[inspectedCycle].firstElementChild.focus({ preventScroll: true });
    });
    column.append(button);
    columns.append(column);
  }
  for (const register of trace.registers) {
    const row = body.insertRow();
    row.append(heading(register, "row"));
    for (const { registerStatus } of trace.cycles) {
      const { tag, instruction, value } = registerStatus[register];
      const cell = dataCell(stationTag(tag));
      cell.title = tag === null ? `Register file: ${value}` : `I${instruction} will write ${register}`;
      row.append(cell);
    }
  }
}

function renderReservations(snapshot) {
  const showAddress = lastRun.preset === "tutorial";
  const labels = ["Tag", "FU", "Busy", "Insn.", "Rdst", "V1", "V2", "T1", "T2"];
  if (showAddress) labels.push("Address");
  const body = tableBody(reservationTable, labels);
  for (const slot of snapshot.reservations) {
    const busy = slot.number !== null;
    const busyCell = dataCell(busy ? "Yes" : "No");
    busyCell.className = busy ? "busy" : "muted";
    const details = [busy ? `I${slot.number} · ${slot.opcode}` : null, slot.destination, ...slot.values, ...slot.tags.map(stationTag)];
    if (showAddress) details.push(slot.address);
    body.insertRow().append(heading(stationTag(slot.tag), "row"), dataCell(slot.unit), busyCell, ...details.map(dataCell));
  }
}

function renderCdb() {
  const body = tableBody(cdbTable, ["Cycle", "Tag", "Value", "Register file", "Consumers"]);
  const snapshots = showCdbHistory ? trace.cycles : [trace.cycles[inspectedCycle - 1]];
  for (const { number, broadcast } of snapshots) {
    const row = body.insertRow();
    if (showCdbHistory && number === inspectedCycle) row.className = "selected";
    const registerEffect = broadcast ? (broadcast.writesRegister ? `Writes ${broadcast.destination}` : "Superseded") : null;
    row.append(heading(number, "row"), dataCell(stationTag(broadcast?.tag ?? null)), dataCell(broadcast?.value ?? null),
      dataCell(registerEffect), dataCell(broadcast?.recipients.map((id) => `I${id}`).join(", ") || null));
  }
  const viewport = cdbTable.parentElement;
  const currentRow = body.querySelector(".selected");
  viewport.scrollTop = currentRow ? Math.max(0, currentRow.offsetTop - cdbTable.tHead.offsetHeight) : 0;
}

function highlightRegisterCycle(previous, cycle) {
  const headers = registerTable.tHead.rows[0].cells;
  const previousButton = headers[previous]?.firstElementChild;
  if (previousButton) {
    previousButton.setAttribute("aria-pressed", "false");
    previousButton.tabIndex = -1;
  }
  const currentButton = headers[cycle].firstElementChild;
  currentButton.setAttribute("aria-pressed", "true");
  currentButton.tabIndex = 0;
  for (const row of registerTable.tBodies[0].rows) {
    row.cells[previous]?.classList.remove("selected");
    row.cells[cycle].classList.add("selected");
  }
  const viewport = registerTable.parentElement;
  const column = headers[cycle].getBoundingClientRect();
  const frame = viewport.getBoundingClientRect();
  const visibleLeft = frame.left + headers[0].offsetWidth + 1;
  const visibleRight = frame.right - 1;
  if (column.left < visibleLeft) viewport.scrollLeft -= visibleLeft - column.left;
  else if (column.right > visibleRight) viewport.scrollLeft += column.right - visibleRight;
}

function selectCycle(value) {
  const previous = inspectedCycle;
  inspectedCycle = Number.isInteger(value) ? Math.max(1, Math.min(trace.cycles.length, value)) : previous;
  inspector.value = inspectedCycle;
  previousButton.disabled = inspectedCycle === 1;
  nextButton.disabled = inspectedCycle === trace.cycles.length;
  highlightRegisterCycle(previous, inspectedCycle);
  for (const cell of instructionTable.querySelectorAll("td[data-start]")) {
    cell.classList.toggle("selected", Number(cell.dataset.start) <= inspectedCycle && Number(cell.dataset.end) >= inspectedCycle);
  }
  const snapshot = trace.cycles[inspectedCycle - 1];
  renderCdb();
  renderReservations(snapshot);
  const events = snapshot.events.length ? snapshot.events : ["No dispatch, issue, or writeback decisions in this cycle."];
  byId("cycle-events").replaceChildren(...events.map((event) => element("li", event)));
}

function run() {
  showError();
  let result;
  try {
    result = Tomasulo.simulate(editor.value, preset.value, cycleInput.valueAsNumber);
  } catch (error) {
    showError(error.message);
    return;
  }
  trace = result;
  lastRun = { source: editor.value, cycles: cycleInput.value, preset: preset.value };
  inspector.max = trace.cycles.length;
  renderInstructions();
  renderRegisters();
  selectCycle(1);
  updateRunStatus();
}

function loadExample(name) {
  importRevision++;
  editor.value = examples[name].join("\n");
  editor.scrollTop = 0;
  preset.value = name;
  byId("preset-description").textContent = timingDescriptions[name];
  cycleInput.value = Tomasulo.profiles[name].defaultCycles;
  updateEditor();
  run();
}

cycleInput.max = Tomasulo.MAX_CYCLES;
byId("program-form").addEventListener("submit", (event) => { event.preventDefault(); run(); });
editor.addEventListener("input", () => {
  importRevision++;
  showError();
  updateEditor();
  updateRunStatus();
});
editor.addEventListener("scroll", () => { gutter.style.transform = `translateY(${-editor.scrollTop}px)`; });
cycleInput.addEventListener("input", () => { showError(); updateRunStatus(); });
preset.addEventListener("change", () => {
  byId("preset-description").textContent = timingDescriptions[preset.value];
  showError();
  updateRunStatus();
});
exampleMenu.addEventListener("change", () => {
  if (exampleMenu.value) loadExample(exampleMenu.value);
  exampleMenu.value = "";
});
inspector.addEventListener("change", () => selectCycle(inspector.valueAsNumber));
previousButton.addEventListener("click", () => selectCycle(inspectedCycle - 1));
nextButton.addEventListener("click", () => selectCycle(inspectedCycle + 1));
toggleCdb.addEventListener("click", () => {
  showCdbHistory = !showCdbHistory;
  toggleCdb.textContent = showCdbHistory ? "Show selected cycle" : "Show CDB history";
  toggleCdb.setAttribute("aria-expanded", String(showCdbHistory));
  renderCdb();
});
byId("open-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (!file) return;
  const revision = ++importRevision;
  try {
    const program = await file.text();
    if (revision !== importRevision) return;
    editor.value = program;
    editor.scrollTop = 0;
    showError();
    updateEditor();
    updateRunStatus();
    editor.focus();
  } catch {
    if (revision === importRevision) showError(`Could not read “${file.name}”.`);
  }
});

loadExample("review");
