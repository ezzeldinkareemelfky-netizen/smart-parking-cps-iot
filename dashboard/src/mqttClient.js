const EventEmitter = require('events');
const mqtt = require('mqtt');

const DEFAULT_BROKER_URL = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
const MAX_ALERTS = 50;

const SUBSCRIBE_TOPICS = [
  'parking/slots/+/state',
  'parking/occupancy/state',
  'parking/gate/state',
  'parking/system/state',
  'parking/telemetry',
  'parking/alerts',
];

const CONTROL_TOPICS = {
  manual: 'parking/control/manual',
  emergency: 'parking/control/emergency',
  reset: 'parking/control/reset',
};

function createInitialState(brokerUrl) {
  return {
    mqttStatus: 'CONNECTING',
    brokerUrl,
    lastError: null,
    lastMessageAt: null,
    messageCount: 0,
    slots: {
      1: { slotId: 1, status: 'UNKNOWN', occupied: false, fault: false, source: null, timestamp: null },
      2: { slotId: 2, status: 'UNKNOWN', occupied: false, fault: false, source: null, timestamp: null },
      3: { slotId: 3, status: 'UNKNOWN', occupied: false, fault: false, source: null, timestamp: null },
      4: { slotId: 4, status: 'UNKNOWN', occupied: false, fault: false, source: null, timestamp: null },
    },
    occupancy: {
      capacity: 4,
      totalSlots: 4,
      occupiedCount: 0,
      availableCount: 0,
      faultCount: 0,
      unknownCount: 4,
      entryAllowed: false,
      lotState: 'UNKNOWN',
      source: null,
      timestamp: null,
    },
    gate: {
      state: 'UNKNOWN',
      direction: 'NONE',
      barrierPosition: 'UNKNOWN',
      angleDeg: null,
      obstructed: false,
      entrySensor: false,
      exitSensor: false,
      source: null,
      timestamp: null,
    },
    system: {
      status: 'UNKNOWN',
      mode: 'UNKNOWN',
      offlineCapable: true,
      emergencyActive: false,
      uptimeSec: 0,
      source: null,
      timestamp: null,
    },
    telemetry: null,
    alerts: [],
  };
}

class ParkingMqttClient extends EventEmitter {
  constructor(brokerUrl = DEFAULT_BROKER_URL) {
    super();
    this.brokerUrl = brokerUrl;
    this.state = createInitialState(brokerUrl);
    this.client = null;
  }

  connect() {
    if (this.client) return;

    const options = {
      clientId: `smart-parking-dashboard-${process.pid}-${Math.random().toString(16).slice(2, 6)}`,
      reconnectPeriod: 2000,
      connectTimeout: 5000,
      clean: true,
    };

    if (process.env.MQTT_USERNAME) {
      options.username = process.env.MQTT_USERNAME;
      options.password = process.env.MQTT_PASSWORD || '';
    }

    this.client = mqtt.connect(this.brokerUrl, options);

    this.client.on('connect', () => {
      this.state.mqttStatus = 'CONNECTED';
      this.state.lastError = null;
      this.client.subscribe(SUBSCRIBE_TOPICS, { qos: 1 }, (err) => {
        if (err) {
          this.state.lastError = `Subscribe error: ${err.message}`;
        }
        this.emitUpdate('mqtt_status');
      });
    });

    this.client.on('reconnect', () => {
      this.state.mqttStatus = 'RECONNECTING';
      this.emitUpdate('mqtt_status');
    });

    this.client.on('close', () => {
      if (this.state.mqttStatus !== 'DISCONNECTED') {
        this.state.mqttStatus = 'DISCONNECTED';
        this.emitUpdate('mqtt_status');
      }
    });

    this.client.on('offline', () => {
      this.state.mqttStatus = 'OFFLINE';
      this.emitUpdate('mqtt_status');
    });

    this.client.on('error', (err) => {
      this.state.mqttStatus = 'ERROR';
      this.state.lastError = err.message;
      this.emitUpdate('mqtt_status');
    });

    this.client.on('message', (topic, messageBuffer) => {
      this.handleMessage(topic, messageBuffer.toString('utf8'));
    });
  }

