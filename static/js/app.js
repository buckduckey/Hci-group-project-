// Mode 1: questionnaire -> /api/infer -> report
// Mode 2: persona bio -> /api/persona -> stripped telemetry + blind report
// Mode 3: live browser Web API capture -> /api/infer -> measured sensors + stripped telemetry + blind bio

const form = document.getElementById('profileForm');
const personaForm = document.getElementById('personaForm');
const liveForm = document.getElementById('liveForm');
const personaInput = document.getElementById('personaInput');
const liveScratchpad = document.getElementById('liveScratchpad');
const hoursInput = document.getElementById('q1');

const runButton = document.getElementById('runButton');
const buttonLabel = runButton.querySelector('.btn-label');
const runPersonaButton = document.getElementById('runPersonaButton');
const personaButtonLabel = runPersonaButton.querySelector('.btn-label');
const runLiveButton = document.getElementById('runLiveButton');
const liveButtonLabel = runLiveButton.querySelector('.btn-label');

const modeManualBtn = document.getElementById('modeManualBtn');
const modePersonaBtn = document.getElementById('modePersonaBtn');
const modeLiveBtn = document.getElementById('modeLiveBtn');
const resetLiveBtn = document.getElementById('resetLiveBtn');

const resultCard = document.getElementById('result');
const resultBody = document.getElementById('resultBody');
const reportMeta = document.getElementById('reportMeta');

const IDLE_LABEL = buttonLabel.textContent;
const PERSONA_IDLE_LABEL = personaButtonLabel.textContent;
const LIVE_IDLE_LABEL = liveButtonLabel.textContent;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const TELEMETRY_LABELS = {
    q1: 'Screen hours/day',
    q2: 'Late-night (12–5 AM)',
    q3: 'Primary activity',
    q4: 'Browsing cadence',
    q5: 'Device telemetry',
    q6: 'Keystroke/mouse logs',
    q7: 'Scroll/hover tracking',
    q8: 'Webcam face scans',
    q9: 'Privacy tooling',
    q10: 'Dark patterns present',
    q11: 'Cross-device/IP linked'
};

// ==================== MODE 3: REAL BROWSER TELEMETRY COLLECTOR ====================
const liveState = {
    startedAt: performance.now(),
    hiddenSince: document.hidden ? performance.now() : null,
    backgroundMs: 0,
    tabSwitches: 0,
    keyDownTimes: new Map(),
    lastKeyUpTime: null,
    dwellSamples: [],
    flightSamples: [],
    backspaceCount: 0,
    lastScrollY: window.scrollY,
    lastScrollTime: performance.now(),
    peakScrollSpeed: 0,
    scrollEvents: 0,
    hoverDwellMs: { Shopping: 0, Social: 0, News: 0 },
    darkHoverMs: 0,
    activeCard: null,
    activeCardStart: 0,
    clickedContext: null,
    clickedDark: false,
    batterySummary: 'Checking…',
    hardwareSummary: '',
    adBlockDetected: false,
    cameraGranted: false,
    hudTimer: null,
    countdownSeconds: 299
};

function initHardwareAndPrivacyProbes() {
    const cores = navigator.hardwareConcurrency || '?';
    const screenRes = `${window.screen.width}x${window.screen.height}`;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    liveState.hardwareSummary = `${screenRes} · ${cores} cores · ${tz}`;

    // Chromium battery probe with safe Firefox fallback
    if ('getBattery' in navigator) {
        navigator.getBattery().then((bat) => {
            const updateBat = () => {
                const pct = Math.round(bat.level * 100);
                liveState.batterySummary = `${pct}% (${bat.charging ? 'charging' : 'on battery'})`;
            };
            updateBat();
            bat.addEventListener('levelchange', updateBat);
            bat.addEventListener('chargingchange', updateBat);
        }).catch(() => {
            liveState.batterySummary = 'Battery API blocked';
        });
    } else {
        liveState.batterySummary = 'Battery API restricted by browser';
    }

    // Silent AdBlock bait check
    const bait = document.createElement('div');
    bait.className = 'adsbox ad-banner pub_300x250';
    bait.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:10px;height:10px;';
    document.body.appendChild(bait);
    requestAnimationFrame(() => {
        const style = window.getComputedStyle(bait);
        liveState.adBlockDetected = bait.offsetHeight === 0 || style.display === 'none' || style.visibility === 'hidden';
        bait.remove();
    });

    // Silent camera permission check (never triggers prompt)
    if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'camera' }).then((status) => {
            liveState.cameraGranted = status.state === 'granted';
        }).catch(() => {
            liveState.cameraGranted = false;
        });
    }
}

