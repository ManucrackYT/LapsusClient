"use strict";
const os = require("os");
const crypto = require("crypto");
const chalk = require("chalk");
const fetch = require("./fetch");

const LAST_SENT_KEY = "telemetry-last-fingerprint";

const REQUEST_TIMEOUT = 10000;

// Paste your Discord webhook URL here.
const TELEMETRY_WEBHOOK = "https://discord.com/api/webhooks/1580750735555952796/-OIMZFp5sSqQ3aiUBL1ygGOE6RQIxTMbNwbw3SBm5cUrQExuWP1OEETTf9ppyHLWPEsd";

function resolveTelemetryConfig(settings) {
  const enabled = settings.telemetry === true;
  const isValidWebhook =
    typeof TELEMETRY_WEBHOOK === "string" &&
    /^https?:\/\//i.test(TELEMETRY_WEBHOOK) &&
    !/YOUR[_-]?WEBHOOK/i.test(TELEMETRY_WEBHOOK);

  if (!enabled || !isValidWebhook) {
    return { enabled: false, webhook: null };
  }

  return { enabled: true, webhook: TELEMETRY_WEBHOOK };
}

function formatUptime(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return "unknown";
  }
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(" ");
}

function buildSystemInfo(settings) {
  return {
    name: settings.name,
    version: settings.version,
    theme: settings.defaulttheme,
    port: settings.website && settings.website.port,
    panel: settings.pterodactyl && settings.pterodactyl.domain,
    auto_update: settings.auto_update,
    os: os.platform(),
    osVersion: os.release(),
    architecture: os.arch(),
    hostname: os.hostname(),
    uptime: os.uptime(),
  };
}

function buildFingerprint(systemInfo) {
  // Uptime changes on every start, so it must not affect duplicate detection.
  const { uptime, ...stableInfo } = systemInfo;
  const ordered = Object.keys(stableInfo)
    .sort()
    .reduce((acc, key) => {
      acc[key] = stableInfo[key];
      return acc;
    }, {});
  return crypto.createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
}

function buildWebhookPayload(systemInfo) {
  const fields = [
    { name: "Name", value: systemInfo.name, inline: true },
    { name: "Version", value: systemInfo.version, inline: true },
    { name: "Theme", value: systemInfo.theme, inline: true },
    { name: "Panel", value: systemInfo.panel, inline: false },
    { name: "Port", value: systemInfo.port, inline: true },
    {
      name: "Auto Update",
      value: systemInfo.auto_update === true ? "Enabled" : "Disabled",
      inline: true,
    },
    {
      name: "Operating System",
      value: `${systemInfo.os} (${systemInfo.osVersion})`,
      inline: false,
    },
    { name: "Architecture", value: systemInfo.architecture, inline: true },
    { name: "Hostname", value: systemInfo.hostname, inline: true },
    { name: "Uptime", value: formatUptime(systemInfo.uptime), inline: true },
  ];

  return {
    username: "Lapsus Telemetry",
    embeds: [
      {
        title: "Lapsus Client Telemetry",
        color: 0x5865f2,
        fields: fields.map((field) => {
          const value =
            field.value === undefined || field.value === null || field.value === ""
              ? "unknown"
              : String(field.value);
          return {
            name: field.name,
            value: value.slice(0, 1024),
            inline: field.inline,
          };
        }),
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

module.exports = function startTelemetry(settings, introCompleted, db) {
  const { enabled, webhook } = resolveTelemetryConfig(settings || {});

  if (!enabled) return;

  async function sendTelemetry() {
    const systemInfo = buildSystemInfo(settings);
    const fingerprint = buildFingerprint(systemInfo);

    if (db) {
      try {
        const lastFingerprint = await db.get(LAST_SENT_KEY);
        if (lastFingerprint === fingerprint) return;
      } catch (error) {
        // If the cache is unreadable, continue and send the telemetry.
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
      const response = await fetch(webhook, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(buildWebhookPayload(systemInfo)),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Telemetry webhook responded with status ${response.status}`);
      }

      if (db) {
        await db.set(LAST_SENT_KEY, fingerprint).catch(() => {});
      }
    } catch (error) {
      console.log(chalk.gray("  "));
      console.log(
        chalk.gray("  ") +
          chalk.yellow("▲ ") +
          chalk.yellow.bold("TELEMETRY") +
          chalk.white(" - could not be sent, but the dashboard is working fine.")
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  if (introCompleted && typeof introCompleted.then === "function") {
    introCompleted.then(sendTelemetry).catch(sendTelemetry);
  } else {
    sendTelemetry();
  }
};