  handleMessage(topic, rawPayload) {
    let payload;
    try {
      payload = JSON.parse(rawPayload);
    } catch (err) {
      this.pushAlert({
        id: `parse-${Date.now()}`,
        severity: 'WARNING',
        code: 'INVALID_JSON',
        message: `Ignored non-JSON payload on ${topic}`,
        source: 'dashboard',
        timestamp: new Date().toISOString(),
      });
      this.emitUpdate('alert');
      return;
    }

    const nowIso = new Date().toISOString();
    this.state.lastMessageAt = nowIso;
    this.state.messageCount += 1;

    const slotMatch = /^parking\/slots\/([1-4])\/state$/.exec(topic);
    if (slotMatch) {
      const slotId = Number(slotMatch[1]);
      this.state.slots[slotId] = {
        ...this.state.slots[slotId],
        ...payload,
        slotId,
        timestamp: payload.timestamp || nowIso,
      };
      this.emitUpdate('slot');
      return;
    }

    if (topic === 'parking/occupancy/state') {
      this.state.occupancy = {
        ...this.state.occupancy,
        ...payload,
        timestamp: payload.timestamp || nowIso,
      };
      this.emitUpdate('occupancy');
      return;
    }

    if (topic === 'parking/gate/state') {
      this.state.gate = {
        ...this.state.gate,
        ...payload,
        timestamp: payload.timestamp || nowIso,
      };
      this.emitUpdate('gate');
      return;
    }

    if (topic === 'parking/system/state') {
      this.state.system = {
        ...this.state.system,
        ...payload,
        timestamp: payload.timestamp || nowIso,
      };
      this.emitUpdate('system');
      return;
    }

    if (topic === 'parking/telemetry') {
      this.state.telemetry = {
        ...payload,
        timestamp: payload.timestamp || nowIso,
      };
      this.emitUpdate('telemetry');
      return;
    }

    if (topic === 'parking/alerts') {
      this.pushAlert({
        id: payload.id || `alt-${Date.now()}`,
        severity: payload.severity || 'INFO',
        code: payload.code || 'EVENT',
        message: payload.message || JSON.stringify(payload),
        source: payload.source || 'unknown',
        timestamp: payload.timestamp || nowIso,
      });
      this.emitUpdate('alert');
    }
  }

  pushAlert(alert) {
    this.state.alerts.unshift(alert);
    if (this.state.alerts.length > MAX_ALERTS) {
      this.state.alerts.length = MAX_ALERTS;
    }
  }

  publishCommand(kind, payload) {
    const topic = CONTROL_TOPICS[kind];
    if (!topic) {
      return Promise.reject(new Error(`Unsupported control kind: ${kind}`));
    }
    if (!this.client || !this.client.connected) {
      return Promise.reject(new Error('MQTT client is not connected to broker'));
    }

    const message = JSON.stringify({
      ...payload,
      requestedBy: payload.requestedBy || 'dashboard',
      timestamp: payload.timestamp || new Date().toISOString(),
    });

    return new Promise((resolve, reject) => {
      this.client.publish(topic, message, { qos: 1, retain: false }, (err) => {
        if (err) return reject(err);
        resolve({ topic, payload: JSON.parse(message) });
      });
    });
  }

  emitUpdate(reason) {
    this.emit('update', { reason, state: this.getSnapshot() });
  }

  getSnapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }

  close() {
    return new Promise((resolve) => {
      if (!this.client) return resolve();
      this.client.end(false, () => {
        this.state.mqttStatus = 'DISCONNECTED';
        resolve();
      });
    });
  }
}

module.exports = {
  ParkingMqttClient,
  SUBSCRIBE_TOPICS,
  CONTROL_TOPICS,
};