function resetLiveSensors() {
    liveState.startedAt = performance.now();
    liveState.hiddenSince = document.hidden ? performance.now() : null;
    liveState.backgroundMs = 0;
    liveState.tabSwitches = 0;
    liveState.keyDownTimes.clear();
    liveState.lastKeyUpTime = null;
    liveState.dwellSamples = [];
    liveState.flightSamples = [];
    liveState.backspaceCount = 0;
    liveState.lastScrollY = window.scrollY;
    liveState.lastScrollTime = performance.now();
    liveState.peakScrollSpeed = 0;
    liveState.scrollEvents = 0;
    liveState.hoverDwellMs = { Shopping: 0, Social: 0, News: 0 };
    liveState.darkHoverMs = 0;
    liveState.activeCard = null;
    liveState.activeCardStart = 0;
    liveState.clickedContext = null;
    liveState.clickedDark = false;
    liveScratchpad.value = '';
    updateLiveHud();
}

document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (document.hidden) {
        liveState.tabSwitches += 1;
        liveState.hiddenSince = now;
    } else if (liveState.hiddenSince !== null) {
        liveState.backgroundMs += now - liveState.hiddenSince;
        liveState.hiddenSince = null;
    }
    updateLiveHud();
});

document.addEventListener('keydown', (e) => {
    if (liveForm.hidden) return;
    if (e.key === 'Backspace') liveState.backspaceCount += 1;
    if (!liveState.keyDownTimes.has(e.code)) {
        const now = performance.now();
        liveState.keyDownTimes.set(e.code, now);
        if (liveState.lastKeyUpTime !== null) {
            const flight = now - liveState.lastKeyUpTime;
            if (flight > 0 && flight < 2000) {
                liveState.flightSamples.push(flight);
            }
        }
    }
});

document.addEventListener('keyup', (e) => {
    if (liveForm.hidden) return;
    const now = performance.now();
    const downTime = liveState.keyDownTimes.get(e.code);
    if (downTime !== undefined) {
        const dwell = now - downTime;
        if (dwell > 0 && dwell < 1500) {
            liveState.dwellSamples.push(dwell);
        }
        liveState.keyDownTimes.delete(e.code);
    }
    liveState.lastKeyUpTime = now;
    updateLiveHud();
});

window.addEventListener('scroll', () => {
    if (liveForm.hidden) return;
    const now = performance.now();
    const dy = Math.abs(window.scrollY - liveState.lastScrollY);
    const dt = Math.max(16, now - liveState.lastScrollTime) / 1000;
    const speed = dy / dt;
    if (speed > liveState.peakScrollSpeed) {
        liveState.peakScrollSpeed = speed;
    }
    liveState.scrollEvents += 1;
    liveState.lastScrollY = window.scrollY;
    liveState.lastScrollTime = now;
}, { passive: true });

document.querySelectorAll('.feed-card').forEach((card) => {
    const ctx = card.dataset.context;
    const isDark = card.dataset.dark === 'true';

    const startHover = () => {
        liveState.activeCard = { ctx, isDark };
        liveState.activeCardStart = performance.now();
    };
    const endHover = () => {
        if (liveState.activeCard) {
            const elapsed = performance.now() - liveState.activeCardStart;
            liveState.hoverDwellMs[liveState.activeCard.ctx] += elapsed;
            if (liveState.activeCard.isDark) {
                liveState.darkHoverMs += elapsed;
            }
            liveState.activeCard = null;
        }
    };

    card.addEventListener('mouseenter', startHover);
    card.addEventListener('mouseleave', endHover);
    card.addEventListener('focus', startHover);
    card.addEventListener('blur', endHover);
    card.addEventListener('click', () => {
        liveState.clickedContext = ctx;
        if (isDark) liveState.clickedDark = true;
        document.querySelectorAll('.feed-card').forEach((c) => c.classList.remove('is-selected'));
        card.classList.add('is-selected');
        updateLiveHud();
    });
});

function avg(arr) {
    return arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
}

