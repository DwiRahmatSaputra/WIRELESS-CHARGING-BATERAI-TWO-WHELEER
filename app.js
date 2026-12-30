import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  set,
  update,
  push,
  onValue,
  get
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// GANTI DENGAN firebaseConfig ASLI DARI FIREBASE CONSOLE
const firebaseConfig = {
  apiKey: "AIzaSyChWS0AFQ6Y3Q_MMMGPxktGz-OnU7jT3Qk",
  authDomain: "wireless-charging-two-wheleer.firebaseapp.com",
  databaseURL: "https://wireless-charging-two-wheleer-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "wireless-charging-two-wheleer",
  storageBucket: "wireless-charging-two-wheleer.firebasestorage.app",
  messagingSenderId: "514649965624",
  appId: "1:514649965624:web:3142a987cd1c9d430812cd"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let isRegisterMode = false;
let currentUser = null;
let currentProfile = { username: "guest", role: "viewer" };
let latestMeta = { sim_mode: true };
let latestControl = { relay_request: false, temp_limit: 60, reset_fault: false };
let latestStatus = {
  relay_actual: false,
  temp_tx: 33.4,
  temp_rx: 32.1,
  thermal_fault: false,
  heartbeat: 0,
  last_seen_ms: 0
};
let simTimer = null;

// Elemen UI
const authSection = document.getElementById("auth-section");
const dashSection = document.getElementById("dashboard-section");
const tabLogin = document.getElementById("tab-login");
const tabRegister = document.getElementById("tab-register");
const usernameGroup = document.getElementById("username-group");
const authForm = document.getElementById("auth-form");
const authSubmit = document.getElementById("auth-submit");
const authMessage = document.getElementById("auth-message");

const relayOnBtn = document.getElementById("relay-on-btn");
const relayOffBtn = document.getElementById("relay-off-btn");
const resetFaultBtn = document.getElementById("reset-fault-btn");
const saveLimitBtn = document.getElementById("save-limit-btn");
const tempLimitInput = document.getElementById("temp-limit-input");
const toggleSimBtn = document.getElementById("toggle-sim-btn");

// Switch Login / Register
tabLogin.onclick = () => {
  isRegisterMode = false;
  tabLogin.classList.add("active");
  tabRegister.classList.remove("active");
  usernameGroup.classList.add("hidden");
  authSubmit.textContent = "Masuk";
};

tabRegister.onclick = () => {
  isRegisterMode = true;
  tabRegister.classList.add("active");
  tabLogin.classList.remove("active");
  usernameGroup.classList.remove("hidden");
  authSubmit.textContent = "Daftar & Masuk";
};

// Submit Auth
authForm.onsubmit = async (e) => {
  e.preventDefault();
  authMessage.textContent = "Memproses...";
  const email = document.getElementById("email-input").value.trim();
  const password = document.getElementById("password-input").value;

  try {
    if (isRegisterMode) {
      const username = (document.getElementById("username-input").value.trim() || email.split("@")[0]);
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      // Akun pertama bisa kamu ubah role-nya jadi "admin" di Firebase Realtime DB (/users)
      await set(ref(db, `users/${cred.user.uid}`), {
        username,
        role: "operator",
        email
      });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
    authMessage.textContent = "";
  } catch (err) {
    authMessage.textContent = err.message;
  }
};

document.getElementById("logout-btn").onclick = () => signOut(auth);

// Auth Listener
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (!user) {
    authSection.classList.remove("hidden");
    dashSection.classList.add("hidden");
    stopSimulator();
    return;
  }

  authSection.classList.add("hidden");
  dashSection.classList.remove("hidden");

  const userSnap = await get(ref(db, `users/${user.uid}`));
  if (userSnap.exists()) {
    currentProfile = userSnap.val();
  } else {
    currentProfile = { username: user.email.split("@")[0], role: "viewer" };
  }

  document.getElementById("current-user").textContent = currentProfile.username;
  document.getElementById("current-role").textContent = currentProfile.role;
  applyRolePermissions();
  startListeners();
});

function applyRolePermissions() {
  const canControl = currentProfile.role === "admin" || currentProfile.role === "operator";
  const isAdmin = currentProfile.role === "admin";
  relayOnBtn.disabled = !canControl;
  relayOffBtn.disabled = !canControl;
  resetFaultBtn.disabled = !canControl;
  saveLimitBtn.disabled = !isAdmin;
  toggleSimBtn.disabled = !isAdmin;
}

function writeLog(action, detail) {
  if (!currentUser) return;
  push(ref(db, "logs"), {
    time: new Date().toLocaleString("id-ID"),
    user: currentProfile.username,
    role: currentProfile.role,
    action,
    detail
  });
}

