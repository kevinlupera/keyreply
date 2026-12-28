// Conveniences only: every page works without this file.
for (const time of document.querySelectorAll("time")) {
  time.textContent = new Date(time.dateTime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const input = document.getElementById(button.dataset.copy);
    input.select();
    await navigator.clipboard.writeText(input.value);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });
}

for (const mark of document.querySelectorAll("[data-tip]")) {
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.textContent = mark.dataset.tip;
  mark.addEventListener("pointerenter", () => {
    document.body.append(tip);
    const box = mark.getBoundingClientRect();
    const left = box.left + box.width / 2 - tip.offsetWidth / 2;
    tip.style.left = `${Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${box.top - tip.offsetHeight - 6}px`;
  });
  mark.addEventListener("pointerleave", () => tip.remove());
}

const form = document.querySelector("[data-rule-form]");
if (form) {
  const preview = document.querySelector(".preview");
  const show = (name, text, fallback) => {
    const target = preview.querySelector(`[data-preview="${name}"]`);
    target.textContent = text || fallback;
    target.hidden = !text && !fallback;
  };
  const update = () => {
    const word = form.keywords.value.split(",")[0].trim();
    show("keywords", word === "*" ? "Anything" : word, "guide");
    show("message", form.message.value, "Your message");
    show("buttonTitle", form.buttonTitle.value, "");
    form.querySelector("[data-comment-only]").hidden = !form.querySelector('[value="comment"]').checked;
  };
  form.addEventListener("input", update);
  update();
}
