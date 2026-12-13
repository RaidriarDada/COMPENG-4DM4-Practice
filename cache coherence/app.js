"use strict";

const byId = (id) => document.getElementById(id);
const protocol = byId("protocol");
const source = byId("source");
const status = byId("run-status");
const error = byId("trace-error");
const body = byId("trace-rows");
const previous = byId("previous-step");
const next = byId("next-step");
const controls = Coherence.frames.map(createFrameControls);
let trace;
let selectedStep;

function createFrameControls(frame) {
  const row = byId("initial-frames").insertRow();
  const heading = document.createElement("th");
  heading.scope = "row";
  heading.textContent = frame;
  row.append(heading);
  const tag = document.createElement("select");
  tag.setAttribute("aria-label", `Frame ${frame} tag`);
  tag.append(new Option("0", "0"), new Option("1", "1"));
  row.insertCell().append(tag);
  const state = document.createElement("select");
  state.setAttribute("aria-label", `Frame ${frame} state`);
  state.addEventListener("change", () => { tag.disabled = state.value === "I"; });
  row.insertCell().append(state);
  return { tag, state };
}

function setStateOptions(initial = controls.map(({ state, tag }) => ({ state: state.value, tag: tag.value }))) {
  const options = Coherence.states[protocol.value];
  controls.forEach(({ state, tag }, index) => {
    const saved = initial[index];
    state.replaceChildren(...options.map((value) => new Option(value, value)));
    state.value = saved.state === "E" && protocol.value === "MSI" ? "S" : saved.state;
    tag.value = saved.tag;
    tag.disabled = state.value === "I";
  });
  byId("fill-help").hidden = protocol.value !== "MESI";
}

function showExample(example) {
  protocol.value = example.protocol;
  source.value = example.source;
  setStateOptions(example.initial);
  run();
}

function frameCell(row, slot, frameIndex) {
  const cell = row.insertCell();
  const block = document.createElement("code");
  block.className = "block-address";
  block.textContent = slot.state === "I" ? "—" : Coherence.addresses(slot.tag, Coherence.frames[frameIndex]).join(" | ");
  const state = document.createElement("span");
  state.className = `line-state state-${slot.state}`;
  state.textContent = slot.state;
  cell.append(block, " ", state);
}

function requestText(request) {
  return `${request.address} ${request.operation}${request.fill ? ` (${request.fill})` : ""}`;
}

function outcomeText(step) {
  if (!step.request.local) return `/ ${step.actions.join(" + ") || "No Action"}`;
  if (step.actions.length) return `${step.outcome} / ${step.actions.join(" + ")}`;
  const index = step.request.index;
  return step.before[index].state === step.after[index].state ? step.outcome : "Hit / No Action";
}

function renderTrace() {
  body.replaceChildren();
  trace.steps.forEach((step, index) => {
    const row = body.insertRow();
    row.dataset.step = index;
    const heading = document.createElement("th");
    heading.scope = "row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "step-button";
    button.textContent = index + 1;
    button.setAttribute("aria-label", `Inspect step ${index + 1}`);
    heading.append(button);
    row.append(heading);
    step.before.forEach((slot, frameIndex) => frameCell(row, slot, frameIndex));
    const request = document.createElement("code");
    request.textContent = requestText(step.request);
    row.insertCell().append(request);
    row.insertCell().textContent = outcomeText(step);
  });
  const final = body.insertRow();
  final.className = "final-row";
  const label = document.createElement("th");
  label.scope = "row";
  label.textContent = "End";
  final.append(label);
  trace.final.forEach((slot, frameIndex) => frameCell(final, slot, frameIndex));
  final.insertCell().colSpan = 2;
}

function inspect(index) {
  selectedStep = index;
  const step = trace.steps[index];
  byId("step-detail").hidden = !step;
  if (!step) return;

  for (const row of body.querySelectorAll("[data-step]")) {
    const selected = Number(row.dataset.step) === index;
    row.classList.toggle("selected", selected);
    row.querySelector("button").setAttribute("aria-pressed", String(selected));
  }
  previous.disabled = index === 0;
  next.disabled = index === trace.steps.length - 1;
  const { operation, frame, offset, tag, local, index: slot } = step.request;
  const before = step.before[slot];
  const after = step.after[slot];
  byId("step-title").textContent = `Step ${index + 1} of ${trace.steps.length}`;
  byId("tag-bit").textContent = tag;
  byId("frame-bits").textContent = frame;
  byId("offset-bit").textContent = offset;
  byId("step-request").textContent = `${local ? "Local access" : "Incoming snoop"} · ${requestText(step.request)}`;
  const replacement = before && before.tag !== null && after.tag !== null && before.tag !== after.tag;
  byId("step-change").textContent = before
    ? `Frame ${frame}: ${before.state} → ${after.state}${replacement ? ` · tag ${before.tag} → ${after.tag}` : ""}`
    : `Frame ${frame} is outside the worksheet`;
  byId("step-action").textContent = local ? outcomeText(step) : step.actions.join(" + ") || "No Action";
  const kind = step.outcome === "Miss" ? `${step.missKind} miss. `
    : local && operation === "St" && step.actions.includes("Send UpgM") ? "Upgrade miss. " : "";
  byId("step-reason").textContent = `${kind}${step.reason}`;
}

function run() {
  try {
    trace = Coherence.simulate(protocol.value, controls.map(({ tag, state }) => ({ tag: tag.value, state: state.value })), source.value);
  } catch (issue) {
    error.textContent = issue.message;
    error.hidden = false;
    return;
  }
  error.hidden = true;
  status.textContent = `${trace.protocol} · ${trace.steps.length} ${trace.steps.length === 1 ? "request" : "requests"}`;
  renderTrace();
  inspect(0);
}

function markEdited() {
  error.hidden = true;
  status.textContent = "Inputs edited · showing previous run";
}

byId("example").addEventListener("change", (event) => {
  const example = Coherence.examples[event.target.value];
  if (example) showExample(example);
  event.target.selectedIndex = 0;
});
protocol.addEventListener("change", () => setStateOptions());
byId("trace-form").addEventListener("input", markEdited);
byId("trace-form").addEventListener("submit", (event) => { event.preventDefault(); run(); });
body.addEventListener("click", (event) => {
  const row = event.target.closest("[data-step]");
  if (row) inspect(Number(row.dataset.step));
});
previous.addEventListener("click", () => inspect(selectedStep - 1));
next.addEventListener("click", () => inspect(selectedStep + 1));

showExample(Coherence.examples.msi);
