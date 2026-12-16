"use strict";

const fetch = require("./fetch");
const fs = require("fs");
const path = require("path");
const https = require("https");
const os = require("os");
const { readFileSync, createWriteStream, createReadStream, statSync, readdirSync } = fs;
const unzipper = require("unzipper");
const { exec } = require("child_process");
const fse = require("fs-extra");

const REPO_OWNER = "ManucrackYT";
const REPO_NAME = "LapsusClient";
const GITHUB_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const SETTINGS_FILE = path.join(__dirname, "../../settings.json");
const UPDATE_DIR = path.join(__dirname, "../../update.zip");
const APP_DIR = path.resolve(path.join(__dirname, "../.."));
const DATABASE_FILE = path.join(__dirname, "../../database.sqlite");
const BACKUP_ROOT = path.join(APP_DIR, "backups");
const ALLOWED_UPDATE_HOSTS = ["api.github.com", "github.com", "codeload.github.com", "objects.githubusercontent.com"];
const PRESERVED_ENTRIES = new Set(["settings.json", "database.sqlite", "backups", "temp_update", "update.zip"]);

const manualUpdate = {
    running: false,
    state: "idle",
    message: "",
    currentVersion: null,
    targetVersion: null,
    startedAt: null,
    finishedAt: null,
    log: []
};

function getCurrentVersion() {
    try {
        const settings = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
        return settings.version;
    } catch (error) {
        console.error("Error reading settings.json:", error);
        return "0.0.0";
    }
}

function normalizeVersion(version) {
    return String(version === undefined || version === null ? "" : version).trim().replace(/^v/i, "");
}

function versionParts(version) {
    return normalizeVersion(version).split(".").map(function (part) {
        const match = String(part).match(/\d+/);
        return match ? parseInt(match[0], 10) : 0;
    });
}

function compareVersions(a, b) {
    const partsA = versionParts(a);
    const partsB = versionParts(b);
    const length = Math.max(partsA.length, partsB.length);

    for (let i = 0; i < length; i++) {
        const valueA = partsA[i] || 0;
        const valueB = partsB[i] || 0;
        if (valueA > valueB) return 1;
        if (valueA < valueB) return -1;
    }

    return 0;
}

function isAllowedUpdateUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" && ALLOWED_UPDATE_HOSTS.includes(parsed.hostname);
    } catch (error) {
        return false;
    }
}

function buildArchiveUrl(tag) {
    const cleanTag = String(tag === undefined || tag === null ? "" : tag).trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cleanTag)) {
        throw new Error("The release tag contains invalid characters.");
    }
    return `https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/tags/${encodeURIComponent(cleanTag)}.zip`;
}

async function fetchLatestRelease() {
    const response = await fetch(GITHUB_API, {
        headers: {
            "User-Agent": "LapsusClient-Updater",
            "Accept": "application/vnd.github+json"
        }
    });

    if (!response.ok) {
        throw new Error(`GitHub API responded with HTTP ${response.status}.`);
    }

    const data = await response.json();

    if (!data || !data.tag_name) {
        throw new Error("GitHub did not return a latest release.");
    }

    const tag = String(data.tag_name);

    return {
        tag: tag,
        version: normalizeVersion(tag),
        htmlUrl: data.html_url || null,
        publishedAt: data.published_at || null,
        prerelease: data.prerelease === true
    };
}

function downloadFile(url, destination, redirects) {
    redirects = redirects || 0;

    return new Promise(function (resolve, reject) {
        if (redirects > 5) {
            reject(new Error("Too many redirects while downloading the update."));
            return;
        }

        if (!isAllowedUpdateUrl(url)) {
            reject(new Error("Update URL is not an allowed GitHub URL."));
            return;
        }

        const request = https.get(url, {
            headers: {
                "User-Agent": "LapsusClient-Updater",
                "Accept": "application/octet-stream"
            }
        }, function (response) {
            const status = response.statusCode;

            if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
                response.resume();
                const location = response.headers.location;
                if (!location) {
                    reject(new Error("The download redirect did not include a location."));
                    return;
                }
                let nextUrl;
                try {
                    nextUrl = new URL(location, url).toString();
                } catch (error) {
                    reject(new Error("The download redirect was invalid."));
                    return;
                }
                downloadFile(nextUrl, destination, redirects + 1).then(resolve).catch(reject);
                return;
            }

            if (status !== 200) {
                response.resume();
                reject(new Error(`Failed to download the update (HTTP ${status}).`));
                return;
            }

            const file = createWriteStream(destination);
            response.pipe(file);

            file.on("finish", function () {
                file.close(function () {
                    resolve();
                });
            });

            file.on("error", function (error) {
                try {
                    file.destroy();
                } catch (destroyError) { }
                reject(error);
            });

            response.on("error", function (error) {
                try {
                    file.destroy();
                } catch (destroyError) { }
                reject(error);
            });
        });

        request.on("error", reject);
    });
}

