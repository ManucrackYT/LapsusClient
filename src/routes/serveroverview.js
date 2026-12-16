const settings = require("../../settings.json");
const fetch = require("../lib/fetch");
const WebSocket = require("ws");

const PANEL = String(settings.pterodactyl.domain || "").replace(/\/+$/, "");
const ACCOUNT_KEY = settings.pterodactyl.account_key;
const APP_KEY = settings.pterodactyl.key;

function panelUnavailable(res) {
  return res.status(502).json({ success: false, message: "The panel is unavailable." });
}

function getServers(req) {
  if (!req.session || !req.session.pterodactyl) return null;
  const relationships = req.session.pterodactyl.relationships;
  if (!relationships || !relationships.servers || !Array.isArray(relationships.servers.data)) return null;
  return relationships.servers.data;
}

function findServer(req, id) {
  if (typeof id !== "string" || !id) return null;
  const servers = getServers(req);
  if (!servers) return null;
  return servers.find(server =>
    server && server.attributes && (
      server.attributes.identifier === id ||
      String(server.attributes.id) === id ||
      server.attributes.uuid === id
    )
  ) || null;
}

function requireAuth(req, res) {
  if (!req.session || !req.session.userinfo || !req.session.pterodactyl) {
    res.status(401).json({ success: false, message: "You must be logged in." });
    return false;
  }
  return true;
}

function requireServer(req, res) {
  const server = findServer(req, req.params.id);
  if (!server) {
    res.status(404).json({ success: false, message: "Server not found." });
    return null;
  }
  return server;
}

function clientHeaders(extra) {
  return Object.assign({
    "Accept": "application/json",
    "Authorization": `Bearer ${ACCOUNT_KEY}`
  }, extra || {});
}

function appHeaders(extra) {
  return Object.assign({
    "Accept": "application/json",
    "Authorization": `Bearer ${APP_KEY}`
  }, extra || {});
}

async function clientFetch(identifier, endpoint, options) {
  options = options || {};
  const response = await fetch(`${PANEL}/api/client/servers/${encodeURIComponent(identifier)}${endpoint}`, {
    method: options.method || "GET",
    headers: clientHeaders(options.headers),
    body: options.body
  });
  return response;
}

async function appFetch(endpoint, options) {
  options = options || {};
  const response = await fetch(`${PANEL}/api/application${endpoint}`, {
    method: options.method || "GET",
    headers: appHeaders(options.headers),
    body: options.body
  });
  return response;
}

function normalizeDockerImages(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map(function (value, index) {
      const str = value === undefined || value === null ? "" : String(value).trim();
      return str ? { name: str, value: str } : null;
    }).filter(Boolean);
  }
  if (typeof raw === "object") {
    return Object.keys(raw).map(function (name) {
      const value = raw[name] === undefined || raw[name] === null ? "" : String(raw[name]).trim();
      if (!value) return null;
      const label = name === undefined || name === null ? "" : String(name).trim();
      return { name: label || value, value };
    }).filter(Boolean);
  }
  return [];
}

async function readBody(response) {
  try {
    return await response.text();
  } catch (error) {
    return "";
  }
}

async function proxyJson(res, response, fallback) {
  const text = await readBody(response);
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = null;
    }
  }
  if (!response.ok) {
    const message = data && data.errors && data.errors[0] && data.errors[0].detail
      ? data.errors[0].detail
      : (fallback || "The panel rejected the request.");
    return res.status(response.status).json({ success: false, message });
  }
  return res.json({ success: true, data: data });
}

