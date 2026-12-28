// The page already shows a finished exchange. With JavaScript, people can write their own comment.
const demo = document.querySelector(".demo"), t = JSON.parse(demo.dataset.texts);
const comments = demo.querySelector(".comments"), messages = demo.querySelector(".messages"), status = demo.querySelector(".status");
const form = demo.querySelector("form"), samples = demo.querySelector(".samples");
const first = [comments.innerHTML, messages.innerHTML];
let answered = false, untouched = true, timers = [];

// The same matching KeyReply uses: whole words, without minding capitals or accents.
const normalize = (text) => text.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
const matches = (text) => new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])${normalize(t.word)}(?![\\p{L}\\p{N}\\p{M}_])`, "u").test(normalize(text));
const make = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });

function comment(who, text, className) {
  const line = make("p", ` ${text}`, `new ${className ?? ""}`);
  line.prepend(make("b", who));
  comments.append(line);
  while (comments.children.length > 5) comments.firstChild.remove();
}
const reset = make("button", t.reset, "reset");
reset.type = "button";
reset.hidden = true;
samples.append(reset);

function write(text) {
  if (untouched) {
    comments.replaceChildren();
    messages.replaceChildren(make("p", t.empty, "none"));
    untouched = false;
  }
  reset.hidden = false;
  comment(t.you, text);
  if (!matches(text)) return void (status.textContent = t.quiet);
  if (answered) return void (status.textContent = t.again);
  answered = true;
  status.textContent = "";
  timers = [
    setTimeout(() => {
      const bubble = make("div", "", "bubble new");
      bubble.append(make("p", t.say), make("span", t.button));
      messages.replaceChildren(bubble);
    }, 600),
    setTimeout(() => {
      comment(t.brand, t.pub, "answer");
      status.textContent = t.hit;
    }, 1400),
  ];
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = form.comment.value.trim();
  if (text) write(text);
  form.reset();
});
samples.addEventListener("click", ({ target }) => {
  if (target === reset) {
    timers.forEach(clearTimeout);
    [comments.innerHTML, messages.innerHTML] = first;
    answered = false;
    untouched = true;
    status.textContent = t.hit;
    reset.hidden = true;
    form.comment.focus();
  } else if (target.matches("button")) write(target.textContent);
});
form.hidden = samples.hidden = false;

for (const button of document.querySelectorAll("[data-copy]")) {
  if (!navigator.clipboard) continue;
  const label = button.textContent;
  button.hidden = false;
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
    button.textContent = button.dataset.copied;
    setTimeout(() => (button.textContent = label), 2000);
  });
}

// The recording plays only while it is on screen, and never by itself for people who asked for less motion.
const video = document.querySelector("video");
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  new IntersectionObserver(([entry]) => (entry.isIntersecting ? video.play().catch(() => {}) : video.pause()), { threshold: 0.5 }).observe(video);
}