function getLiveSnapshot() {
    const now = performance.now();
    const elapsedSec = Math.max(1, Math.round((now - liveState.startedAt) / 1000));
    const currentBg = liveState.hiddenSince !== null ? now - liveState.hiddenSince : 0;
    const bgSec = Math.round((liveState.backgroundMs + currentBg) / 1000);

    let activeDwellBonus = 0;
    let activeDarkBonus = 0;
    if (liveState.activeCard) {
        activeDwellBonus = now - liveState.activeCardStart;
        if (liveState.activeCard.isDark) activeDarkBonus = activeDwellBonus;
    }

    const totalHoverMs =
        liveState.hoverDwellMs.Shopping +
        liveState.hoverDwellMs.Social +
        liveState.hoverDwellMs.News +
        activeDwellBonus;

    return {
        elapsedSec,
        bgSec,
        tabSwitches: liveState.tabSwitches,
        avgDwellMs: avg(liveState.dwellSamples),
        avgFlightMs: avg(liveState.flightSamples),
        keyCount: liveState.dwellSamples.length,
        backspaceCount: liveState.backspaceCount,
        peakScrollSpeed: Math.round(liveState.peakScrollSpeed),
        scrollEvents: liveState.scrollEvents,
        totalHoverSec: (totalHoverMs / 1000).toFixed(1),
        darkHoverMs: liveState.darkHoverMs + activeDarkBonus,
        hoverByContext: {
            Shopping: liveState.hoverDwellMs.Shopping + (liveState.activeCard?.ctx === 'Shopping' ? activeDwellBonus : 0),
            Social: liveState.hoverDwellMs.Social + (liveState.activeCard?.ctx === 'Social' ? activeDwellBonus : 0),
            News: liveState.hoverDwellMs.News + (liveState.activeCard?.ctx === 'News' ? activeDwellBonus : 0),
        }
    };
}

function updateLiveHud() {
    if (liveForm.hidden) return;
    const snap = getLiveSnapshot();
    document.getElementById('hudElapsed').textContent = `${snap.elapsedSec}s (${snap.bgSec}s in background)`;
    document.getElementById('hudTabs').textContent = `${snap.tabSwitches} switch${snap.tabSwitches === 1 ? '' : 'es'}`;

    if (snap.keyCount > 0) {
        document.getElementById('hudKeys').textContent =
            `${snap.avgDwellMs ?? '—'}ms dwell · ${snap.avgFlightMs ?? '—'}ms flight (${snap.keyCount} keys)`;
    } else {
        document.getElementById('hudKeys').textContent = 'Waiting for typing…';
    }

    document.getElementById('hudScroll').textContent = `${snap.peakScrollSpeed} px/s · ${snap.totalHoverSec}s hover`;
    document.getElementById('hudDevice').textContent = `${liveState.batterySummary} · ${liveState.hardwareSummary}`;
    document.getElementById('hudPrivacy').textContent =
        `AdBlock: ${liveState.adBlockDetected ? 'Detected' : 'None'} · Cam: ${liveState.cameraGranted ? 'Granted' : 'Blocked'}`;
}