module.exports.load = async function (app, db) {
  app.get("/api/server/:id/details", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    try {
      const response = await clientFetch(server.attributes.identifier, "?include=variables,allocations,egg,nest");
      const text = await readBody(response);
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (e) { data = null; }
      }
      if (!response.ok) {
        const message = data && data.errors && data.errors[0] && data.errors[0].detail
          ? data.errors[0].detail
          : "Unable to load server details.";
        return res.status(response.status).json({ success: false, message });
      }

      // Enrich with full egg docker_images from the application API (client API omits them).
      try {
        const attributes = data && data.attributes ? data.attributes : null;
        const rel = attributes && attributes.relationships ? attributes.relationships : {};
        const eggRel = rel.egg && rel.egg.attributes ? rel.egg.attributes : null;
        const nestRel = rel.nest && rel.nest.attributes ? rel.nest.attributes : null;
        let eggId = (eggRel && (eggRel.id || eggRel.uuid)) || (attributes && attributes.egg) || null;
        let nestId = (nestRel && (nestRel.id || nestRel.uuid)) || (attributes && attributes.nest) || null;

        if (attributes && APP_KEY && (!eggId || !nestId)) {
          const internalId = server.attributes && (server.attributes.internal_id || server.attributes.id);
          if (internalId) {
            try {
              const srvResp = await appFetch(`/servers/${encodeURIComponent(String(internalId))}?include=egg,nest`);
              if (srvResp.ok) {
                const srvText = await readBody(srvResp);
                let srvPayload = null;
                try { srvPayload = JSON.parse(srvText); } catch (e) { srvPayload = null; }
                const srvAttr = srvPayload && srvPayload.attributes ? srvPayload.attributes : null;
                const srvEgg = srvAttr && srvAttr.relationships && srvAttr.relationships.egg && srvAttr.relationships.egg.attributes;
                const srvNest = srvAttr && srvAttr.relationships && srvAttr.relationships.nest && srvAttr.relationships.nest.attributes;
                if (!eggId) eggId = (srvEgg && (srvEgg.id || srvEgg.uuid)) || (srvAttr && srvAttr.egg) || eggId;
                if (!nestId) nestId = (srvNest && (srvNest.id || srvNest.uuid)) || (srvAttr && srvAttr.nest) || (srvEgg && srvEgg.nest) || nestId;
                // if app server lookup already returned docker_images, use them
                if (srvEgg && !attributes.__eggImagesApplied) {
                  const preImages = normalizeDockerImages(srvEgg.docker_images);
                  if (preImages.length) {
                    attributes.relationships = attributes.relationships || {};
                    const existing = attributes.relationships.egg && attributes.relationships.egg.attributes ? attributes.relationships.egg.attributes : {};
                    attributes.relationships.egg = { attributes: Object.assign({}, existing, { id: srvEgg.id, name: srvEgg.name, docker_image: srvEgg.docker_image, docker_images: preImages }) };
                    attributes.__eggImagesApplied = true;
                  }
                }
              }
            } catch (e) {}
          }
        }

        if (attributes && eggId && APP_KEY && !(attributes.__eggImagesApplied)) {
          let eggAttr = null;
          const endpoints = [];
          if (nestId) endpoints.push(`/nests/${encodeURIComponent(String(nestId))}/eggs/${encodeURIComponent(String(eggId))}?include=nest`);
          endpoints.push(`/eggs/${encodeURIComponent(String(eggId))}?include=nest`);
          // some panels expose eggs under /nests/{nest}/eggs/{egg} with different include
          if (nestId) endpoints.push(`/nests/${encodeURIComponent(String(nestId))}/eggs/${encodeURIComponent(String(eggId))}`);
          for (const ep of endpoints) {
            try {
              const eggResp = await appFetch(ep);
              if (!eggResp.ok) continue;
              const eggText = await readBody(eggResp);
              let eggPayload = null;
              try { eggPayload = JSON.parse(eggText); } catch (e) { eggPayload = null; }
              eggAttr = eggPayload && eggPayload.attributes ? eggPayload.attributes : null;
              if (eggAttr && normalizeDockerImages(eggAttr.docker_images).length) break;
              // keep first valid eggAttr as fallback
            } catch (e) {}
          }
          const images = normalizeDockerImages(eggAttr ? eggAttr.docker_images : null);
          if (eggAttr && images.length) {
            attributes.relationships = attributes.relationships || {};
            const existing = attributes.relationships.egg && attributes.relationships.egg.attributes
              ? attributes.relationships.egg.attributes
              : {};
            attributes.relationships.egg = { attributes: Object.assign({}, existing, {
              id: eggAttr.id,
              uuid: eggAttr.uuid,
              name: eggAttr.name,
              docker_image: eggAttr.docker_image,
              docker_images: images
            }) };
          }
        }
        if (attributes) delete attributes.__eggImagesApplied;
      } catch (e) {
        // best-effort: keep client details response even if app lookup fails
      }

      return res.json({ success: true, data: data });
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.get("/api/server/:id/resources", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    try {
      const response = await clientFetch(server.attributes.identifier, "/resources");
      return proxyJson(res, response, "Unable to load server resources.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/power", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const signal = req.body && typeof req.body.signal === "string" ? req.body.signal : "";
    if (!["start", "stop", "restart", "kill"].includes(signal)) {
      return res.status(400).json({ success: false, message: "Invalid power signal." });
    }

    try {
      const response = await clientFetch(server.attributes.identifier, "/power", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signal })
      });
      return proxyJson(res, response, "Unable to send the power signal.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.get("/api/server/:id/files", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const directory = typeof req.query.directory === "string" && req.query.directory ? req.query.directory : "/";

    try {
      const response = await clientFetch(server.attributes.identifier, `/files/list?directory=${encodeURIComponent(directory)}`);
      return proxyJson(res, response, "Unable to list files.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.get("/api/server/:id/files/contents", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const file = typeof req.query.file === "string" ? req.query.file : "";
    if (!file) return res.status(400).json({ success: false, message: "Missing file path." });

    try {
      const response = await clientFetch(server.attributes.identifier, `/files/contents?file=${encodeURIComponent(file)}`);
      if (!response.ok) {
        const text = await readBody(response);
        let message = "Unable to read the file.";
        try {
          const data = JSON.parse(text);
          if (data && data.errors && data.errors[0] && data.errors[0].detail) message = data.errors[0].detail;
        } catch (error) {}
        return res.status(response.status).json({ success: false, message });
      }
      const contentType = response.headers.get("content-type") || "";
      const text = await response.text();
      if (contentType.includes("application/json")) {
        try {
          const data = JSON.parse(text);
          if (data && data.attributes && typeof data.attributes.content === "string") {
            return res.json({ success: true, content: data.attributes.content });
          }
        } catch (error) {}
      }
      return res.json({ success: true, content: text });
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/files/write", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const queryFile = typeof req.query.file === "string" ? req.query.file : "";
    const bodyFile = req.body && typeof req.body.file === "string" ? req.body.file : "";
    const file = queryFile || bodyFile;
    if (!file) return res.status(400).json({ success: false, message: "Missing file path." });

    async function sendWrite(content) {
      try {
        const response = await fetch(
          `${PANEL}/api/client/servers/${encodeURIComponent(server.attributes.identifier)}/files/write?file=${encodeURIComponent(file)}`,
          {
            method: "POST",
            headers: clientHeaders({ "Content-Type": "text/plain" }),
            body: content
          }
        );
        if (!response.ok) {
          return res.status(response.status).json({ success: false, message: await readBody(response) || "Unable to save the file." });
        }
        return res.json({ success: true });
      } catch (error) {
        return panelUnavailable(res);
      }
    }

    if (req.body && typeof req.body.content === "string") {
      return sendWrite(req.body.content);
    }

    const maxBytes = 64 * 1024 * 1024;
    const chunks = [];
    let size = 0;
    let tooBig = false;

    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        tooBig = true;
        return;
      }
      chunks.push(chunk);
    });

    req.on("error", () => {
      if (!res.headersSent) res.status(400).json({ success: false, message: "Unable to save the file." });
    });

    req.on("end", () => {
      if (tooBig) return res.status(413).json({ success: false, message: "File is too large. The limit is 64 MB." });
      return sendWrite(Buffer.concat(chunks));
    });
  });

  app.post("/api/server/:id/files/create-folder", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const root = req.body && typeof req.body.root === "string" ? req.body.root : "/";
    const name = req.body && typeof req.body.name === "string" ? req.body.name : "";
    if (!name) return res.status(400).json({ success: false, message: "Missing folder name." });

    try {
      const response = await clientFetch(server.attributes.identifier, "/files/create-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root, name })
      });
      return proxyJson(res, response, "Unable to create the folder.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/files/rename", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const root = req.body && typeof req.body.root === "string" ? req.body.root : "/";
    const files = req.body && Array.isArray(req.body.files) ? req.body.files : null;
    if (!files || !files.length) return res.status(400).json({ success: false, message: "Missing files to rename." });

    try {
      const response = await clientFetch(server.attributes.identifier, "/files/rename", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root, files })
      });
      return proxyJson(res, response, "Unable to rename the file.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/files/delete", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const root = req.body && typeof req.body.root === "string" ? req.body.root : "/";
    const files = req.body && Array.isArray(req.body.files) ? req.body.files : null;
    if (!files || !files.length) return res.status(400).json({ success: false, message: "Missing files to delete." });

    try {
      const response = await clientFetch(server.attributes.identifier, "/files/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root, files })
      });
      return proxyJson(res, response, "Unable to delete the file.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.get("/api/server/:id/files/download", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const file = typeof req.query.file === "string" ? req.query.file : "";
    if (!file) return res.status(400).json({ success: false, message: "Missing file path." });

    try {
      const response = await clientFetch(server.attributes.identifier, `/files/download?file=${encodeURIComponent(file)}`);
      const text = await readBody(response);
      if (!response.ok) {
        return res.status(response.status).json({ success: false, message: text || "Unable to download the file." });
      }
      const data = JSON.parse(text);
      const url = data && data.attributes && data.attributes.url ? data.attributes.url : null;
      if (!url) return res.status(502).json({ success: false, message: "The panel did not return a download URL." });
      return res.json({ success: true, url });
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/files/upload", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const directory = typeof req.query.directory === "string" && req.query.directory ? req.query.directory : "/";
    const maxBytes = 256 * 1024 * 1024;
    const chunks = [];
    let size = 0;
    let tooBig = false;

    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        tooBig = true;
        return;
      }
      chunks.push(chunk);
    });

    req.on("error", () => {
      if (!res.headersSent) res.status(400).json({ success: false, message: "Upload failed." });
    });

    req.on("end", async () => {
      if (tooBig) return res.status(413).json({ success: false, message: "File is too large. The limit is 256 MB." });

      try {
        const buffer = Buffer.concat(chunks);
        const contentType = req.headers["content-type"] || "application/octet-stream";

        // Newer panels return a signed URL that the file must be POSTed to directly.
        const signedResponse = await clientFetch(
          server.attributes.identifier,
          `/files/upload?directory=${encodeURIComponent(directory)}`
        );
        if (signedResponse.ok) {
          const signedText = await readBody(signedResponse);
          let signedUrl = null;
          try {
            const signedData = JSON.parse(signedText);
            signedUrl = signedData && signedData.attributes && signedData.attributes.url ? signedData.attributes.url : null;
          } catch (error) {}
          if (signedUrl) {
            const response = await fetch(signedUrl, {
              method: "POST",
              headers: { "Content-Type": contentType },
              body: buffer
            });
            if (!response.ok) {
              return res.status(response.status).json({ success: false, message: await readBody(response) || "Unable to upload the file." });
            }
            return res.json({ success: true });
          }
        }

        // Older panels accept the upload directly on the panel route.
        const response = await fetch(
          `${PANEL}/api/client/servers/${encodeURIComponent(server.attributes.identifier)}/files/upload?directory=${encodeURIComponent(directory)}`,
          {
            method: "POST",
            headers: clientHeaders({ "Content-Type": contentType }),
            body: buffer
          }
        );
        if (!response.ok) {
          return res.status(response.status).json({ success: false, message: await readBody(response) || "Unable to upload the file." });
        }
        return res.json({ success: true });
      } catch (error) {
        return panelUnavailable(res);
      }
    });
  });

  app.post("/api/server/:id/settings/rename", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const name = req.body && typeof req.body.name === "string" ? req.body.name.trim() : "";
    const description = req.body && typeof req.body.description === "string" ? req.body.description : undefined;
    if (!name) return res.status(400).json({ success: false, message: "Missing server name." });
    if (name.length > 255) return res.status(400).json({ success: false, message: "Server name must be 255 characters or fewer." });

    try {
      const response = await clientFetch(server.attributes.identifier, "/settings/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(description === undefined ? { name } : { name, description })
      });
      if (response.ok) {
        server.attributes.name = name;
        if (description !== undefined) server.attributes.description = description;
      }
      return proxyJson(res, response, "Unable to update the server.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.post("/api/server/:id/settings/reinstall", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    try {
      const response = await clientFetch(server.attributes.identifier, "/settings/reinstall", {
        method: "POST"
      });
      return proxyJson(res, response, "Unable to reinstall the server.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.put("/api/server/:id/startup/variable", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const key = req.body && typeof req.body.key === "string" ? req.body.key : "";
    const value = req.body && typeof req.body.value === "string" ? req.body.value : "";
    if (!key) return res.status(400).json({ success: false, message: "Missing variable key." });

    try {
      const response = await clientFetch(server.attributes.identifier, "/startup/variable", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value })
      });
      return proxyJson(res, response, "Unable to update the variable.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.put("/api/server/:id/startup/docker-image", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;

    const dockerImage = req.body && typeof req.body.docker_image === "string" ? req.body.docker_image.trim() : "";
    if (!dockerImage) return res.status(400).json({ success: false, message: "Missing Docker image." });
    if (dockerImage.length > 200) return res.status(400).json({ success: false, message: "Docker image is too long." });

    try {
      // Pterodactyl client API path differs by version; try known paths.
      const clientPaths = ["/settings/docker-image", "/startup/docker-image"];
      let response = null;
      for (const p of clientPaths) {
        response = await clientFetch(server.attributes.identifier, p, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docker_image: dockerImage })
        });
        if (response.status !== 404) break;
      }

      // Fallback: application API (works when client endpoint is unavailable).
      if (response && response.status === 404 && APP_KEY) {
        const internalId = server.attributes && (server.attributes.internal_id || server.attributes.id);
        if (internalId) {
          const srvResp = await appFetch(`/servers/${encodeURIComponent(String(internalId))}?include=variables,egg`);
          if (srvResp.ok) {
            const srvPayload = await srvResp.json().catch(() => null);
            const sa = srvPayload && srvPayload.attributes ? srvPayload.attributes : null;
            const se = sa && sa.relationships && sa.relationships.egg && sa.relationships.egg.attributes;
            const vars = sa && sa.relationships && sa.relationships.variables && Array.isArray(sa.relationships.variables.data)
              ? sa.relationships.variables.data : [];
            const environment = {};
            vars.forEach(function (v) {
              const a = v && v.attributes ? v.attributes : null;
              if (!a || !a.env_variable) return;
              environment[a.env_variable] = a.server_value !== undefined && a.server_value !== null ? a.server_value : (a.default_value || "");
            });
            const eggId = (se && se.id) || (sa && sa.egg);
            const startup = sa && sa.container && sa.container.startup_command ? sa.container.startup_command : (se && se.startup);
            if (eggId && startup !== undefined && startup !== null) {
              response = await appFetch(`/servers/${encodeURIComponent(String(internalId))}/startup`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  startup: String(startup),
                  environment: environment,
                  egg: eggId,
                  image: dockerImage,
                  skip_scripts: true
                })
              });
            }
          }
        }
      }

      if (!response) return panelUnavailable(res);
      return proxyJson(res, response, "Unable to update the Docker image.");
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.get("/api/server/:id/startup/docker-images", async (req, res) => {
    if (!requireAuth(req, res)) return;
    const server = requireServer(req, res);
    if (!server) return;
    if (!APP_KEY) return res.status(400).json({ success: false, message: "Panel application key is not configured." });

    try {
      // resolve egg/nest via client details first (has egg id), then application server
      let eggId = null;
      let nestId = null;
      let currentImage = null;
      try {
        const details = await clientFetch(server.attributes.identifier, "?include=egg");
        if (details.ok) {
          const d = await details.json();
          const a = d && d.attributes ? d.attributes : null;
          if (a) {
            currentImage = a.docker_image || (a.container && a.container.image) || null;
            const rel = a.relationships || {};
            const e = rel.egg && rel.egg.attributes ? rel.egg.attributes : null;
            if (e && e.id) eggId = e.id;
            if (a.egg && !eggId) eggId = a.egg;
          }
        }
      } catch (e) {}

      const internalId = server.attributes && (server.attributes.internal_id || server.attributes.id);
      if ((!eggId || !nestId) && internalId) {
        try {
          const srvResp = await appFetch(`/servers/${encodeURIComponent(String(internalId))}?include=egg,nest`);
          if (srvResp.ok) {
            const s = await srvResp.json();
            const sa = s && s.attributes ? s.attributes : null;
            const se = sa && sa.relationships && sa.relationships.egg && sa.relationships.egg.attributes;
            const sn = sa && sa.relationships && sa.relationships.nest && sa.relationships.nest.attributes;
            if (!eggId) eggId = (se && (se.id || se.uuid)) || (sa && sa.egg) || eggId;
            if (!nestId) nestId = (sn && (sn.id || sn.uuid)) || (sa && sa.nest) || (se && se.nest) || nestId;
            if (!currentImage) currentImage = (sa && sa.container && sa.container.image) || currentImage;
          }
        } catch (e) {}
      }

      if (!eggId) return res.status(404).json({ success: false, message: "Could not determine the server egg." });

      let eggAttr = null;
      const endpoints = [];
      if (nestId) endpoints.push(`/nests/${encodeURIComponent(String(nestId))}/eggs/${encodeURIComponent(String(eggId))}?include=variables`);
      endpoints.push(`/eggs/${encodeURIComponent(String(eggId))}`);
      if (nestId) endpoints.push(`/nests/${encodeURIComponent(String(nestId))}/eggs/${encodeURIComponent(String(eggId))}`);
      for (const ep of endpoints) {
        try {
          const eggResp = await appFetch(ep);
          if (!eggResp.ok) continue;
          const epayload = await eggResp.json().catch(() => null);
          eggAttr = epayload && epayload.attributes ? epayload.attributes : null;
          if (eggAttr && normalizeDockerImages(eggAttr.docker_images).length) break;
        } catch (e) {}
      }

      const images = normalizeDockerImages(eggAttr ? eggAttr.docker_images : null);
      if (!images.length) return res.status(404).json({ success: false, message: "No Docker images were found for this egg on the panel." });
      return res.json({ success: true, data: { images, current: currentImage } });
    } catch (error) {
      return panelUnavailable(res);
    }
  });

  app.ws("/api/server/ws", async (ws, req) => {
    if (!req.session || !req.session.userinfo || !req.session.pterodactyl) {
      return ws.close(1008, "Unauthorized");
    }

    const server = findServer(req, req.query.id);
    if (!server) return ws.close(1008, "Unauthorized");

    let upstream = null;
    let opened = false;
    let closed = false;
    const pending = [];

    function cleanup() {
      if (closed) return;
      closed = true;
      try {
        if (upstream) upstream.close();
      } catch (error) {}
      try {
        ws.close();
      } catch (error) {}
    }

    try {
      const response = await clientFetch(server.attributes.identifier, "/websocket");
      if (!response.ok) return ws.close(1011, "Could not obtain a console token.");

      const payload = await response.json();
      const token = payload && payload.data ? payload.data.token : null;
      const socket = payload && payload.data ? payload.data.socket : null;
      if (!token || !socket) return ws.close(1011, "Could not obtain a console token.");

      const uuid = server.attributes.uuid || server.attributes.identifier;
      let upstreamUrl = String(socket);
      if (!/\/api\/servers\/[^/]+\/ws\/?$/.test(upstreamUrl)) {
        upstreamUrl = upstreamUrl.replace(/\/+$/, "") + `/api/servers/${encodeURIComponent(uuid)}/ws`;
      }

      let origin = PANEL;
      try {
        origin = new URL(PANEL).origin;
      } catch (error) {}

      upstream = new WebSocket(upstreamUrl, {
        headers: {
          "Origin": origin
        }
      });

      ws.on("message", message => {
        if (!opened) {
          pending.push(message);
          return;
        }
        try {
          upstream.send(message);
        } catch (error) {}
      });

      upstream.on("open", () => {
        opened = true;
        try {
          upstream.send(JSON.stringify({ event: "auth", args: [token] }));
        } catch (error) {}
        while (pending.length) {
          try {
            upstream.send(pending.shift());
          } catch (error) {}
        }
      });

      upstream.on("message", data => {
        if (ws.readyState === ws.OPEN) {
          try {
            ws.send(data);
          } catch (error) {}
        }
      });

      upstream.on("close", (code, reason) => {
        if (closed) return;
        closed = true;
        try {
          ws.close(code, reason ? String(reason) : undefined);
        } catch (error) {
          try { ws.close(); } catch (closeError) {}
        }
      });

      upstream.on("error", () => {
        cleanup();
      });

      ws.on("close", cleanup);
      ws.on("error", cleanup);
    } catch (error) {
      cleanup();
    }
  });
};
