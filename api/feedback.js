export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const name = String(request.body?.name || "").trim();
  const phone = String(request.body?.phone || "").trim();
  const format = String(request.body?.format || "").trim();
  const message = String(request.body?.message || "").trim();

  if (!name || !phone) {
    response.status(400).json({ ok: false, error: "Введите имя и телефон" });
    return;
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_MANAGER_CHAT_ID;

  if (!botToken || !chatId) {
    response.status(202).json({
      ok: true,
      configured: false,
      message: "Заявка принята. Telegram на Vercel ещё не настроен."
    });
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

  const telegramResponse = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: telegramText
    })
  });

  if (!telegramResponse.ok) {
    response.status(502).json({ ok: false, error: "Не удалось отправить заявку менеджеру" });
    return;
  }

  response.status(200).json({ ok: true, configured: true, message: "Заявка отправлена менеджеру." });
}
