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
  jmriAddress: document.querySelector("#jmri-address"),
};

function setBusy(busy) {
  elements.checkButton.disabled = busy;
  elements.restartButton.disabled = busy;
}

function setVisualState(state) {
  elements.statusLight.className = `status-light status-light-${state}`;
  elements.nextStep.className = `next-step panel ${state === "ready" ? "ready" : state === "attention" ? "attention" : ""}`;
}

function setStatus(status) {
  const simulation = status.simulation || /simulation|simulator|virtual|dummy/i.test(`${status.mode ?? ""} ${status.connection ?? ""}`);
  const ready = status.jmriReachable && !simulation && status.connection !== "unreachable";
  const state = ready ? "ready" : "attention";

  setVisualState(state);
  elements.statusKicker.textContent = ready ? "All signals clear" : simulation ? "JMRI is in the wrong mode" : "A little help is needed";
  elements.statusTitle.textContent = ready ? "Your railway is ready" : simulation ? "JMRI is in simulation mode" : "JMRI needs your help";
  elements.statusDetail.textContent = ready
    ? "JMRI is answering. You can use the railway controls as normal."
    : simulation
      ? "JMRI is running, but it cannot control the real railway until YAMORC is available."
      : "The railway computer is not connected to JMRI yet.";
  elements.nextTitle.textContent = ready ? "Nothing to do" : "Turn on YAMORC, then restart JMRI";
  elements.nextDetail.textContent = ready
    ? "The signal box will keep checking quietly in the background."
    : "Turn on the YAMORC box first. Wait about 10 seconds, then press “Restart JMRI”.";
  elements.lastChecked.textContent = `Checked ${formatTime(status.checkedAt)}`;
  elements.jmriAddress.textContent = status.jmriUrl ? `JMRI at ${status.jmriUrl}` : "Local railway computer";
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
