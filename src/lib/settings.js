"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SETTINGS_PATH = path.join(__dirname, "..", "..", "settings.json");

function readSettings() {
  return JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
}

function ensureWebsiteSecret() {
  const settings = readSettings();
  if (!settings.website) settings.website = {};

  const secret = settings.website.secret;
  if (typeof secret !== "string" || secret.trim() === "") {
    settings.website.secret = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), "utf8");
  }

  return settings;
}

module.exports = { readSettings, ensureWebsiteSecret, SETTINGS_PATH };