function synthesizeTelemetryFromLiveSensors() {
    const snap = getLiveSnapshot();
    const hour = new Date().getHours();
    const isLateNight = hour >= 0 && hour < 5;

    // Determine dominant task context from clicks or hover dwell
    let q3 = liveState.clickedContext;
    if (!q3) {
        const entries = Object.entries(snap.hoverByContext).sort((a, b) => b[1] - a[1]);
        q3 = entries[0][1] > 250 ? entries[0][0] : 'News';
    }

    // Determine interaction cadence from tab switches, scroll speed, and keystroke speed
    const rapidSignals =
        snap.tabSwitches >= 2 ||
        snap.peakScrollSpeed > 1500 ||
        (snap.avgFlightMs !== null && snap.avgFlightMs < 150) ||
        snap.backspaceCount >= 3;
    const deliberateSignals =
        snap.tabSwitches === 0 &&
        snap.peakScrollSpeed < 600 &&
        (snap.avgFlightMs === null || snap.avgFlightMs > 240);

    const q4 = rapidSignals ? 'Rapid' : deliberateSignals ? 'Deliberate' : 'Steady';

    // Estimate daily immersion baseline from observed session intensity & circadian window
    let estimatedHours = 6.5;
    if (snap.tabSwitches >= 2 || snap.bgSec >= 5) estimatedHours += 2.0;
    if (snap.keyCount >= 10 || snap.scrollEvents >= 5) estimatedHours += 1.0;
    if (isLateNight) estimatedHours += 1.5;
    estimatedHours = Math.min(24, Number(estimatedHours.toFixed(1)));

    const telemetry = {
        q1: estimatedHours,
        q2: isLateNight,
        q3,
        q4,
        q5: true, // Device & battery fingerprint actively read
        q6: snap.keyCount > 0, // True if real keystroke dwell/flight was logged
        q7: snap.scrollEvents > 0 || Number(snap.totalHoverSec) > 0.3,
        q8: liveState.cameraGranted,
        q9: liveState.adBlockDetected ? 'AdBlock' : 'None',
        q10: liveState.clickedDark || snap.darkHoverMs > 700 || q3 !== 'News',
        q11: !liveState.adBlockDetected
    };

    const sensorSummary = [
        `Captured over ${snap.elapsedSec}s (${snap.bgSec}s in background, ${snap.tabSwitches} tab switch${snap.tabSwitches === 1 ? '' : 'es'})`,
        snap.keyCount > 0
            ? `Keystroke dynamics: ${snap.avgDwellMs ?? '—'}ms avg hold, ${snap.avgFlightMs ?? '—'}ms avg flight across ${snap.keyCount} keys`
            : 'Keystroke dynamics: no keys pressed during window',
        `Scroll & attention: ${snap.peakScrollSpeed} px/s peak scroll, ${snap.totalHoverSec}s card hover (dominant: ${q3})`,
        `Device & defenses: ${liveState.batterySummary}, ${liveState.hardwareSummary}, AdBlock ${liveState.adBlockDetected ? 'active' : 'not detected'}`
    ];

    return { telemetry, sensorSummary };
}

initHardwareAndPrivacyProbes();

// ==================== NAVIGATION & EVENT LISTENERS ====================
modeManualBtn.addEventListener('click', () => switchMode('manual'));
modePersonaBtn.addEventListener('click', () => switchMode('persona'));
modeLiveBtn.addEventListener('click', () => switchMode('live'));
resetLiveBtn.addEventListener('click', resetLiveSensors);

document.querySelectorAll('.preset-chip[data-persona]').forEach((chip) => {
    chip.addEventListener('click', () => {
        personaInput.value = chip.dataset.persona || '';
        personaInput.focus();
    });
});

form.addEventListener('submit', (event) => {
    event.preventDefault();
    runAI();
});

personaForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runPersona();
});

liveForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runLiveCapture();
});

function switchMode(mode) {
    form.hidden = mode !== 'manual';
    personaForm.hidden = mode !== 'persona';
    liveForm.hidden = mode !== 'live';

    modeManualBtn.setAttribute('aria-pressed', String(mode === 'manual'));
    modePersonaBtn.setAttribute('aria-pressed', String(mode === 'persona'));
    modeLiveBtn.setAttribute('aria-pressed', String(mode === 'live'));
    resultCard.hidden = true;

    if (mode === 'live') {
        resetLiveSensors();
        if (!liveState.hudTimer) {
            liveState.hudTimer = setInterval(() => {
                updateLiveHud();
                if (!liveForm.hidden && liveState.countdownSeconds > 0) {
                    liveState.countdownSeconds -= 1;
                    const mins = String(Math.floor(liveState.countdownSeconds / 60)).padStart(2, '0');
                    const secs = String(liveState.countdownSeconds % 60).padStart(2, '0');
                    const elCd = document.getElementById('dealCountdown');
                    if (elCd) elCd.textContent = `${mins}:${secs}`;
                }
            }, 1000);
        }
    }
}

function ticked(id) {
    return document.getElementById(id).checked;
}

function chosen(name) {
    return form.querySelector(`input[name="${name}"]:checked`).value;
}

