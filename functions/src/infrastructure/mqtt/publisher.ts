import mqtt from "mqtt";

const MQTT_IDLE_REUSE_MS = Math.max(1_000, Number(process.env.MQTT_IDLE_REUSE_MS || 10_000));

let mqttClient: mqtt.MqttClient | null = null;
let mqttConnectPromise: Promise<mqtt.MqttClient> | null = null;
let mqttIdleTimer: NodeJS.Timeout | null = null;

function clearIdleTimer() {
  if (!mqttIdleTimer) {
    return;
  }

  clearTimeout(mqttIdleTimer);
  mqttIdleTimer = null;
}

function scheduleIdleClose() {
  clearIdleTimer();
  mqttIdleTimer = setTimeout(() => {
    const clientToClose = mqttClient;
    mqttClient = null;
    mqttConnectPromise = null;
    if (!clientToClose) {
      return;
    }

    clientToClose.end(true);
  }, MQTT_IDLE_REUSE_MS);
}

function getBrokerUrl() {
  if (process.env.MQTT_URL) {
    return process.env.MQTT_URL.trim();
  }

  const host = process.env.MQTT_HOST?.trim();
  if (!host) {
    return null;
  }

  const protocol = (process.env.MQTT_PROTOCOL || "mqtts").trim();
  const port = Number(process.env.MQTT_PORT || (protocol === "mqtts" ? 8883 : 1883));
  return `${protocol}://${host}:${port}`;
}

function createMqttClient() {
  const brokerUrl = getBrokerUrl();
  if (!brokerUrl) {
    throw new Error("MQTT broker is not configured");
  }

  const client = mqtt.connect(brokerUrl, {
    username: process.env.MQTT_USERNAME,
    password: process.env.MQTT_PASSWORD,
    reconnectPeriod: 0,
    connectTimeout: 10_000,
    clean: true,
    rejectUnauthorized: process.env.MQTT_REJECT_UNAUTHORIZED !== "false"
  });

  client.on("close", () => {
    if (mqttClient === client) {
      mqttClient = null;
    }
    mqttConnectPromise = null;
  });

  client.on("error", (error) => {
    console.error("[mqtt] client error", error);
  });

  return client;
}

async function ensureClient() {
  if (mqttClient?.connected) {
    clearIdleTimer();
    return mqttClient;
  }

  if (mqttConnectPromise) {
    clearIdleTimer();
    return mqttConnectPromise;
  }

  const client = createMqttClient();
  mqttClient = client;
  mqttConnectPromise = new Promise<mqtt.MqttClient>((resolve, reject) => {
    const cleanup = () => {
      client.off("connect", handleConnect);
      client.off("error", handleError);
    };

    const handleConnect = () => {
      cleanup();
      resolve(client);
    };

    const handleError = (error: Error) => {
      cleanup();
      client.end(true);
      if (mqttClient === client) {
        mqttClient = null;
      }
      mqttConnectPromise = null;
      reject(error);
    };

    client.once("connect", handleConnect);
    client.once("error", handleError);
  });

  try {
    return await mqttConnectPromise;
  } finally {
    mqttConnectPromise = null;
  }
}

export async function publishMqttCommand(topic: string, payload: string) {
  const client = await ensureClient();

  try {
    await new Promise<void>((resolve, reject) => {
      client.publish(
        topic,
        payload,
        {
          qos: 1,
          retain: false
        },
        (error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        }
      );
    });
  } catch (error) {
    client.end(true);
    if (mqttClient === client) {
      mqttClient = null;
    }
    throw error;
  } finally {
    scheduleIdleClose();
  }
}