function findExtractedRoot(tempDir) {
    if (fse.existsSync(path.join(tempDir, "index.js")) && fse.existsSync(path.join(tempDir, "package.json"))) {
        return tempDir;
    }

    const entries = readdirSync(tempDir).map(function (name) {
        return path.join(tempDir, name);
    });

    const directories = entries.filter(function (entry) {
        return statSync(entry).isDirectory();
    });

    if (directories.length === 1) {
        return directories[0];
    }

    const candidate = directories.find(function (directory) {
        return fse.existsSync(path.join(directory, "index.js"));
    });

    if (candidate) return candidate;

    throw new Error("Unexpected update folder structure.");
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mergePreservingValues(existing, incoming, pathParts, added) {
    pathParts = pathParts || [];
    added = added || [];

    if (!isPlainObject(existing) || !isPlainObject(incoming)) {
        return existing;
    }

    const result = {};

    for (const key of Object.keys(existing)) {
        if (!Object.prototype.hasOwnProperty.call(incoming, key)) {
            result[key] = existing[key];
        } else if (isPlainObject(existing[key]) && isPlainObject(incoming[key])) {
            result[key] = mergePreservingValues(existing[key], incoming[key], pathParts.concat(key), added);
        } else {
            result[key] = existing[key];
        }
    }

    for (const key of Object.keys(incoming)) {
        if (!Object.prototype.hasOwnProperty.call(existing, key)) {
            result[key] = incoming[key];
            added.push(pathParts.concat(key).join("."));
        }
    }

    return result;
}

async function writeSettings(settings) {
    const temporaryPath = SETTINGS_FILE + ".tmp";
    await fse.writeFile(temporaryPath, JSON.stringify(settings, null, 4) + "\n", "utf8");
    await fse.rename(temporaryPath, SETTINGS_FILE);
}

async function createBackup(targetVersion) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupDir = path.join(BACKUP_ROOT, `update-${stamp}`);
    await fse.ensureDir(backupDir);

    if (fse.existsSync(DATABASE_FILE)) {
        await fse.copy(DATABASE_FILE, path.join(backupDir, "database.sqlite"));
    }

    if (fse.existsSync(SETTINGS_FILE)) {
        await fse.copy(SETTINGS_FILE, path.join(backupDir, "settings.json"));
    }

    const packageFile = path.join(APP_DIR, "package.json");
    if (fse.existsSync(packageFile)) {
        await fse.copy(packageFile, path.join(backupDir, "package.json"));
    }

    await fse.writeFile(path.join(backupDir, "update-info.json"), JSON.stringify({
        createdAt: new Date().toISOString(),
        currentVersion: getCurrentVersion(),
        targetVersion: targetVersion
    }, null, 4) + "\n", "utf8");

    return backupDir;
}

async function restoreBackup(backupDir, logger) {
    if (!backupDir) return;

    try {
        if (fse.existsSync(path.join(backupDir, "settings.json"))) {
            await fse.copy(path.join(backupDir, "settings.json"), SETTINGS_FILE, { overwrite: true });
        }
        if (fse.existsSync(path.join(backupDir, "database.sqlite"))) {
            await fse.copy(path.join(backupDir, "database.sqlite"), DATABASE_FILE, { overwrite: true });
        }
        logger("Settings.json and database.sqlite restored from backup.");
    } catch (error) {
        logger("Could not restore from backup: " + (error && error.message ? error.message : String(error)));
    }
}