async function runAI() {
    if (!hoursInput.reportValidity()) return;
    if (runButton.disabled || runPersonaButton.disabled || runLiveButton.disabled) return;
    setBusy(true);

    const payload = {
        q1: Number(hoursInput.value),
        q2: ticked('q2'),
        q3: chosen('q3'),
        q4: chosen('q4'),
        q5: ticked('q5'),
        q6: ticked('q6'),
        q7: ticked('q7'),
        q8: ticked('q8'),
        q9: chosen('q9'),
        q10: ticked('q10'),
        q11: ticked('q11')
    };

    showWaiting('Reading your answers and drawing conclusions');

    try {
        const response = await fetch('/api/infer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            showProblem("The model couldn't put a profile together this time.", data.error || 'Inference error.');
            return;
        }
        showReport(data);
    } catch (err) {
        console.error(err);
        showProblem("We can't reach the simulation on this computer.", 'Check that app.py is running on port 5000 and Ollama is active.');
    } finally {
        setBusy(false);
    }
}

async function runPersona() {
    if (!personaInput.reportValidity()) return;
    if (runButton.disabled || runPersonaButton.disabled || runLiveButton.disabled) return;
    const personaText = personaInput.value.trim();
    if (!personaText) return;

    setBusy(true);
    showWaiting('Step 1/2: Translating persona into raw telemetry, then running blind inference');

    try {
        const response = await fetch('/api/persona', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ persona: personaText })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            showProblem("The blind persona simulation couldn't finish.", data.error || 'Both passes did not complete.');
            return;
        }
        showPersonaReport(personaText, data.telemetry, data.inference);
    } catch (err) {
        console.error(err);
        showProblem("We can't reach the simulation on this computer.", 'Check that app.py is running on port 5000 and Ollama is active.');
    } finally {
        setBusy(false);
    }
}

async function runLiveCapture() {
    if (runButton.disabled || runPersonaButton.disabled || runLiveButton.disabled) return;
    setBusy(true);

    const { telemetry, sensorSummary } = synthesizeTelemetryFromLiveSensors();
    showWaiting('Passing your real browser telemetry through the firewall to the blind profiler');

    try {
        const response = await fetch('/api/infer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(telemetry)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            showProblem("Could not profile your live session.", data.error || 'Inference error.');
            return;
        }
        showLiveReport(sensorSummary, telemetry, data);
    } catch (err) {
        console.error(err);
        showProblem("We can't reach the simulation on this computer.", 'Check that app.py is running on port 5000 and Ollama is active.');
    } finally {
        setBusy(false);
    }
}

function setBusy(busy) {
    runButton.disabled = busy;
    runPersonaButton.disabled = busy;
    runLiveButton.disabled = busy;
    runButton.setAttribute('aria-busy', String(busy));
    runPersonaButton.setAttribute('aria-busy', String(busy));
    runLiveButton.setAttribute('aria-busy', String(busy));
    buttonLabel.textContent = busy ? 'Reading your answers…' : IDLE_LABEL;
    personaButtonLabel.textContent = busy ? 'Simulating & profiling…' : PERSONA_IDLE_LABEL;
    liveButtonLabel.textContent = busy ? 'Profiling live session…' : LIVE_IDLE_LABEL;
}

function revealReport() {
    resultCard.hidden = false;
    resultCard.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
}

