import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const root = resolve(projectRoot, "public");
const dataRoot = resolve(projectRoot, "data");
const adminPath = resolve(dataRoot, "admin.json");
loadDotEnv();
const port = Number(process.env.PORT || 4173);
const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || "";
let telegramOffset = 0;
let telegramPolling = false;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon"
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host}`);

    if (request.method === "POST" && url.pathname === "/api/feedback") {
      await handleFeedback(request, response);
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    await serveStatic(url.pathname, request, response, request.method === "HEAD");
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { ok: false, error: "Server error" });
  }
});

server.listen(port, () => {
  console.log(`Landing is running at http://localhost:${port}`);
});

if (telegramBotToken) {
  startTelegramAdminBot();
} else {
  console.warn("TELEGRAM_BOT_TOKEN is not configured. Feedback will not be sent to Telegram.");
}

async function serveStatic(pathname, request, response, headOnly) {
  const cleanPath = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  const filePath = normalize(join(root, cleanPath));

  if (!filePath.startsWith(root)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  if (!existsSync(filePath)) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  if (extname(filePath) === ".mp4") {
    serveVideo(filePath, request, response, headOnly);
    return;
  }

  response.writeHead(200, {
    "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-store"
  });

  if (headOnly) {
    response.end();
    return;
  }

  createReadStream(filePath).pipe(response);
}

function serveVideo(filePath, request, response, headOnly) {
  const stat = statSync(filePath);
  const fileSize = stat.size;
  const range = request.headers.range;

  if (!range) {
    response.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Length": fileSize,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store"
    });

    if (headOnly) {
      response.end();
      return;
    }

    createReadStream(filePath).pipe(response);
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);

  if (!match) {
    response.writeHead(416, { "Content-Range": `bytes */${fileSize}` });
    response.end();
    return;
  }

  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : fileSize - 1;
  const safeEnd = Math.min(end, fileSize - 1);

  if (start >= fileSize || safeEnd < start) {
    response.writeHead(416, { "Content-Range": `bytes */${fileSize}` });
    response.end();
    return;
  }

  response.writeHead(206, {
    "Content-Type": "video/mp4",
    "Content-Length": safeEnd - start + 1,
    "Content-Range": `bytes ${start}-${safeEnd}/${fileSize}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store"
  });

  if (headOnly) {
    response.end();
    return;
  }

  createReadStream(filePath, { start, end: safeEnd }).pipe(response);
}

async function handleFeedback(request, response) {
  const payload = await readJsonBody(request);
  const name = String(payload.name || "").trim();
  const phone = String(payload.phone || "").trim();
  const format = String(payload.format || "").trim();
  const message = String(payload.message || "").trim();

  if (!name || !phone) {
    sendJson(response, 400, { ok: false, error: "Введите имя и телефон" });
    return;
  }

  const telegramText = [
    "Новая заявка с лендинга",
    "",
    `Имя: ${name}`,
    `Телефон: ${phone}`,
    format ? `Формат дома: ${format}` : null,
    message ? `Комментарий: ${message}` : null
  ].filter(Boolean).join("\n");

  const admin = getAdmin();
  const configured = Boolean(telegramBotToken && admin?.chatId);

  if (!configured) {
    console.log("Telegram is not configured. Feedback payload:");
    console.log(telegramText);
    sendJson(response, 202, {
      ok: true,
      configured: false,
      message: "Заявка принята. Чтобы получать её в Telegram, сначала запустите бота командой /start."
    });
    return;
  }

  const sent = await sendTelegramMessage(admin.chatId, telegramText);

  if (!sent.ok) {
    console.error("Telegram send failed:", sent.details);
    sendJson(response, 502, { ok: false, error: "Не удалось отправить заявку менеджеру" });
    return;
  }

  sendJson(response, 200, { ok: true, configured: true, message: "Заявка отправлена менеджеру." });
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > 1024 * 1024) {
      throw new Error("Request body is too large");
    }

    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  return body ? JSON.parse(body) : {};
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function startTelegramAdminBot() {
  console.log("Telegram admin bot is waiting for /start from the first admin.");
  pollTelegram();
  setInterval(pollTelegram, 3000);
}

async function pollTelegram() {
  if (telegramPolling) {
    return;
  }

  telegramPolling = true;

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${telegramBotToken}/getUpdates?timeout=0&offset=${telegramOffset}`
    );

    if (!response.ok) {
      console.error("Telegram getUpdates failed:", await response.text());
      return;
    }

    const payload = await response.json();

    if (!payload.ok || !Array.isArray(payload.result)) {
      console.error("Unexpected Telegram getUpdates response:", payload);
      return;
    }

    for (const update of payload.result) {
      telegramOffset = Math.max(telegramOffset, update.update_id + 1);
      await handleTelegramUpdate(update);
    }
  } catch (error) {
    console.error("Telegram polling error:", error.message);
  } finally {
    telegramPolling = false;
  }
}

async function handleTelegramUpdate(update) {
  const message = update.message;

  if (!message?.chat?.id) {
    return;
  }

  const text = String(message.text || "").trim();
  const chatId = String(message.chat.id);
  const admin = getAdmin();

  if (!text.startsWith("/start")) {
    if (admin?.chatId === chatId) {
      await sendTelegramMessage(chatId, "Админка активна. Все заявки с сайта будут приходить сюда.");
    }

    return;
  }

  if (!admin) {
    const newAdmin = {
      chatId,
      username: message.from?.username || "",
      firstName: message.from?.first_name || "",
      claimedAt: new Date().toISOString()
    };

    saveAdmin(newAdmin);
    await sendTelegramMessage(
      chatId,
      "Вы стали администратором сайта. Теперь все заявки будут приходить в этот чат."
    );
    return;
  }

  if (admin.chatId === chatId) {
    await sendTelegramMessage(chatId, "Админка уже закреплена за вами. Заявки будут приходить сюда.");
    return;
  }

  await sendTelegramMessage(chatId, "Доступ закрыт. У сайта уже есть администратор.");
}

async function sendTelegramMessage(chatId, text) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text })
    });

    if (!response.ok) {
      return { ok: false, details: await response.text() };
    }

    return { ok: true };
  } catch (error) {
    return { ok: false, details: error.message };
  }
}

function getAdmin() {
  const envChatId = process.env.TELEGRAM_MANAGER_CHAT_ID;

  if (envChatId) {
    return { chatId: envChatId };
  }

  if (!existsSync(adminPath)) {
    return null;
  }

  try {
    const admin = JSON.parse(readFileSync(adminPath, "utf8"));
    return admin?.chatId ? admin : null;
  } catch (error) {
    console.error("Could not read Telegram admin file:", error.message);
    return null;
  }
}

function saveAdmin(admin) {
  mkdirSync(dataRoot, { recursive: true });
  writeFileSync(adminPath, `${JSON.stringify(admin, null, 2)}\n`, "utf8");
}

function loadDotEnv() {
  const envPath = resolve(projectRoot, ".env");

  if (!existsSync(envPath)) {
    return;
  }

  const content = readFileSync(envPath, "utf8");

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }

    const [key, ...valueParts] = trimmed.split("=");
    const value = valueParts.join("=").replace(/^["']|["']$/g, "");

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}