async function applyUpdate(extractedPath, newVersion, logger) {
    const entries = await fse.readdir(extractedPath);

    for (const entry of entries) {
        if (PRESERVED_ENTRIES.has(entry)) {
            logger(`Preserving ${entry}.`);
            continue;
        }

        const source = path.join(extractedPath, entry);
        const target = path.join(APP_DIR, entry);
        await fse.copy(source, target, { overwrite: true });
        logger(`Updated ${entry}.`);
    }

    const incomingSettingsPath = path.join(extractedPath, "settings.json");
    const currentSettings = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));

    if (fse.existsSync(incomingSettingsPath)) {
        const incomingSettings = JSON.parse(readFileSync(incomingSettingsPath, "utf8"));
        const added = [];
        const mergedSettings = mergePreservingValues(currentSettings, incomingSettings, [], added);
        mergedSettings.version = newVersion;
        await writeSettings(mergedSettings);

        if (added.length) {
            logger(`settings.json: added ${added.length} new variable(s): ${added.join(", ")}.`);
        } else {
            logger("settings.json: no new variables found; all existing values preserved.");
        }
    } else {
        currentSettings.version = newVersion;
        await writeSettings(currentSettings);
        logger("settings.json: version updated; all existing values preserved.");
    }
}

async function performInstall(zipPath, newVersion, options) {
    options = options || {};

    const logger = typeof options.log === "function" ? options.log : function (message) {
        console.log("[UPDATE] " + message);
    };
    const tempDir = path.join(os.tmpdir(), `lapsus-client-update-${Date.now()}`);
    let backupDir = null;

    try {
        logger("Extracting update...");
        await fse.ensureDir(tempDir);
        await createReadStream(zipPath).pipe(unzipper.Extract({ path: tempDir })).promise();

        const extractedPath = findExtractedRoot(tempDir);

        logger("Backing up settings.json and database.sqlite...");
        backupDir = await createBackup(newVersion);
        logger(`Backup created at ${path.relative(APP_DIR, backupDir)}.`);

        logger("Replacing application files...");
        await applyUpdate(extractedPath, newVersion, logger);
        logger("Update installed successfully.");

        if (options.restart === true) {
            restartApplication();
        }

        return { success: true, backupDir: backupDir };
    } catch (error) {
        logger("Update failed: " + (error && error.message ? error.message : String(error)));
        await restoreBackup(backupDir, logger);
        throw error;
    } finally {
        try {
            await fse.remove(tempDir);
        } catch (error) { }
    }
}

function pushLog(message) {
    const line = `[${new Date().toISOString()}] ${message}`;
    manualUpdate.log.push(line);
    if (manualUpdate.log.length > 200) manualUpdate.log.shift();
    console.log("[UPDATE] " + message);
}

function getUpdateStatus() {
    return {
        running: manualUpdate.running,
        state: manualUpdate.state,
        message: manualUpdate.message,
        currentVersion: manualUpdate.currentVersion,
        targetVersion: manualUpdate.targetVersion,
        startedAt: manualUpdate.startedAt,
        finishedAt: manualUpdate.finishedAt,
        log: manualUpdate.log.slice(-50)
    };
}

async function runManualUpdate() {
    let zipPath = null;

    try {
        const currentVersion = getCurrentVersion();
        manualUpdate.currentVersion = currentVersion;

        pushLog("Checking the latest Lapsus Client release on GitHub...");
        const release = await fetchLatestRelease();
        manualUpdate.targetVersion = release.version;

        const comparison = compareVersions(currentVersion, release.version);
        if (comparison === 0) {
            throw new Error(`You are already running the latest version (${currentVersion}).`);
        }
        if (comparison > 0) {
            throw new Error(`Your version (${currentVersion}) is newer than the latest release (${release.version}).`);
        }

        const archiveUrl = buildArchiveUrl(release.tag);
        pushLog(`New version available: ${release.version}. Downloading source archive...`);

        zipPath = path.join(os.tmpdir(), `lapsus-client-update-${Date.now()}.zip`);
        await downloadFile(archiveUrl, zipPath);

        const downloadSize = statSync(zipPath).size;
        if (downloadSize < 1000) {
            throw new Error("Downloaded update archive looks invalid or incomplete.");
        }
        pushLog(`Download complete (${Math.round(downloadSize / 1024)} KB).`);

        await performInstall(zipPath, release.version, { restart: false, log: pushLog });

        manualUpdate.state = "success";
        manualUpdate.message = "Update installed successfully. Restart Lapsus Client to apply the changes.";
        pushLog(manualUpdate.message);
    } catch (error) {
        manualUpdate.state = "error";
        manualUpdate.message = error && error.message ? error.message : String(error);
        pushLog("Update failed: " + manualUpdate.message);
    } finally {
        manualUpdate.finishedAt = Date.now();
        manualUpdate.running = false;

        if (zipPath) {
            try {
                await fse.remove(zipPath);
            } catch (error) { }
        }
    }
}