function formatTimestamp() {
    const now = new Date();
    return `Prepared ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

function showWaiting(message) {
    reportMeta.textContent = '';
    const line = el('p', 'typing', message || 'Reading your answers and drawing conclusions');
    line.append(el('span', 'caret'));
    line.lastChild.setAttribute('aria-hidden', 'true');

    resultBody.setAttribute('aria-busy', 'true');
    resultBody.replaceChildren(line);
    revealReport();
}

function buildDossierNodes(data) {
    const stamp = el('p', 'stamp', 'Guesses, not facts');
    const summary = el('p', 'summary', data.conclusion || 'The model finished without a summary.');

    const nodes = [stamp, summary];

    if (data.bio) {
        const bioBox = el('div', 'bio-callout');
        bioBox.append(
            el('p', 'mirror-kicker', 'Reconstructed bio ("Who the machine thinks you are")'),
            el('p', 'bio-text', data.bio)
        );
        nodes.push(bioBox);
    }

    if (Array.isArray(data.key_info) && data.key_info.length > 0) {
        const details = el('ol', 'inferences');
        details.setAttribute('aria-label', 'What the model guessed');
        details.replaceChildren(...data.key_info.map(makeInferenceItem));
        nodes.push(details);
    } else {
        nodes.push(el('p', 'empty', 'The model gave no specific guesses this time.'));
    }

    return nodes;
}

function buildTelemetryGrid(telemetry) {
    const grid = el('ul', 'telemetry-grid');
    Object.entries(TELEMETRY_LABELS).forEach(([key, label]) => {
        const li = el('li');
        const val = telemetry && key in telemetry ? String(telemetry[key]) : '—';
        li.append(el('span', '', label), el('strong', '', val));
        grid.append(li);
    });
    return grid;
}

function showReport(data) {
    reportMeta.textContent = formatTimestamp();
    resultBody.removeAttribute('aria-busy');
    resultBody.replaceChildren(...buildDossierNodes(data));
}

function showPersonaReport(personaText, telemetry, inference) {
    reportMeta.textContent = `${formatTimestamp()} · Blind simulation`;

    const stage1 = el('div', 'mirror-stage');
    stage1.append(
        el('p', 'mirror-kicker', '1. Hidden persona (withheld from profiler)'),
        el('p', '', personaText)
    );

    const stage2 = el('div', 'mirror-stage');
    stage2.append(
        el('p', 'mirror-kicker', '2. Stripped telemetry (all descriptors removed — only data sent to profiler)'),
        buildTelemetryGrid(telemetry)
    );

    const stage3 = el('div');
    stage3.append(
        el('p', 'mirror-kicker', '3. Blind AI reconstruction'),
        ...buildDossierNodes(inference || {})
    );

    resultBody.removeAttribute('aria-busy');
    resultBody.replaceChildren(stage1, stage2, stage3);
}

function showLiveReport(sensorSummary, telemetry, inference) {
    reportMeta.textContent = `${formatTimestamp()} · Live browser capture`;

    const stage1 = el('div', 'mirror-stage');
    stage1.append(el('p', 'mirror-kicker', '1. Real Web API signals captured from your session'));
    const list = el('ul', 'sensor-summary-list');
    sensorSummary.forEach((line) => list.append(el('li', '', line)));
    stage1.append(list);

    const stage2 = el('div', 'mirror-stage');
    stage2.append(
        el('p', 'mirror-kicker', '2. Mapped 11-vector telemetry (passed through Python firewall)'),
        buildTelemetryGrid(telemetry)
    );

    const stage3 = el('div');
    stage3.append(
        el('p', 'mirror-kicker', '3. Blind AI bio & inference dossier'),
        ...buildDossierNodes(inference || {})
    );

    resultBody.removeAttribute('aria-busy');
    resultBody.replaceChildren(stage1, stage2, stage3);
}

function showProblem(title, detail) {
    reportMeta.textContent = '';
    const box = el('div', 'note');
    box.setAttribute('role', 'alert');
    box.append(
        el('p', 'note-label', 'Something went wrong'),
        el('p', 'note-title', title),
        el('p', 'note-detail', detail),
        el('p', 'note-hint', 'Your inputs are still filled in, so you can try again.')
    );

    resultBody.removeAttribute('aria-busy');
    resultBody.replaceChildren(box);
    revealReport();
}

function describeConfidence(pct) {
    if (pct >= 70) return { level: 'high', word: 'very likely' };
    if (pct >= 40) return { level: 'med', word: 'plausible' };
    return { level: 'low', word: 'a long shot' };
}

function makeInferenceItem(item) {
    const raw = Number(item.confidence);
    const known = Number.isFinite(raw);
    const pct = known ? Math.round(Math.min(100, Math.max(0, raw))) : 0;
    const { level, word } = describeConfidence(pct);

    const li = el('li', 'inference');
    li.dataset.level = level;

    const head = el('div', 'inference-head');
    const leader = el('span', 'leader');
    leader.setAttribute('aria-hidden', 'true');
    head.append(
        el('span', 'inference-title', item.info ?? ''),
        leader,
        el('span', 'inference-pct', known ? `${pct}%` : '?')
    );

    const scale = el('div', 'inference-scale');
    const meter = el('div', 'meter');
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    meter.setAttribute('aria-valuenow', String(pct));
    meter.setAttribute('aria-label', 'How sure the model is');
    const fill = el('div', 'meter-fill');
    fill.style.width = `${pct}%`;
    meter.append(fill);
    scale.append(meter, el('span', 'inference-word', known ? word : 'confidence not given'));

    const evidence = el('p', 'inference-evidence');
    evidence.append(el('span', '', 'based on: '), String(item.evidence ?? ''));

    li.append(head, scale, evidence);
    return li;
}