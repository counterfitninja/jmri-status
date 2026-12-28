const elements = {
  statusKicker: document.querySelector("#status-kicker"),
  statusTitle: document.querySelector("#status-title"),
  statusDetail: document.querySelector("#status-detail"),
  statusLight: document.querySelector("#status-light"),
  nextStep: document.querySelector("#next-step"),
  nextTitle: document.querySelector("#next-title"),
  nextDetail: document.querySelector("#next-detail"),
  lastChecked: document.querySelector("#last-checked"),
  actionMessage: document.querySelector("#action-message"),
  checkButton: document.querySelector("#check-button"),
  restartButton: document.querySelector("#restart-button"),
  stepsPanel: document.querySelector("#steps-panel"),
  jmriAddress: document.querySelector("#jmri-address"),
};

let restartConfigured = false;

function setBusy(busy) {
  elements.checkButton.disabled = busy;
  elements.restartButton.disabled = busy || !restartConfigured;
}

function setVisualState(state) {
  elements.statusLight.className = `status-light status-light-${state}`;
  elements.nextStep.className = `next-step panel ${state === "ready" ? "ready" : state === "attention" ? "attention" : ""}`;
}

function setStatus(status) {
  const locoNetName = status.locoNet?.name;
  const locoNetType = status.locoNet?.type;
  const locoNetLabel = locoNetName && locoNetType?.toLowerCase().startsWith(`${locoNetName.toLowerCase()}:`)
    ? locoNetType
    : [locoNetName, locoNetType]
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .join(" — ");
  const simulation = status.simulation
    || status.locoNet?.simulation
    || /simulation|simulator|virtual|dummy/i.test(`${status.mode ?? ""} ${status.connection ?? ""} ${status.locoNet?.type ?? ""}`);
  const ready = status.jmriReachable && !simulation && status.connection !== "unreachable";
  const state = ready ? "ready" : "attention";
  restartConfigured = status.restartConfigured === true;

  setVisualState(state);
  elements.stepsPanel.hidden = !simulation;
  elements.statusKicker.textContent = ready ? "All signals clear" : simulation ? "Simulator connection detected" : "A little help is needed";
  elements.statusTitle.textContent = ready ? "Your railway is ready" : simulation ? "JMRI is using a simulator" : "JMRI needs your help";
  elements.statusDetail.textContent = ready
    ? locoNetLabel
      ? `JMRI reports the LocoNet connection as ${locoNetLabel}. You can use the railway controls as normal.`
      : "JMRI is answering. You can use the railway controls as normal."
    : simulation
      ? `JMRI is using ${locoNetLabel || "a simulator"} and cannot control the real railway. Turn on YAMORC, wait about 10 seconds, then restart JMRI.`
      : "The railway computer is not connected to JMRI yet.";
  elements.nextTitle.textContent = ready
    ? "Nothing to do"
    : simulation
      ? "Turn on YAMORC, then restart JMRI"
      : "Check the JMRI connection";
  elements.nextDetail.textContent = ready
    ? "The signal box will keep checking quietly in the background."
    : simulation
      ? restartConfigured
        ? "Turn on the YAMORC box first. Wait about 10 seconds, then press “Restart JMRI”."
        : "Turn on the YAMORC box first. Wait about 10 seconds, then restart JMRI manually. Configure the JMRI API account to enable this button."
      : "Make sure PanelPro and the JMRI Web Server are running and accessible.";
  elements.lastChecked.textContent = `Checked ${formatTime(status.checkedAt)}`;
  elements.jmriAddress.textContent = [
    status.jmriUrl ? `JMRI at ${status.jmriUrl}` : "Local railway computer",
    locoNetLabel ? `LocoNet: ${locoNetLabel}` : null,
  ].filter(Boolean).join(" · ");
  setBusy(false);
}

function setChecking() {
  setVisualState("checking");
  elements.statusKicker.textContent = "Reading the railway";
  elements.statusTitle.textContent = "Checking the connection…";
  elements.statusDetail.textContent = "This usually takes just a moment.";
  elements.nextTitle.textContent = "Please wait";
  elements.nextDetail.textContent = "The signal box is checking whether JMRI can see the railway.";
}

function formatTime(value) {
  if (!value) return "just now";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

async function checkStatus({ showChecking = true } = {}) {
  if (showChecking) setChecking();

  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    if (!response.ok) throw new Error("Status request failed");
    setStatus(await response.json());
  } catch {
    setStatus({
      checkedAt: new Date().toISOString(),
      jmriReachable: false,
      connection: "unreachable",
      jmriUrl: "",
    });
    elements.actionMessage.textContent = "The status page could not reach its own service. Try again in a moment.";
  }
}

async function postAction(endpoint, successMessage) {
  setBusy(true);
  elements.actionMessage.textContent = "Working…";

  try {
    const response = await fetch(endpoint, { method: "POST" });
    const result = await response.json();
    elements.actionMessage.textContent = result.message ?? successMessage;
    await checkStatus({ showChecking: false });
  } catch {
    elements.actionMessage.textContent = "That action could not be completed. Please try again.";
  } finally {
    setBusy(false);
  }
}

elements.checkButton.addEventListener("click", () => postAction("/api/reconnect", "The railway was checked again."));
elements.restartButton.addEventListener("click", () => {
  if (window.confirm("Restart JMRI now? Turn on YAMORC first if it is off.")) {
    postAction("/api/restart-jmri", "JMRI is restarting.");
  }
});

checkStatus();
setInterval(() => checkStatus({ showChecking: false }), 15_000);