function startUpdate() {
    if (manualUpdate.running) {
        const error = new Error("An update is already in progress.");
        error.code = "UPDATE_RUNNING";
        throw error;
    }

    manualUpdate.running = true;
    manualUpdate.state = "running";
    manualUpdate.message = "Update started.";
    manualUpdate.currentVersion = getCurrentVersion();
    manualUpdate.targetVersion = null;
    manualUpdate.startedAt = Date.now();
    manualUpdate.finishedAt = null;
    manualUpdate.log = [];

    pushLog("Update started.");
    runManualUpdate().catch(function (error) {
        manualUpdate.running = false;
        manualUpdate.state = "error";
        manualUpdate.message = error && error.message ? error.message : String(error);
        manualUpdate.finishedAt = Date.now();
        pushLog("Unexpected update error: " + manualUpdate.message);
    });

    return getUpdateStatus();
}

async function checkForUpdates() {
    try {
        const settings = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
        if (!settings.auto_update) {
            console.log("Auto update is disabled in settings.json.");
            return;
        }

        const release = await fetchLatestRelease();
        const currentVersion = getCurrentVersion();

        if (compareVersions(currentVersion, release.version) < 0) {
            console.log(`New version available: ${release.version}. Downloading update...`);
            const archiveUrl = buildArchiveUrl(release.tag);
            await downloadFile(archiveUrl, UPDATE_DIR);

            const downloadSize = statSync(UPDATE_DIR).size;
            if (downloadSize < 1000) {
                throw new Error("Downloaded update archive looks invalid or incomplete.");
            }

            await performInstall(UPDATE_DIR, release.version, { restart: true });

            try {
                await fse.remove(UPDATE_DIR);
            } catch (error) { }
        } else {
            console.log("You are already running the latest version.");
        }
    } catch (error) {
        console.error("Error checking for updates:", error);
    }
}

function restartApplication() {
    console.log("Restarting the application...");

    exec("pm2 restart LapsusClient", (error, stdout, stderr) => {
        if (error) {
            console.error("Failed to restart using PM2, trying direct method...");
            console.error(stderr);

            const pid = process.pid;

            console.log(`Stopping current process (PID: ${pid})...`);
            exec(`taskkill /PID ${pid} /F`, (err, out, errOut) => {
                if (err) {
                    console.error("Manual stop failed:", errOut);
                } else {
                    console.log("Process stopped. Starting a new instance...");
                    setTimeout(() => {
                        exec("node index.js", (restartErr, restartOut, restartErrOut) => {
                            if (restartErr) {
                                console.error("Failed to start new instance:", restartErrOut);
                            } else {
                                console.log("Application restarted successfully.");
                            }
                        });
                    }, 2000);
                }
            });
        } else {
            console.log("Application restarted successfully using PM2.");
        }
    });
}

module.exports = checkForUpdates;
module.exports.checkForUpdates = checkForUpdates;
module.exports.getCurrentVersion = getCurrentVersion;
module.exports.normalizeVersion = normalizeVersion;
module.exports.compareVersions = compareVersions;
module.exports.fetchLatestRelease = fetchLatestRelease;
module.exports.buildArchiveUrl = buildArchiveUrl;
module.exports.startUpdate = startUpdate;
module.exports.getUpdateStatus = getUpdateStatus;
module.exports.mergePreservingValues = mergePreservingValues;
module.exports.downloadFile = downloadFile;
