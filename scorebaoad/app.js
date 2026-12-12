"use strict";

const examples = {
  sax: {
    cycles: 15,
    source: [
      "ldf f0, X(r1)", "mulf f4, f0, f2", "stf f4, Z(r1)", "addi r1, r1, #4",
      "ldf f0, X(r1)", "mulf f4, f0, f2", "stf f4, Z(r1)",
    ].join("\n"),
  },
  review: {
    cycles: 10,
    source: [
      "ldf f0, 4(r0)", "mulf f2, f1, f0", "ldf f0, 8(r0)",
      "divf f1, f2, f0", "stf f1, 12(r0)", "addi r0, r0, 32",
    ].join("\n"),
  },
};

const byId = (id) => document.getElementById(id);
const editor = byId("source");
const gutter = byId("editor-lines");
const cycleInput = byId("cycles");
const message = byId("input-error");
const status = byId("run-status");
const fileInput = byId("program-file");
const exampleMenu = byId("example");
const cycleMenu = byId("reservation-cycle");
const previousButton = byId("previous-cycle");
const nextButton = byId("next-cycle");
const instructionTable = byId("instruction-status");
const registerTable = byId("register-status");
const reservationTable = byId("reservation-status");

let result;
let lastRun;
let selectedCycle = 1;
let importRequest = 0;

function updateEditor() {
  const lineCount = editor.value.split("\n").length;
  gutter.textContent = Array.from({ length: lineCount }, (_, index) => index + 1).join("\n");
  gutter.style.transform = `translateY(${-editor.scrollTop}px)`;
  const count = Scoreboard.countInstructions(editor.value);
  byId("program-count").textContent = `${count} ${count === 1 ? "instruction" : "instructions"}`;
}

function showError(text = "") {
  message.textContent = text;
  message.hidden = !text;
}

function updateRunStatus() {
  if (!result) return;
  const stale = editor.value !== lastRun.source || cycleInput.value !== lastRun.cycles;
  status.textContent = `${stale ? "Previous run · " : ""}${result.completed} of ${result.instructions.length} complete`;
}

function heading(text, scope = "col") {
  const element = document.createElement("th");
  element.scope = scope;
  element.textContent = text;
  return element;
}

function dataCell(value) {
  const element = document.createElement("td");
  element.textContent = value ?? "—";
  if (value === null) element.className = "empty";
  return element;
}

function renderInstructionTable() {
  instructionTable.replaceChildren();
  instructionTable.createTHead().insertRow().append(
    ...["Instruction", "DS", "IS", "X", "W", "Completion"].map((label) => heading(label)),
  );
  const body = instructionTable.createTBody();
  for (const instruction of result.instructions) {
    const { number, text, dispatch, issue, execute, write, completion } = instruction;
    const name = heading("", "row");
    const numberLabel = document.createElement("span");
    numberLabel.className = "instruction-number";
    numberLabel.textContent = number;
    name.append(numberLabel, text);
    const stages = [[dispatch], [issue], execute, [write]];
    const cells = stages.map((cycles) => {
      const element = dataCell(cycles.filter((cycle) => cycle !== null).join(", ") || null);
      element.dataset.cycles = cycles.join(" ");
      return element;
    });
    body.insertRow().append(name, ...cells, dataCell(completion));
  }
}

function renderRegisterTable() {
  registerTable.replaceChildren();
  const columns = registerTable.createTHead().insertRow();
  columns.append(heading("Register"));
  for (const { number } of result.cycles) {
    const column = heading("");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cycle-button";
    button.dataset.cycle = number;
    button.setAttribute("aria-label", `Inspect cycle ${number}`);
    button.textContent = number;
    button.addEventListener("click", () => selectCycle(number));
    column.append(button);
    columns.append(column);
  }
  const body = registerTable.createTBody();
  for (const register of result.registers) {
    const row = body.insertRow();
    row.append(heading(register, "row"));
    for (const cycle of result.cycles) {
      const cell = dataCell(cycle.registerTags[register]);
      cell.dataset.cycle = cycle.number;
      row.append(cell);
    }
  }
}

