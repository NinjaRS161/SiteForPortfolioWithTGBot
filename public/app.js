const form = document.querySelector("#feedbackForm");
const statusNode = document.querySelector("#formStatus");
const heroVideo = document.querySelector(".hero-video");

if (heroVideo) {
  setupOneShotHeroVideo(heroVideo);
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const submitButton = form.querySelector("button[type='submit']");
  const data = Object.fromEntries(new FormData(form).entries());

  setStatus("Отправляем заявку...", false);
  submitButton.disabled = true;

  try {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(result.error || "Не удалось отправить заявку");
    }

    setStatus(result.message || "Заявка отправлена менеджеру.", false);
    form.reset();
  } catch (error) {
    setStatus(error.message || "Что-то пошло не так. Попробуйте ещё раз.", true);
  } finally {
    submitButton.disabled = false;
  }
});

function setStatus(message, isError) {
  if (!statusNode) {
    return;
  }

  statusNode.textContent = message;
  statusNode.classList.toggle("error", isError);
}

function setupOneShotHeroVideo(video) {
  let slowing = false;
  let rafId = 0;

  video.loop = false;
  video.playbackRate = 1;

  const slowToStop = () => {
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.paused) {
      rafId = requestAnimationFrame(slowToStop);
      return;
    }

    const remaining = video.duration - video.currentTime;

    if (remaining <= 0.16) {
      video.pause();
      video.playbackRate = 1;
      cancelAnimationFrame(rafId);
      return;
    }

    if (remaining <= 4.2) {
      slowing = true;
      video.playbackRate = Math.max(0.22, remaining / 4.2);
    }

    rafId = requestAnimationFrame(slowToStop);
  };

  video.addEventListener("play", () => {
    if (!slowing) {
      video.playbackRate = 1;
    }

    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(slowToStop);
  });

  video.addEventListener("ended", () => {
    video.pause();
    video.playbackRate = 1;
  });
}