function startListeners() {
  onValue(ref(db, "meta"), (snap) => {
    if (snap.exists()) {
      latestMeta = snap.val();
      const badge = document.getElementById("mode-badge");
      badge.textContent = latestMeta.sim_mode ? "DUMMY" : "ESP32 LIVE";
      badge.className = `badge ${latestMeta.sim_mode ? "sim" : "live"}`;
      if (latestMeta.sim_mode) startSimulator();
      else stopSimulator();
    }
  });

  onValue(ref(db, "control"), (snap) => {
    if (snap.exists()) {
      latestControl = snap.val();
      if (document.activeElement !== tempLimitInput) {
        tempLimitInput.value = latestControl.temp_limit ?? 60;
      }
    }
  });

  onValue(ref(db, "status"), (snap) => {
    if (snap.exists()) {
      latestStatus = snap.val();
      renderStatus();
    }
  });

  onValue(ref(db, "logs"), (snap) => {
    const tbody = document.getElementById("logs-body");
    tbody.innerHTML = "";
    if (!snap.exists()) return;
    const entries = Object.values(snap.val()).reverse().slice(0, 15);
    for (const item of entries) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${item.time || "-"}</td><td>${item.user || "-"}</td><td>${item.action || "-"}</td><td>${item.detail || "-"}</td>`;
      tbody.appendChild(tr);
    }
  });
}

function renderStatus() {
  document.getElementById("temp-tx").textContent = Number(latestStatus.temp_tx ?? 0).toFixed(1);
  document.getElementById("temp-rx").textContent = Number(latestStatus.temp_rx ?? 0).toFixed(1);
  document.getElementById("relay-actual").textContent = latestStatus.relay_actual ? "ON" : "OFF";
  document.getElementById("data-source").textContent = latestStatus.source || "-";
  document.getElementById("heartbeat").textContent = latestStatus.heartbeat ?? 0;

  const faultText = document.getElementById("fault-text");
  faultText.textContent = latestStatus.thermal_fault
    ? "THERMAL FAULT! Relay dikunci OFF"
    : "Thermal Fault: Normal";

  const ageMs = Date.now() - Number(latestStatus.last_seen_ms || 0);
  const badge = document.getElementById("conn-badge");
  const isOnline = ageMs < 8000;
  badge.textContent = isOnline ? "ONLINE" : "OFFLINE";
  badge.className = `badge ${isOnline ? "online" : "offline"}`;
}

// Kontrol Relay
relayOnBtn.onclick = async () => {
  await update(ref(db, "control"), { relay_request: true });
  writeLog("RELAY_ON", `Request ON (limit ${latestControl.temp_limit}°C)`);
};

relayOffBtn.onclick = async () => {
  await update(ref(db, "control"), { relay_request: false });
  writeLog("RELAY_OFF", "Request OFF");
};

resetFaultBtn.onclick = async () => {
  await update(ref(db, "control"), { reset_fault: true, relay_request: false });
  writeLog("RESET_FAULT", "Reset fault diminta");
};

saveLimitBtn.onclick = async () => {
  const limit = Number(tempLimitInput.value);
  await update(ref(db, "control"), { temp_limit: limit });
  writeLog("SET_TEMP_LIMIT", `Batas suhu diubah ke ${limit}°C`);
};

toggleSimBtn.onclick = async () => {
  const nextSim = !Boolean(latestMeta.sim_mode);
  await update(ref(db, "meta"), { sim_mode: nextSim });
  writeLog("TOGGLE_SIM_MODE", `sim_mode = ${nextSim}`);
};

// Simulator Dummy (berjalan saat sim_mode = true)
function startSimulator() {
  if (simTimer) return;
  simTimer = setInterval(async () => {
    if (!currentUser || !latestMeta.sim_mode) return;
    let tx = Number(latestStatus.temp_tx ?? 33);
    let rx = Number(latestStatus.temp_rx ?? 32);
    let fault = Boolean(latestStatus.thermal_fault);
    const limit = Number(latestControl.temp_limit ?? 60);

    if (latestControl.reset_fault && fault) {
      fault = false;
      await update(ref(db, "control"), { reset_fault: false });
    }

    let relayActual = false;
    if (!fault && latestControl.relay_request) {
      relayActual = true;
      tx = Math.min(85, tx + 1.4);
      rx = Math.min(85, rx + 1.0);
      if (tx >= limit || rx >= limit) {
        fault = true;
        relayActual = false;
        await update(ref(db, "control"), { relay_request: false });
      }
    } else {
      tx = Math.max(30, tx - 0.6);
      rx = Math.max(30, rx - 0.5);
    }

    await update(ref(db, "status"), {
      relay_actual: relayActual,
      temp_tx: Number(tx.toFixed(1)),
      temp_rx: Number(rx.toFixed(1)),
      thermal_fault: fault,
      sensor_ok: true,
      source: "dummy",
      heartbeat: Number(latestStatus.heartbeat || 0) + 1,
      last_seen_ms: Date.now()
    });
  }, 2000);
}

function stopSimulator() {
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
}