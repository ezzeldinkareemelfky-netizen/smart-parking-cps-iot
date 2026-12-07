(function () {
  const MAX_TIMELINE = 40;
  const RING_CIRCUMFERENCE = 2 * Math.PI * 50; // r = 50 -> 314.16

  // Header badges
  const simModeBadgeEl = document.getElementById('sim-mode-badge');
  const mqttStatusEl = document.getElementById('mqtt-status');
  const systemStatusEl = document.getElementById('system-status');

  // Summary cards
  const totalCapacityEl = document.getElementById('total-capacity');
  const totalSlotsEl = document.getElementById('total-slots');
  const occupiedEl = document.getElementById('occupied-count');
  const occupiedCardEl = document.getElementById('occupied-card');
  const lotStateEl = document.getElementById('lot-state');
  const availableEl = document.getElementById('available-count');
  const availableCardEl = document.getElementById('available-card');
  const entryPolicyNoteEl = document.getElementById('entry-policy-note');
  const occupancyRateEl = document.getElementById('occupancy-rate');
  const rateCardEl = document.getElementById('rate-card');
  const rateThresholdNoteEl = document.getElementById('rate-threshold-note');
  const gateStateEl = document.getElementById('gate-state');
  const gateDetailEl = document.getElementById('gate-detail');
  const gateSummaryCardEl = document.getElementById('gate-summary-card');
  const lastUpdatedEl = document.getElementById('last-updated');

  // Occupancy visualization
  const occupancyFractionEl = document.getElementById('occupancy-fraction');
  const occupancyRingEl = document.getElementById('occupancy-ring');
  const ringPercentEl = document.getElementById('ring-percent');
  const barLabelStatusEl = document.getElementById('bar-label-status');
  const barLabelCountEl = document.getElementById('bar-label-count');
  const occupancyProgressEl = document.getElementById('occupancy-progressbar');
  const occupancyBarEl = document.getElementById('occupancy-bar');

  // Gate visualization
  const gateStageEl = document.getElementById('gate-stage');
  const gateArmEl = document.getElementById('gate-arm');
  const gatePostLedEl = document.getElementById('gate-post-led');
  const gateObstacleMarkerEl = document.getElementById('gate-obstacle-marker');
  const gateVisualBadgeEl = document.getElementById('gate-visual-badge');
  const gateVisStateEl = document.getElementById('gate-vis-state');
  const gateVisAngleEl = document.getElementById('gate-vis-angle');
  const gateVisDirectionEl = document.getElementById('gate-vis-direction');
  const gateVisSensorsEl = document.getElementById('gate-vis-sensors');

  // Safety & health panel
  const telemetryNoteEl = document.getElementById('telemetry-note');
  const healthMqttEl = document.getElementById('health-mqtt');
  const healthControllerEl = document.getElementById('health-controller');
  const healthEmergencyEl = document.getElementById('health-emergency');
  const healthSensorsEl = document.getElementById('health-sensors');
  const healthFaultEl = document.getElementById('health-fault');
  const healthLastUpdateEl = document.getElementById('health-last-update');

  // Alerts
  const countCriticalEl = document.getElementById('count-critical');
  const countWarningEl = document.getElementById('count-warning');
  const countInfoEl = document.getElementById('count-info');
  const alertsCriticalEl = document.getElementById('alerts-critical');
  const alertsWarningEl = document.getElementById('alerts-warning');
  const alertsInfoEl = document.getElementById('alerts-info');

  // Controls + confirmation
  const confirmBarEl = document.getElementById('confirm-bar');
  const confirmTextEl = document.getElementById('confirm-text');
  const confirmSendBtn = document.getElementById('confirm-send-btn');
  const confirmCancelBtn = document.getElementById('confirm-cancel-btn');
  const lastCommandEl = document.getElementById('last-command');
  const controlFeedbackEl = document.getElementById('control-feedback');

  // Timeline
  const timelineCountEl = document.getElementById('timeline-count');
  const timelineEl = document.getElementById('event-timeline');

  let pendingCommand = null;
  let lastTriggerButton = null;
  let prevState = null;
  const seenAlertIds = new Set();
  const timelineItems = [];

  function setPill(el, text, level) {
    el.textContent = text;
    el.className = `pill pill-${level}`;
  }

  function formatTime(iso) {
    if (!iso) return '--';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleTimeString();
  }

  function resolveCpsGateState(state) {
    const gate = state.gate || {};
    const sys = state.system || {};
    if (gate.cpsGateState) return gate.cpsGateState;
    if (gate.state === 'HOLD_OBSTRUCTED') return 'BLOCKED';
    if (gate.state === 'FAULT_SAFE') {
      return sys.emergencyActive || sys.mode === 'EMERGENCY' ? 'EMERGENCY' : 'FAULT';
    }
    return gate.state || 'UNKNOWN';
  }

  function resolveCpsParkingState(state) {
    const occ = state.occupancy || {};
    if (occ.cpsParkingState) return occ.cpsParkingState;
    if (occ.lotState === 'DEGRADED') return 'FAULT';
    if (occ.lotState === 'FULL' || (occ.occupiedCount >= (occ.totalSlots || 4))) return 'FULL';
    if (occ.lotState === 'AVAILABLE') {
      return (occ.occupiedCount || 0) === 0 ? 'EMPTY' : 'PARTIALLY_OCCUPIED';
    }
    return occ.lotState || 'UNKNOWN';
  }

  function pushTimeline(kind, title, detail, timestampIso) {
    timelineItems.unshift({
      kind,
      title,
      detail,
      timestamp: timestampIso || new Date().toISOString(),
    });
    if (timelineItems.length > MAX_TIMELINE) {
      timelineItems.length = MAX_TIMELINE;
    }
  }

  function trackTimelineChanges(state, reason) {
    if (!prevState) {
      if (Array.isArray(state.alerts)) {
        for (const alert of [...state.alerts].reverse()) {
          seenAlertIds.add(alert.id);
          const kind = alert.severity === 'CRITICAL' ? 'fault' : 'gate';
          pushTimeline(kind, `[${alert.severity}] ${alert.code}`, alert.message, alert.timestamp);
        }
      }
      pushTimeline('mqtt', 'Dashboard Synced', `Initial MQTT status: ${state.mqttStatus}`, new Date().toISOString());
      prevState = state;
      return;
    }

    if (prevState.mqttStatus !== state.mqttStatus) {
      pushTimeline('mqtt', 'MQTT Connection', `Broker status changed: ${prevState.mqttStatus} -> ${state.mqttStatus}`, new Date().toISOString());
    }

    const prevGate = resolveCpsGateState(prevState);
    const curGate = resolveCpsGateState(state);
    if (prevGate !== curGate) {
      const kind = curGate === 'EMERGENCY' ? 'emergency' : curGate === 'FAULT' ? 'fault' : 'gate';
      pushTimeline(kind, `Gate: ${curGate}`, `${prevGate} -> ${curGate} (dir: ${state.gate?.direction || 'NONE'})`, state.gate?.timestamp);
    }

    for (let id = 1; id <= 4; id += 1) {
      const pSlot = prevState.slots?.[id] || {};
      const cSlot = state.slots?.[id] || {};
      if (pSlot.status !== cSlot.status && cSlot.status !== 'UNKNOWN') {
        const kind = cSlot.fault || cSlot.status === 'FAULT' ? 'fault' : cSlot.occupied ? 'entry' : 'exit';
        pushTimeline(kind, `Slot ${id}: ${cSlot.status}`, `Slot ${id} changed from ${pSlot.status || 'UNKNOWN'} to ${cSlot.status}`, cSlot.timestamp);
      }
    }

    if (Array.isArray(state.alerts)) {
      for (const alert of [...state.alerts].reverse()) {
        if (!seenAlertIds.has(alert.id)) {
          seenAlertIds.add(alert.id);
          const kind = alert.code?.includes('EMERGENCY')
            ? 'emergency'
            : alert.severity === 'CRITICAL'
              ? 'fault'
              : alert.code?.includes('ENTRY')
                ? 'entry'
                : alert.code?.includes('EXIT')
                  ? 'exit'
                  : 'gate';
          pushTimeline(kind, `[${alert.severity}] ${alert.code}`, alert.message, alert.timestamp);
        }
      }
    }

    if (reason === 'telemetry' && state.telemetry && state.telemetry.cycle !== prevState.telemetry?.cycle) {
      pushTimeline('mqtt', `Telemetry #${state.telemetry.cycle}`, state.telemetry.event || 'TELEMETRY', state.telemetry.timestamp);
    }

    prevState = state;
  }

  function renderTimeline() {
    timelineCountEl.textContent = `${timelineItems.length} event${timelineItems.length === 1 ? '' : 's'}`;
    timelineEl.innerHTML = '';

    if (timelineItems.length === 0) {
      const li = document.createElement('li');
      li.className = 'alert-empty';
      li.textContent = 'Waiting for live MQTT events...';
      timelineEl.appendChild(li);
      return;
    }

    for (const item of timelineItems) {
      const li = document.createElement('li');
      li.className = `timeline-item kind-${item.kind}`;

      const head = document.createElement('div');
      head.className = 'timeline-head';

      const titleSpan = document.createElement('span');
      titleSpan.textContent = item.title;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'alert-time';
      timeSpan.textContent = formatTime(item.timestamp);

      const desc = document.createElement('div');
      desc.textContent = item.detail || '';

      head.appendChild(titleSpan);
      head.appendChild(timeSpan);
      li.appendChild(head);
      li.appendChild(desc);
      timelineEl.appendChild(li);
    }
  }

  function renderAlertBucket(listEl, items, emptyText) {
    listEl.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'alert-empty';
      empty.textContent = emptyText;
      listEl.appendChild(empty);
      return;
    }

    for (const alert of items) {
      const li = document.createElement('li');
      li.className = `alert-item severity-${alert.severity || 'INFO'}`;

      const head = document.createElement('div');
      head.className = 'alert-head';

      const codeSpan = document.createElement('span');
      codeSpan.textContent = `[${alert.severity || 'INFO'}] ${alert.code || 'EVENT'}`;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'alert-time';
      timeSpan.textContent = formatTime(alert.timestamp);

      const msg = document.createElement('div');
      msg.textContent = alert.message || '';

      head.appendChild(codeSpan);
      head.appendChild(timeSpan);
      li.appendChild(head);
      li.appendChild(msg);
      listEl.appendChild(li);
    }
  }

  function renderState(state, reason) {
    if (!state) return;

    trackTimelineChanges(state, reason);

    const sys = state.system || {};
    const occ = state.occupancy || {};
    const gate = state.gate || {};
    const total = occ.capacity ?? occ.totalSlots ?? 4;
    const occupied = occ.occupiedCount ?? 0;
    const faultCount = occ.faultCount ?? 0;
    const unknownCount = occ.unknownCount ?? 0;
    const available = occ.availableCount ?? Math.max(0, total - occupied - faultCount - unknownCount);
    const ratePct = total > 0 ? Math.round((occupied / total) * 100) : 0;
    const cpsGate = resolveCpsGateState(state);
    const cpsParking = resolveCpsParkingState(state);
    const isSimulated = sys.source === 'simulator' || sys.mode === 'SIMULATION';

    // 1. Header Badges
    const modeLabel = sys.mode && sys.mode !== 'UNKNOWN' ? sys.mode : 'SIMULATION';
    const modeLevel = modeLabel === 'EMERGENCY' || modeLabel === 'FAULT' ? 'danger' : 'info';
    setPill(simModeBadgeEl, `MODE: ${modeLabel}`, modeLevel);

    const mqttStatus = state.mqttStatus || 'UNKNOWN';
    if (mqttStatus === 'CONNECTED') {
      setPill(mqttStatusEl, 'MQTT CONNECTED', 'ok');
    } else if (mqttStatus === 'CONNECTING' || mqttStatus === 'RECONNECTING') {
      setPill(mqttStatusEl, `MQTT ${mqttStatus}`, 'warn');
    } else {
      setPill(mqttStatusEl, `MQTT ${mqttStatus}`, 'danger');
    }

    const sysStatus = sys.status || 'UNKNOWN';
    if (sysStatus === 'ONLINE') {
      const ctrlLevel = sys.emergencyActive || cpsGate === 'FAULT' || cpsParking === 'FAULT' ? 'danger' : 'ok';
      setPill(systemStatusEl, `CONTROLLER ${sysStatus}`, ctrlLevel);
    } else if (sysStatus === 'OFFLINE') {
      setPill(systemStatusEl, 'CONTROLLER OFFLINE', 'danger');
    } else {
      setPill(systemStatusEl, `CONTROLLER ${sysStatus}`, 'neutral');
    }

    // 2. Summary Cards
    totalCapacityEl.textContent = total;
    totalSlotsEl.textContent = `${total} HC-SR04 Monitored Slots`;
    occupiedEl.textContent = occupied;
    availableEl.textContent = available;
    occupancyRateEl.textContent = `${ratePct}%`;
    lotStateEl.textContent = occ.lotState && occ.lotState !== cpsParking
      ? `Lot: ${occ.lotState} (${cpsParking})`
      : `Lot: ${occ.lotState || cpsParking}`;

    const entryAllowed = occ.entryAllowed !== undefined
      ? Boolean(occ.entryAllowed) && cpsGate !== 'EMERGENCY' && cpsGate !== 'FAULT'
      : cpsParking !== 'FULL' && cpsParking !== 'FAULT' && cpsGate !== 'EMERGENCY' && cpsGate !== 'FAULT' && unknownCount === 0;
    entryPolicyNoteEl.textContent = cpsParking === 'FULL'
      ? 'Entry: DENIED (Lot Full)'
      : cpsParking === 'FAULT' || cpsGate === 'FAULT' || cpsGate === 'EMERGENCY'
        ? `Entry: DENIED (${faultCount > 0 ? `${faultCount} Fault Slot` : 'Safety Hold'})`
        : entryAllowed
          ? 'Entry: Permitted'
          : 'Entry: Pending Boot Settle';

    occupiedCardEl.className = `card metric-card ${occupied >= total ? 'state-danger' : occupied > 0 ? 'state-warn' : 'state-ok'}`;
    availableCardEl.className = `card metric-card ${!entryAllowed || available === 0 ? 'state-danger' : faultCount > 0 || available <= 1 ? 'state-warn' : 'state-ok'}`;
    rateCardEl.className = `card metric-card ${ratePct >= 100 ? 'state-danger' : ratePct >= 75 ? 'state-warn' : 'state-ok'}`;
    rateThresholdNoteEl.textContent = ratePct >= 100
      ? 'Threshold: Full (100%)'
      : ratePct >= 75
        ? 'Threshold: High (>=75%)'
        : 'Threshold: Normal';

    gateStateEl.textContent = cpsGate;
    const angle = gate.angleDeg !== null && gate.angleDeg !== undefined ? `${gate.angleDeg}°` : '--';
    gateDetailEl.textContent = `Dir: ${gate.direction || 'NONE'} | Angle: ${angle}`;
    gateSummaryCardEl.className = `card metric-card ${
      cpsGate === 'EMERGENCY' || cpsGate === 'FAULT'
        ? 'state-danger'
        : cpsGate === 'BLOCKED' || cpsGate === 'OPENING' || cpsGate === 'CLOSING'
          ? 'state-warn'
          : 'state-ok'
    }`;

    lastUpdatedEl.textContent = state.lastMessageAt
      ? `Last MQTT update: ${formatTime(state.lastMessageAt)} (${state.messageCount || 0} msgs)`
      : 'No MQTT messages yet';

    // 3. Four Parking Slots
    let healthySlots = 0;
    let faultedSlots = 0;
    for (let id = 1; id <= 4; id += 1) {
      const card = document.querySelector(`.slot-card[data-slot="${id}"]`);
      if (!card) continue;
      const slot = (state.slots && state.slots[id]) || {};
      const status = slot.status || (slot.occupied ? 'OCCUPIED' : 'UNKNOWN');
      const slotSimulated = isSimulated || slot.source === 'simulator';
      const sensorModeTag = slotSimulated ? 'HC-SR04 SIMULATED' : 'HC-SR04 OK';

      card.classList.remove('is-free', 'is-occupied', 'is-fault', 'is-unknown');
      const iconEl = card.querySelector('.slot-icon');
      const statusEl = card.querySelector('.slot-status');
      const healthEl = card.querySelector('.slot-health');
      const metaEl = card.querySelector('.slot-meta');

      if (slot.fault || status === 'FAULT') {
        card.classList.add('is-fault');
        iconEl.textContent = '!';
        statusEl.textContent = 'FAULT';
        healthEl.textContent = slotSimulated ? 'Sensor: FAULT / STALE (SIMULATED)' : 'Sensor: FAULT / STALE';
        faultedSlots += 1;
      } else if (slot.occupied || status === 'OCCUPIED') {
        card.classList.add('is-occupied');
        iconEl.textContent = 'P';
        statusEl.textContent = 'OCCUPIED';
        healthEl.textContent = `Sensor: ${sensorModeTag}`;
        healthySlots += 1;
      } else if (status === 'FREE') {
        card.classList.add('is-free');
        iconEl.textContent = '✓';
        statusEl.textContent = 'AVAILABLE';
        healthEl.textContent = `Sensor: ${sensorModeTag}`;
        healthySlots += 1;
      } else {
        card.classList.add('is-unknown');
        iconEl.textContent = '?';
        statusEl.textContent = 'UNKNOWN';
        healthEl.textContent = 'Sensor: Awaiting data';
      }

      metaEl.textContent = slot.timestamp ? `Last update: ${formatTime(slot.timestamp)}` : 'Last update: --';
    }

    // 4. Occupancy Visualization
    const levelClass = ratePct >= 100 || faultCount > 0 ? 'level-danger' : ratePct >= 75 ? 'level-warn' : 'level-ok';
    const fractionBadge = faultCount > 0
      ? `${occupied}/${total} Occ · ${available} Free · ${faultCount} Fault`
      : `${occupied} / ${total} Occupied`;
    setPill(occupancyFractionEl, fractionBadge, ratePct >= 100 || faultCount > 0 ? 'danger' : ratePct >= 75 ? 'warn' : 'ok');

    ringPercentEl.textContent = `${ratePct}%`;
    occupancyRingEl.className = `ring-fg ${levelClass}`;
    occupancyRingEl.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratePct / 100));

    barLabelStatusEl.textContent = `Lot Status: ${cpsParking}`;
    barLabelCountEl.textContent = `${occupied} Occ · ${available} Free · ${faultCount} Fault · ${unknownCount} Unk`;
    occupancyProgressEl.setAttribute('aria-valuenow', String(occupied));
    occupancyBarEl.className = `progress-fill ${levelClass}`;
    occupancyBarEl.style.width = `${Math.min(100, Math.max(0, ratePct))}%`;

    // 5. Gate Visualization
    gateStageEl.dataset.gateState = cpsGate;
    const numericAngle = typeof gate.angleDeg === 'number'
      ? gate.angleDeg
      : cpsGate === 'OPEN'
        ? 90
        : cpsGate === 'OPENING' || cpsGate === 'CLOSING' || cpsGate === 'BLOCKED'
          ? 45
          : 0;
    gateArmEl.style.transform = `rotate(${-numericAngle}deg)`;
    gatePostLedEl.style.background =
      cpsGate === 'EMERGENCY' || cpsGate === 'FAULT'
        ? 'var(--danger)'
        : cpsGate === 'BLOCKED'
          ? 'var(--warn)'
          : cpsGate === 'OPEN' || cpsGate === 'OPENING'
            ? 'var(--ok)'
            : 'var(--info)';

    gateObstacleMarkerEl.classList.toggle('hidden', !(gate.obstructed || cpsGate === 'BLOCKED'));
    const gateBadgeLevel =
      cpsGate === 'EMERGENCY' || cpsGate === 'FAULT'
        ? 'danger'
        : cpsGate === 'BLOCKED' || cpsGate === 'OPENING' || cpsGate === 'CLOSING'
          ? 'warn'
          : cpsGate === 'OPEN' || cpsGate === 'CLOSED'
            ? 'ok'
            : 'neutral';
    setPill(gateVisualBadgeEl, cpsGate, gateBadgeLevel);

    gateVisStateEl.textContent = cpsGate;
    gateVisAngleEl.textContent = `${numericAngle}° (${gate.barrierPosition || '--'})`;
    gateVisDirectionEl.textContent = gate.direction || 'NONE';
    gateVisSensorsEl.textContent = gate.obstructed
      ? 'OBSTRUCTED'
      : gate.entrySensor
        ? 'Entry IR Active'
        : gate.exitSensor
          ? 'Exit IR Active'
          : 'Clear';

    // 6. Safety & System Health Panel
    telemetryNoteEl.textContent = state.telemetry
      ? `Cycle ${state.telemetry.cycle ?? '--'}: ${state.telemetry.event || 'TELEMETRY'}`
      : 'Waiting for telemetry...';

    healthMqttEl.textContent = `${mqttStatus} (${state.brokerUrl || '127.0.0.1:1883'})`;
    healthMqttEl.className = `health-value ${mqttStatus === 'CONNECTED' ? 'is-ok' : 'is-danger'}`;

    healthControllerEl.textContent = `${sysStatus} / ${modeLabel}`;
    healthControllerEl.className = `health-value ${sysStatus === 'ONLINE' ? 'is-ok' : 'is-danger'}`;

    healthEmergencyEl.textContent = sys.emergencyActive || cpsGate === 'EMERGENCY'
      ? 'ACTIVE — MOTION DISABLED'
      : 'INACTIVE (Safe)';
    healthEmergencyEl.className = `health-value ${sys.emergencyActive || cpsGate === 'EMERGENCY' ? 'is-danger' : 'is-ok'}`;

    healthSensorsEl.textContent = faultedSlots > 0
      ? `${healthySlots}/4 ${isSimulated ? 'SIMULATED' : 'OK'} (${faultedSlots} Fault)`
      : `${healthySlots}/4 Slots ${isSimulated ? 'SIMULATED' : 'OK'}`;
    healthSensorsEl.className = `health-value ${faultedSlots > 0 ? 'is-warn' : 'is-ok'}`;

    const hasFault = cpsGate === 'FAULT' || cpsParking === 'FAULT' || faultedSlots > 0;
    healthFaultEl.textContent = hasFault
      ? `FAULT LATCHED (${cpsParking === 'FAULT' ? 'Parking' : 'Gate'})`
      : 'No Active Faults';
    healthFaultEl.className = `health-value ${hasFault ? 'is-danger' : 'is-ok'}`;

    healthLastUpdateEl.textContent = state.lastMessageAt ? formatTime(state.lastMessageAt) : '--';

    // 7. Alerts Panel (separated into CRITICAL / WARNING / INFO)
    const alerts = Array.isArray(state.alerts) ? state.alerts : [];
    const criticalAlerts = alerts.filter((a) => a.severity === 'CRITICAL');
    const warningAlerts = alerts.filter((a) => a.severity === 'WARNING');
    const infoAlerts = alerts.filter((a) => a.severity !== 'CRITICAL' && a.severity !== 'WARNING');

    countCriticalEl.textContent = `CRITICAL: ${criticalAlerts.length}`;
    countWarningEl.textContent = `WARNING: ${warningAlerts.length}`;
    countInfoEl.textContent = `INFO: ${infoAlerts.length}`;

    renderAlertBucket(alertsCriticalEl, criticalAlerts, 'No critical alerts.');
    renderAlertBucket(alertsWarningEl, warningAlerts, 'No warning alerts.');
    renderAlertBucket(alertsInfoEl, infoAlerts, 'No informational alerts.');

    // 8. Timeline
    renderTimeline();
  }

  function showConfirm(kind, action, label, triggerBtn) {
    pendingCommand = { kind, action, label };
    lastTriggerButton = triggerBtn;
    confirmTextEl.textContent = `Confirm sending "${label}" (${kind}:${action}) to local CPS controller?`;
    confirmBarEl.classList.remove('hidden');
    confirmSendBtn.focus();
  }

  function hideConfirm(restoreFocus = false) {
    pendingCommand = null;
    confirmBarEl.classList.add('hidden');
    if (restoreFocus && lastTriggerButton) {
      lastTriggerButton.focus();
    }
  }

  async function executeControl(kind, action, label) {
    controlFeedbackEl.textContent = `Sending ${label} (${kind}:${action})...`;
    try {
      const res = await fetch('/api/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, payload: { action } }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        controlFeedbackEl.textContent = `Request failed: ${data.error || res.statusText}`;
        return;
      }
      const sentTime = formatTime(data.payload.timestamp);
      lastCommandEl.textContent = `${label} (${data.topic} -> ${action}) at ${sentTime}`;
      controlFeedbackEl.textContent = `Published request ${action} to ${data.topic}. Awaiting local CPS validation.`;
      pushTimeline('gate', `Control Request: ${action}`, `Published to ${data.topic} (subject to CPS safety rules)`, data.payload.timestamp);
      renderTimeline();
    } catch (err) {
      controlFeedbackEl.textContent = `Request error: ${err.message}`;
    }
  }

  document.querySelectorAll('.controls-group button').forEach((btn) => {
    btn.addEventListener('click', () => {
      showConfirm(btn.dataset.kind, btn.dataset.action, btn.dataset.label, btn);
    });
  });

  confirmSendBtn.addEventListener('click', () => {
    if (!pendingCommand) return;
    const { kind, action, label } = pendingCommand;
    hideConfirm(true);
    executeControl(kind, action, label);
  });

  confirmCancelBtn.addEventListener('click', () => {
    controlFeedbackEl.textContent = 'Command cancelled before publishing.';
    hideConfirm(true);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !confirmBarEl.classList.contains('hidden')) {
      controlFeedbackEl.textContent = 'Command cancelled before publishing.';
      hideConfirm(true);
    }
  });

  // Initial fetch + live SSE stream
  fetch('/api/state')
    .then((r) => r.json())
    .then((s) => renderState(s, 'initial'))
    .catch(() => {});

  const events = new EventSource('/api/events');
  events.addEventListener('snapshot', (e) => {
    const parsed = JSON.parse(e.data);
    renderState(parsed.state, parsed.reason || 'snapshot');
  });
  events.addEventListener('update', (e) => {
    const parsed = JSON.parse(e.data);
    renderState(parsed.state, parsed.reason || 'update');
  });
  events.onerror = () => {
    setPill(mqttStatusEl, 'DASHBOARD STREAM RECONNECTING', 'warn');
  };
})();