function renderReservationTable() {
  reservationTable.replaceChildren();
  const labels = ["FU", "Busy", "Insn.", "Rdst", "R1", "R2", "T1", "T2"];
  reservationTable.createTHead().insertRow().append(...labels.map((label) => heading(label)));
  const snapshots = selectedCycle === "all" ? result.cycles : [result.cycles[selectedCycle - 1]];
  for (const { number, reservations } of snapshots) {
    const body = reservationTable.createTBody();
    if (selectedCycle === "all") {
      const label = heading(`Cycle ${number}`, "rowgroup");
      label.colSpan = labels.length;
      const divider = body.insertRow();
      divider.className = "cycle-divider";
      divider.append(label);
    }
    for (const unit of reservations) {
      const busy = dataCell(unit.busy ? "Yes" : "No");
      busy.className = unit.busy ? "busy" : "muted";
      const instruction = dataCell(unit.busy ? `${unit.number} · ${unit.instruction}` : null);
      const cells = [unit.destination, ...unit.sources, ...unit.tags].map(dataCell);
      body.insertRow().append(heading(unit.unit, "row"), busy, instruction, ...cells);
    }
  }
}

function selectCycle(cycle) {
  selectedCycle = cycle;
  cycleMenu.value = String(cycle);
  previousButton.disabled = cycle === "all" || cycle <= 1;
  nextButton.disabled = cycle === "all" || cycle >= result.cycles.length;
  for (const button of registerTable.querySelectorAll("button[data-cycle]")) {
    button.setAttribute("aria-pressed", String(button.dataset.cycle === String(cycle)));
  }
  for (const cell of registerTable.querySelectorAll("td[data-cycle]")) {
    cell.classList.toggle("selected", cell.dataset.cycle === String(cycle));
  }
  for (const cell of instructionTable.querySelectorAll("td[data-cycles]")) {
    cell.classList.toggle("selected", cell.dataset.cycles.split(" ").includes(String(cycle)));
  }
  renderReservationTable();
}

function runSimulation() {
  showError();
  let nextResult;
  try {
    nextResult = Scoreboard.simulate(editor.value, cycleInput.valueAsNumber);
  } catch (error) {
    showError(error.message);
    return;
  }

  result = nextResult;
  lastRun = { source: editor.value, cycles: cycleInput.value };
  renderInstructionTable();
  renderRegisterTable();
  cycleMenu.replaceChildren(...result.cycles.map(({ number }) => new Option(number, number)), new Option("All cycles", "all"));
  selectCycle(1);
  updateRunStatus();
}

function loadExample(name) {
  importRequest++;
  const example = examples[name];
  editor.value = example.source;
  editor.scrollTop = 0;
  cycleInput.value = example.cycles;
  updateEditor();
  runSimulation();
}

byId("program-form").addEventListener("submit", (event) => {
  event.preventDefault();
  runSimulation();
});
editor.addEventListener("input", () => {
  importRequest++;
  showError();
  updateEditor();
  updateRunStatus();
});
editor.addEventListener("scroll", () => { gutter.style.transform = `translateY(${-editor.scrollTop}px)`; });
cycleInput.addEventListener("input", () => {
  showError();
  updateRunStatus();
});
cycleMenu.addEventListener("change", () => selectCycle(cycleMenu.value === "all" ? "all" : Number(cycleMenu.value)));
previousButton.addEventListener("click", () => selectCycle(selectedCycle - 1));
nextButton.addEventListener("click", () => selectCycle(selectedCycle + 1));
exampleMenu.addEventListener("change", () => {
  if (exampleMenu.value) loadExample(exampleMenu.value);
  exampleMenu.value = "";
});
byId("open-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (!file) return;
  const request = ++importRequest;
  try {
    const source = await file.text();
    if (request !== importRequest) return;
    editor.value = source;
    editor.scrollTop = 0;
    showError();
    updateEditor();
    updateRunStatus();
    editor.focus();
  } catch {
    if (request === importRequest) showError(`Could not read “${file.name}”.`);
  }
});

loadExample("sax");
