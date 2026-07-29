/**
 * Explainer page behaviour: theme, language, and the three animated scenes.
 *
 * The scenes are orchestrated here rather than purely in CSS because each one
 * has to update numbers and verdicts partway through, which keyframes cannot
 * do. CSS still owns the movement; this file owns the sequence.
 */

import { STRINGS } from "./i18n.js";

const root = document.documentElement;
const prefersReduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ language

function applyLang(lang) {
  const dict = STRINGS[lang] ?? STRINGS.en;
  root.lang = lang;

  for (const el of document.querySelectorAll("[data-i18n]")) {
    const value = dict[el.dataset.i18n];
    if (value !== undefined) el.textContent = value;
  }
  // A separate attribute for the few strings that legitimately carry markup,
  // so the common path never assigns innerHTML.
  for (const el of document.querySelectorAll("[data-i18n-html]")) {
    const value = dict[el.dataset.i18nHtml];
    if (value !== undefined) el.innerHTML = value;
  }

  document.title = dict["meta.title"];
  themeBtn.setAttribute("aria-label", dict[root.dataset.theme === "dark" ? "theme.toLight" : "theme.toDark"]);
  try { localStorage.setItem("ip-lang", lang); } catch { /* private mode */ }
}

// ------------------------------------------------------------------ theme

const themeBtn = document.getElementById("theme-btn");
const langBtn = document.getElementById("lang-btn");

function applyTheme(theme) {
  root.dataset.theme = theme;
  const dict = STRINGS[root.lang] ?? STRINGS.en;
  themeBtn.setAttribute("aria-label", dict[theme === "dark" ? "theme.toLight" : "theme.toDark"]);
  try { localStorage.setItem("ip-theme", theme); } catch { /* private mode */ }
}

themeBtn.addEventListener("click", () => {
  applyTheme(root.dataset.theme === "dark" ? "light" : "dark");
});

langBtn.addEventListener("click", () => {
  applyLang(root.lang === "de" ? "en" : "de");
});

// ------------------------------------------------------------------ scenes

const sleep = (ms) => new Promise((r) => setTimeout(r, prefersReduced ? 0 : ms));

/** Guard so a second click cannot interleave two runs of the same scene. */
const running = new WeakSet();

function bumpCount(el, value) {
  el.textContent = String(value);
  el.classList.remove("bump");
  void el.offsetWidth; // restart the animation
  el.classList.add("bump");
}

async function runIdempotency(scene) {
  const steps = scene.querySelectorAll(".steps li");
  const counts = scene.querySelectorAll("[data-count]");
  const [badCount, goodCount] = counts;

  steps.forEach((s) => s.classList.remove("on"));
  counts.forEach((c) => (c.textContent = "0"));
  scene.classList.remove("playing");
  void scene.offsetWidth;
  scene.classList.add("playing");

  steps[0].classList.add("on");
  await sleep(1100);

  // First delivery lands in both lanes. Nothing is different yet.
  steps[1].classList.add("on");
  bumpCount(badCount, 1);
  bumpCount(goodCount, 1);
  await sleep(1000);

  steps[2].classList.add("on");
  await sleep(1200);

  // Second delivery: the protected lane absorbs it.
  steps[3].classList.add("on");
  bumpCount(badCount, 2);
  await sleep(600);
}

/**
 * Eight clients that all failed at the same instant.
 *
 * Fixed backoff puts every return at the same x, which is the whole point: the
 * spike is not a stylisation, it is what the graph actually looks like.
 */
async function runRetry(scene) {
  const lanes = scene.querySelectorAll(".herd");
  const COUNT = 8;

  for (const herd of lanes) {
    herd.replaceChildren();
    const jitter = herd.dataset.herd === "jitter";

    for (let i = 0; i < COUNT; i++) {
      const dot = document.createElement("span");
      dot.className = "client";
      dot.style.top = `${8 + i * 9}%`;
      dot.style.left = "0%";
      herd.appendChild(dot);
    }

    if (!jitter) {
      const spike = document.createElement("span");
      spike.className = "spike";
      spike.style.left = "68%";
      spike.style.height = "0";
      herd.appendChild(spike);
    }
  }

  scene.classList.remove("playing");
  void scene.offsetWidth;
  scene.classList.add("playing");
  await sleep(60);

  for (const herd of lanes) {
    const jitter = herd.dataset.herd === "jitter";
    herd.querySelectorAll(".client").forEach((dot) => {
      // Fixed: everyone waited exactly the same. Jitter: uniform across the
      // window, which is what actually decorrelates them.
      dot.style.left = jitter ? `${8 + Math.random() * 84}%` : "68%";
    });
  }

  await sleep(1500);
  const spike = scene.querySelector(".spike");
  if (spike) {
    spike.style.opacity = "1";
    spike.style.height = "100%";
  }
}

async function runAtomic(scene) {
  const lanes = scene.querySelectorAll(".lane");

  for (const lane of lanes) {
    lane.querySelectorAll(".verdict").forEach((v) => {
      v.className = "verdict";
      v.textContent = "";
    });
    lane.querySelectorAll(".worker").forEach((w) => w.classList.remove("flash"));
  }

  scene.classList.add("playing");
  await sleep(300);

  // Both workers read at the same moment in both lanes.
  for (const lane of lanes) {
    lane.querySelectorAll(".worker").forEach((w) => w.classList.add("flash"));
  }
  await sleep(900);

  for (const lane of lanes) {
    const broken = lane.classList.contains("lane-bad");
    const verdicts = lane.querySelectorAll(".verdict");
    lane.querySelectorAll(".worker").forEach((w) => w.classList.remove("flash"));

    verdicts[0].textContent = "claimed";
    verdicts[0].classList.add("show", "won");
    await sleep(400);

    // The broken lane hands the same key to both. That is the bug.
    verdicts[1].textContent = broken ? "claimed" : "already held";
    verdicts[1].classList.add("show", broken ? "won" : "lost");
  }
}

const RUNNERS = { idem: runIdempotency, retry: runRetry, atomic: runAtomic };

for (const scene of document.querySelectorAll("[data-scene]")) {
  const runner = RUNNERS[scene.dataset.scene];
  const button = scene.querySelector("[data-play]");
  let hasRun = false;

  const play = async () => {
    if (running.has(scene)) return;
    running.add(scene);
    const dict = STRINGS[root.lang] ?? STRINGS.en;
    try {
      await runner(scene);
      hasRun = true;
      const key = `${scene.dataset.scene === "idem" ? "idem" : scene.dataset.scene}.replay`;
      button.textContent = dict[key] ?? dict["idem.replay"];
      button.dataset.i18n = key;
    } finally {
      running.delete(scene);
    }
  };

  button.addEventListener("click", play);

  // Play once when the scene first comes into view, so a visitor who is
  // scrolling rather than clicking still sees what it demonstrates.
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && !hasRun) {
          play();
          observer.disconnect();
        }
      }
    },
    { threshold: 0.4 }
  );
  observer.observe(scene);
}

// ------------------------------------------------------------------ start

applyLang(root.lang === "de" ? "de" : "en");
applyTheme(root.dataset.theme === "light" ? "light" : "dark");
