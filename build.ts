// Writes index.html (English) and es/index.html (Spanish) from one structure. Run: bun build.ts
import { mkdirSync, writeFileSync } from "node:fs";

const REPO = "https://github.com/kevinlupera/keyreply";
const SITE = "https://kevinlupera.github.io/keyreply/";
const DEPLOY = `https://deploy.workers.cloudflare.com/?url=${REPO}`;

const en = {
  lang: "en", file: "index.html", base: "", other: ["es/", "Español", "es"],
  title: "KeyReply: Instagram keyword replies on your own account",
  description: "Someone comments your word and gets your message with your link. Open source, on your own Cloudflare account, through Meta's official API.",
  nav: [["#flows", "Flows"], ["#inside", "How it works"], ["#data", "Your data"], ["#install", "Install"]],
  h1: "Someone comments your word. They get your link.", crowd: ["GUIDE", "guide please!", "me too, Guide"],
  lead: "KeyReply answers comments, direct messages and story replies on Instagram, from your own account and in seconds. You run it yourself, so nobody else holds your contacts.",
  deploy: "Deploy to Cloudflare", source: "See the code on GitHub",
  terms: "Open source, MIT licensed. Cloudflare costs $5 a month; KeyReply costs nothing.",
  demo: {
    label: "Try a keyword", rule: "The rule: when someone comments", word: "guide", post: "Your reel", inbox: "Their messages",
    first: "GUIDE please!", placeholder: "Write a comment", send: "Comment", say: "Here is the guide you asked for.", button: "Open guide", pub: "Sent! Check your messages.",
    empty: "Nothing here yet.", quiet: "No keyword in that comment, so KeyReply stays quiet.", hit: "The message goes first. The public reply goes out only once it is confirmed.",
    again: "Each person gets one reply a day per rule on comments, so the same keyword again sends nothing.",
    try: "Write a comment, or send one of these:", samples: ["Can I get the Guide?", "guides", "Great video!"], you: "you", brand: "yourbrand", reset: "Start again",
  },
  flows: {
    h: "What if one message is not enough?",
    p: "Then ask first. Draw the conversation on a canvas, and see how many people took each path.",
    alt: "The flow editor. A keyword leads to a question with a button, then to a condition that checks whether the person follows the account, and then to a different guide for each answer. Every card shows how many messages were sent.",
    items: [
      ["Buttons", "Up to three per message. Each one opens a link or continues the flow with its own answer."],
      ["Waits", "Follow up 1 to 23 hours later. If the person writes something else meanwhile, the follow-up stops."],
      ["Do they follow you?", "Take one path for followers and another for everyone else. Instagram only tells once the person has written or tapped a button."],
      ["Checks as you draw", "The editor marks steps that lead nowhere and messages Instagram would not allow. You can try the whole flow before saving it."],
    ],
    note: "Sample data.",
  },
  does: {
    h: "What can one rule do?",
    p: "More than match a word. It takes a minute to write and you can change it from your phone.",
    items: [
      ["Listen where you choose", "Comments, live comments, direct messages and replies to stories. On every post, or on just one."],
      ["Match whole words", "Capitals and accents do not matter. A rule can have up to 20 keywords, and * answers everything."],
      ["Reply in public too", "Leave a reply under the comment, after the private message is confirmed."],
      ["Avoid repeating itself", "One reply a day per person and rule on comments. In messages, a one-minute pause stops loops with other bots."],
      ["Change from anywhere", "The panel is made for phones first, in English and Spanish."],
      ["Take orders from your AI", "Open the KeyReply folder in an AI agent and say: when someone comments GUIDE, send them this link."],
    ],
  },
  results: {
    h: "How do I know it worked?",
    p: "Open the rule. It shows how many people it reached in the last 30 days. Flows also show what they tapped.",
    items: [
      ["Link clicks, if you want them", "Off by default. Turn it on and your links pass through your own address first, so you can see how many people opened them."],
      ["A contact list that is yours", "Everyone who wrote a keyword, with your own tags. Search it, or download it as CSV."],
      ["The reason, when something fails", "Each reply shows whether it was sent, is waiting or failed, and why. If Instagram rejects your token, the panel tells you within the hour."],
    ],
    alt: "The Activity page on a phone: replies sent per day over 30 days, and replies by rule.",
  },
  inside: {
    h: "What happens after the comment?",
    p: "Five things, in this order, in a few seconds.",
    steps: [
      ["Instagram reports the comment", "KeyReply checks Meta's signature. Anything unsigned is refused."],
      ["It looks for your keyword", "No match, nothing happens and nothing is stored."],
      ["It saves the reply before confirming", "If saving fails, Instagram is told to deliver the event again. No comment is lost on the way in."],
      ["The message goes out in order", "Replies wait in a queue, so a viral post does not send everything at once."],
      ["Then the public reply", "Only after Instagram confirms the message, so you never announce something that did not arrive."],
    ],
    failH: "When Instagram does not cooperate", failHead: ["What happens", "What KeyReply does"],
    fails: [
      ["Instagram asks to slow down", "Waits and tries again, for up to 3 days on comments and 1 day on messages."],
      ["Instagram does not confirm a message", "Does not send it again. It may have arrived, and a duplicate is worse."],
      ["Your access token stops working", "Shows a warning in the panel with the way to reconnect."],
      ["The same event arrives twice", "Answers it once."],
    ],
  },
  data: {
    h: "Who ends up with my contacts?",
    p: "You do. Everything lives in your Cloudflare account, with no KeyReply server in between.",
    head: ["What", "Kept for"],
    rows: [
      ["What people write to you", "Never stored"],
      ["Who got a reply, when and the result", "30 days"],
      ["When someone first opened a link, if you count clicks", "30 days"],
      ["Contacts: Instagram ID, username, dates and your tags", "12 months after their last keyword or tap, or until you delete them"],
      ["Your rules", "Until you delete them"],
      ["Your app secret and access token", "Encrypted, until you disconnect"],
    ],
    end: "Setup has a button that disconnects Instagram and erases everything.",
  },
  install: {
    h: "OK, how do I get it?",
    p: "Set aside about half an hour. Most of it goes to Meta's site: every reply tool must run on an app, and this one will be yours. You do not need App Review for your own account.",
    needH: "What you need",
    needs: [["A public Instagram business or creator account", "Free"], ["A Meta business portfolio with that account in it", "Free"], ["Cloudflare Workers Paid", "$5 a month"], ["A GitHub account, for your copy of the code", "Free"]],
    aiH: "Ask your AI to do it", aiP: "Open Claude Code, or another agent that can use your computer, and paste this. It does the technical work and tells you when to click. If it can use MCP servers, it also creates your Meta app through Meta's official one, after you approve.",
    prompt: "Install KeyReply for me. Read https://raw.githubusercontent.com/kevinlupera/keyreply/main/INSTALL.md and follow it step by step.",
    copy: "Copy", copied: "Copied", warn: "Never paste passwords or tokens in the chat.",
    selfH: "Or do it yourself, without a terminal",
    steps: ["Choose Deploy to Cloudflare. Pick an admin password and a random encryption key, and save both.", "Open your new address and create your account with that admin password.", "Follow the Setup page. It walks you through creating the Meta app, with the addresses ready to copy.", "Publish the Meta app, create a rule and write the keyword from another account."],
  },
  limits: {
    h: "What is the catch?",
    p: "Some limits are Instagram's and apply to every tool. The others are ours, on purpose.",
    items: [
      ["Instagram's limits", ["One private message per comment, within 7 days of it.", "Messages only within 24 hours of the person's last one.", "A cap on how many messages an account can send. On a viral post, replies go out later.", "Buttons may not show on a computer."]],
      ["What KeyReply leaves out", ["No inbox. You keep answering people in the Instagram app.", "No AI answers. It sends what you wrote.", "One Instagram account per install."]],
    ],
  },
  dev: {
    h: "What is it built with?",
    p: "One Cloudflare Worker in TypeScript, one D1 database and one queue. Pages come from the server with Hono; only the flow editor needs JavaScript.",
    code: "git clone https://github.com/kevinlupera/keyreply.git\ncd keyreply\nbun install\nbun run setup     # install on Cloudflare, safe to repeat\nbun run kr help   # manage rules from the terminal",
    after: "There is a JSON API behind the same password, skills for AI agents, and tests that run on real Instagram webhooks with the personal data removed.",
    link: "Read the README",
  },
  faq: {
    h: "Anything else I should ask?",
    p: "These come up the most.",
    items: [
      ["Does it use an unofficial API or my Instagram password?", "No. It uses Meta's official API with an app you create. You never give KeyReply your Instagram password."],
      ["Why does it cost $5 a month if it is free?", "KeyReply is free. The $5 is Cloudflare's Workers Paid plan, which you pay to Cloudflare directly."],
      ["Can I use it next to ManyChat?", "Not on the same conversations. If another tool controls a chat, Instagram refuses KeyReply's message. Disconnect the other tool from the account first."],
      ["Why did my test not get an answer?", "Usually the Meta app is not published yet, the tester invite was not accepted, or the comment came from the same account. The Setup page lists what to check, in order."],
    ],
  },
  end: "Pick a word. Write what they get back.",
  foot: "MIT licensed. Its handling of Meta's undocumented behavior builds on what FewChat and OpenReply published. Not affiliated with Meta, Instagram, Cloudflare or ManyChat.",
  main: "Main", language: "Language",
};

const es: typeof en = {
  lang: "es", file: "es/index.html", base: "../", other: ["../", "English", "en"],
  title: "KeyReply: respuestas automáticas en Instagram, en su propia cuenta",
  description: "Alguien comenta su palabra y recibe su mensaje con su enlace. Código abierto, en su cuenta de Cloudflare y con la API oficial de Meta.",
  nav: [["#flows", "Flows"], ["#inside", "Cómo funciona"], ["#data", "Sus datos"], ["#install", "Instalar"]],
  h1: "Alguien comenta su palabra. Recibe su enlace.", crowd: ["GUIA", "¡guía por favor!", "yo también, Guía"],
  lead: "KeyReply responde comentarios, mensajes directos y respuestas a historias en Instagram, desde su propia cuenta y en segundos. Lo instala usted, así que nadie más tiene sus contactos.",
  deploy: "Instalar en Cloudflare", source: "Ver el código en GitHub",
  terms: "Código abierto, licencia MIT. Cloudflare cuesta 5 USD al mes; KeyReply no cuesta nada.",
  demo: {
    label: "Pruebe una palabra clave", rule: "La regla: cuando alguien comente", word: "guia", post: "Su reel", inbox: "Los mensajes de esa persona",
    first: "¡GUÍA por favor!", placeholder: "Escriba un comentario", send: "Comentar", say: "Aquí está la guía que pidió.", button: "Abrir guía", pub: "¡Listo! Revise sus mensajes.",
    empty: "Todavía no hay nada.", quiet: "Ese comentario no tiene la palabra clave, así que KeyReply no responde.", hit: "Primero va el mensaje. La respuesta pública sale solo cuando se confirma.",
    again: "En comentarios, cada persona recibe una respuesta al día por regla, así que repetir la palabra no envía nada.",
    try: "Escriba un comentario o envíe uno de estos:", samples: ["¿Me pasa la Guía?", "guias", "¡Qué buen video!"], you: "usted", brand: "sumarca", reset: "Empezar de nuevo",
  },
  flows: {
    h: "¿Y si un mensaje no alcanza?",
    p: "Entonces pregunte primero. Dibuje la conversación en un lienzo y vea cuánta gente tomó cada camino.",
    alt: "El editor de flows. Una palabra clave lleva a una pregunta con un botón, luego a una condición que revisa si la persona sigue la cuenta, y después a una guía distinta para cada respuesta. Cada tarjeta muestra cuántos mensajes se enviaron.",
    items: [
      ["Botones", "Hasta tres por mensaje. Cada uno abre un enlace o sigue el flow con su propia respuesta."],
      ["Esperas", "Envíe un seguimiento de 1 a 23 horas después. Si la persona escribe otra cosa mientras tanto, el seguimiento se detiene."],
      ["¿Le sigue?", "Un camino para sus seguidores y otro para los demás. Instagram solo lo informa cuando la persona ya escribió o tocó un botón."],
      ["Revisión mientras dibuja", "El editor marca los pasos que no llevan a ningún lado y los mensajes que Instagram no permitiría. Puede probar todo el flow antes de guardarlo."],
    ],
    note: "Datos de ejemplo.",
  },
  does: {
    h: "¿Qué puede hacer una regla?",
    p: "Más que buscar una palabra. Se escribe en un minuto y se cambia desde el teléfono.",
    items: [
      ["Escuchar donde usted elija", "Comentarios, comentarios en vivo, mensajes directos y respuestas a historias. En todas las publicaciones o en una sola."],
      ["Buscar palabras completas", "No importan las mayúsculas ni los acentos. Una regla admite hasta 20 palabras clave, y * responde a todo."],
      ["Responder también en público", "Deja una respuesta bajo el comentario, después de confirmar el mensaje privado."],
      ["No repetirse", "En comentarios, una respuesta al día por persona y regla. En mensajes, una pausa de un minuto evita bucles con otros bots."],
      ["Cambiar desde cualquier lugar", "El panel está pensado primero para el teléfono, en español y en inglés."],
      ["Recibir órdenes de su IA", "Abra la carpeta de KeyReply en un agente de IA y diga: cuando comenten GUIA, envía este enlace."],
    ],
  },
  results: {
    h: "¿Cómo sé que funcionó?",
    p: "Abra la regla. Muestra a cuántas personas llegó en los últimos 30 días. Los flows también muestran qué tocaron.",
    items: [
      ["Clics en enlaces, si los quiere", "Viene apagado. Al activarlo, sus enlaces pasan primero por su propia dirección y usted ve cuántas personas los abrieron."],
      ["Una lista de contactos suya", "Todas las personas que escribieron una palabra clave, con sus propias etiquetas. Búsquelas o descárguelas en CSV."],
      ["El motivo, cuando algo falla", "Cada respuesta muestra si se envió, espera o falló, y por qué. Si Instagram rechaza su token, el panel se lo avisa en menos de una hora."],
    ],
    alt: "La página de Actividad en un teléfono: respuestas enviadas por día durante 30 días y respuestas por regla.",
  },
  inside: {
    h: "¿Qué pasa después del comentario?",
    p: "Cinco cosas, en este orden, en pocos segundos.",
    steps: [
      ["Instagram avisa del comentario", "KeyReply revisa la firma de Meta. Lo que no viene firmado se rechaza."],
      ["Busca su palabra clave", "Si no coincide, no pasa nada y no se guarda nada."],
      ["Guarda la respuesta antes de confirmar", "Si no logra guardarla, Instagram vuelve a enviar el aviso. Ningún comentario se pierde al entrar."],
      ["El mensaje sale en orden", "Las respuestas esperan en una cola, así una publicación viral no envía todo de golpe."],
      ["Después, la respuesta pública", "Solo cuando Instagram confirma el mensaje, para no anunciar algo que no llegó."],
    ],
    failH: "Cuando Instagram no colabora", failHead: ["Qué pasa", "Qué hace KeyReply"],
    fails: [
      ["Instagram pide ir más despacio", "Espera y lo intenta de nuevo, hasta 3 días en comentarios y 1 día en mensajes."],
      ["Instagram no confirma un mensaje", "No lo envía otra vez. Puede haber llegado, y un duplicado es peor."],
      ["Su token de acceso deja de funcionar", "Muestra un aviso en el panel con la forma de reconectar."],
      ["El mismo aviso llega dos veces", "Lo responde una sola vez."],
    ],
  },
  data: {
    h: "¿Quién se queda con mis contactos?",
    p: "Usted. Todo está en su cuenta de Cloudflare, sin un servidor de KeyReply en el medio.",
    head: ["Qué", "Cuánto se guarda"],
    rows: [
      ["Lo que la gente le escribe", "Nunca se guarda"],
      ["Quién recibió una respuesta, cuándo y el resultado", "30 días"],
      ["Cuándo alguien abrió un enlace por primera vez, si cuenta los clics", "30 días"],
      ["Contactos: ID de Instagram, usuario, fechas y sus etiquetas", "12 meses desde la última palabra clave o toque, o hasta que los borre"],
      ["Sus reglas", "Hasta que las borre"],
      ["La clave secreta de su app y el token de acceso", "Cifrados, hasta que desconecte la cuenta"],
    ],
    end: "Configuración tiene un botón que desconecta Instagram y borra todo.",
  },
  install: {
    h: "Bien, ¿cómo lo instalo?",
    p: "Reserve una media hora. Casi toda se va en el sitio de Meta: cada herramienta de respuestas necesita una app, y esta será suya. No necesita App Review para su propia cuenta.",
    needH: "Qué necesita",
    needs: [["Una cuenta de Instagram de empresa o creador, pública", "Gratis"], ["Un portfolio comercial de Meta que incluya esa cuenta", "Gratis"], ["Cloudflare Workers Paid", "5 USD al mes"], ["Una cuenta de GitHub, para su copia del código", "Gratis"]],
    aiH: "Pídaselo a su IA", aiP: "Abra Claude Code, u otro agente que pueda usar su computadora, y pegue esto. Hace la parte técnica y le avisa cuándo hacer clic. Si puede usar servidores MCP, también crea su app de Meta con el servidor oficial de Meta, después de que usted lo apruebe.",
    prompt: "Instala KeyReply por mí. Lee https://raw.githubusercontent.com/kevinlupera/keyreply/main/INSTALL.md y síguelo paso a paso, en español.",
    copy: "Copiar", copied: "Copiado", warn: "Nunca pegue contraseñas ni tokens en el chat.",
    selfH: "O hágalo usted, sin terminal",
    steps: ["Elija Instalar en Cloudflare. Defina una contraseña de administrador y una clave de cifrado aleatoria, y guarde ambas.", "Abra su nueva dirección y cree su cuenta con esa contraseña de administrador.", "Siga la página Configuración. Explica cómo crear la app de Meta, con las direcciones listas para copiar.", "Publique la app de Meta, cree una regla y escriba la palabra clave desde otra cuenta."],
  },
  limits: {
    h: "¿Dónde está la trampa?",
    p: "Algunos límites son de Instagram y valen para cualquier herramienta. Los otros son nuestros, a propósito.",
    items: [
      ["Límites de Instagram", ["Un mensaje privado por comentario, dentro de los 7 días.", "Mensajes solo dentro de las 24 horas del último que envió la persona.", "Un tope de mensajes por cuenta. En una publicación viral, las respuestas salen más tarde.", "Los botones pueden no verse en una computadora."]],
      ["Lo que KeyReply deja afuera", ["No tiene bandeja de entrada. Usted sigue conversando en la app de Instagram.", "No responde con IA. Envía lo que usted escribió.", "Una cuenta de Instagram por instalación."]],
    ],
  },
  dev: {
    h: "¿Con qué está hecho?",
    p: "Un Worker de Cloudflare en TypeScript, una base D1 y una cola. Las páginas salen del servidor con Hono; solo el editor de flows necesita JavaScript.",
    code: "git clone https://github.com/kevinlupera/keyreply.git\ncd keyreply\nbun install\nbun run setup     # instala en Cloudflare, se puede repetir\nbun run kr help   # administra las reglas desde la terminal",
    after: "Hay una API JSON con la misma contraseña, skills para agentes de IA y pruebas con webhooks reales de Instagram, sin datos personales.",
    link: "Leer el README",
  },
  faq: {
    h: "¿Algo más que deba preguntar?",
    p: "Esto es lo que más se pregunta.",
    items: [
      ["¿Usa una API no oficial o mi contraseña de Instagram?", "No. Usa la API oficial de Meta con una app que crea usted. Nunca le da a KeyReply su contraseña de Instagram."],
      ["¿Por qué cuesta 5 USD al mes si es gratis?", "KeyReply es gratis. Los 5 USD son el plan Workers Paid de Cloudflare, que usted paga directamente a Cloudflare."],
      ["¿Puedo usarlo junto con ManyChat?", "No en las mismas conversaciones. Si otra herramienta controla un chat, Instagram rechaza el mensaje de KeyReply. Desconecte primero la otra herramienta."],
      ["¿Por qué mi prueba no recibió respuesta?", "Casi siempre la app de Meta no está publicada, falta aceptar la invitación de tester, o el comentario salió de la misma cuenta. La página Configuración indica qué revisar, en orden."],
    ],
  },
  end: "Elija una palabra. Escriba qué recibirán.",
  foot: "Licencia MIT. Su manejo del comportamiento no documentado de Meta se apoya en lo que publicaron FewChat y OpenReply. Sin relación con Meta, Instagram, Cloudflare ni ManyChat.",
  main: "Principal", language: "Idioma",
};

const e = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const list = (items: string[][]) => `<dl class="points">${items.map(([name, text]) => `<div><dt>${e(name)}</dt><dd>${e(text)}</dd></div>`).join("")}</dl>`;
// Two lines of similar length, so the bubble fits its text. On a phone they flow as one.
function lines(text: string): string {
  const words = text.split(" "), width = (at: number) => Math.max(words.slice(0, at).join(" ").length, words.slice(at).join(" ").length);
  const at = words.slice(1).map((_, index) => index + 1).reduce((best, next) => (width(next) < width(best) ? next : best));
  return `<span>${e(words.slice(0, at).join(" "))}</span> <span>${e(words.slice(at).join(" "))}</span>`;
}
// The visitor asks in white, KeyReply answers in yellow.
const talk = ({ h, p }: { h: string; p: string }) => `<div class="talk"><h2 class="asks">${lines(h)}</h2><p class="ours">${e(p)}</p></div>`;
const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((cell) => `<th scope="col">${e(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map(([first, second]) => `<tr><th scope="row">${e(first)}</th><td>${e(second)}</td></tr>`).join("")}</tbody></table>`;

function render(t: typeof en): string {
  const d = t.demo, readme = `${REPO}/blob/main/${t.lang === "es" ? "README.es.md" : "README.md"}`;
  const actions = `<div class="actions"><a class="button" href="${DEPLOY}">${e(t.deploy)}</a><a class="button quiet" href="${REPO}">${e(t.source)}</a></div>`;
  const here = SITE + (t.lang === "es" ? "es/" : "");
  return `<!doctype html>
<html lang="${t.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(t.title)}</title>
<meta name="description" content="${e(t.description)}">
<link rel="canonical" href="${here}">
<link rel="alternate" hreflang="en" href="${SITE}">
<link rel="alternate" hreflang="es" href="${SITE}es/">
<meta property="og:type" content="website">
<meta property="og:title" content="${e(t.title)}">
<meta property="og:description" content="${e(t.description)}">
<meta property="og:url" content="${here}">
<meta property="og:image" content="${SITE}og-${t.lang}.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${t.base}icon.svg" type="image/svg+xml">
<link rel="preload" href="${t.base}gabarito.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${t.base}atkinson.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${t.base}style.css">
<script src="${t.base}demo.js" defer></script>
</head>
<body>
<header class="top">
  <a class="logo" href="./"><img src="${t.base}icon.svg" alt="" width="32" height="32">KeyReply</a>
  <nav aria-label="${e(t.main)}">${t.nav.map(([href, label]) => `<a href="${href}">${e(label)}</a>`).join("")}<a href="${REPO}">GitHub</a></nav>
  <a class="language" href="${t.other[0]}" lang="${t.other[2]}" hreflang="${t.other[2]}">${t.other[1]}</a>
</header>
<main>
<section class="hero">
  <div class="crowd" aria-hidden="true">${t.crowd.map((text) => `<span>${e(text)}</span>`).join("")}</div>
  <div class="giant ours">
    <h1>${t.h1.split(/(?<=\.) /).map((line) => `<span>${e(line)}</span>`).join(" ")}</h1>
    <div class="pitch"><p>${e(t.lead)}</p><div>${actions}<p class="small">${e(t.terms)}</p></div></div>
  </div>
  <div class="demo" role="group" aria-label="${e(d.label)}" data-texts="${e(JSON.stringify(d))}">
    <div class="lab">
      <h2>${e(d.label)}</h2>
      <p class="rule">${e(d.rule)} <b>${e(d.word)}</b></p>
      <div class="samples" hidden><p>${e(d.try)}</p>${d.samples.map((text) => `<button type="button">${e(text)}</button>`).join("")}</div>
      <p class="status" role="status">${e(d.hit)}</p>
    </div>
    <div class="post">
      <h3>${e(d.post)}</h3>
      <div class="comments"><p><b>${e(d.you)}</b> ${e(d.first)}</p><p class="answer"><b>${e(d.brand)}</b> ${e(d.pub)}</p></div>
      <form hidden><input name="comment" maxlength="80" autocomplete="off" aria-label="${e(d.placeholder)}" placeholder="${e(d.placeholder)}"><button class="button">${e(d.send)}</button></form>
    </div>
    <div class="chat">
      <h3>${e(d.inbox)}</h3>
      <div class="messages"><div class="bubble"><p>${e(d.say)}</p><span>${e(d.button)}</span></div></div>
    </div>
  </div>
</section>

<section id="flows">
  ${talk(t.flows)}
  <figure class="canvas"><div tabindex="0" role="region" aria-label="${e(t.flows.h)}"><img src="${t.base}flow-${t.lang}.webp" alt="${e(t.flows.alt)}" width="2560" height="1120" loading="lazy"></div><figcaption>${e(t.flows.note)}</figcaption></figure>
  ${list(t.flows.items)}
</section>

<section>
  ${talk(t.does)}
  ${list(t.does.items)}
</section>

<section class="results">
  ${talk(t.results)}
  <figure class="phone"><img src="${t.base}activity-${t.lang}.webp" alt="${e(t.results.alt)}" width="780" height="1560" loading="lazy"><figcaption>${e(t.flows.note)}</figcaption></figure>
  ${list(t.results.items)}
</section>

<section id="inside" class="night">
  ${talk(t.inside)}
  <ol class="steps">${t.inside.steps.map(([name, text]) => `<li><h3>${e(name)}</h3><p>${e(text)}</p></li>`).join("")}</ol>
  <div class="fails"><h3>${e(t.inside.failH)}</h3>
  ${table(t.inside.failHead, t.inside.fails)}</div>
</section>

<section id="data">
  ${talk(t.data)}
  ${table(t.data.head, t.data.rows)}
  <p>${e(t.data.end)}</p>
</section>

<section id="install">
  ${talk(t.install)}
  <div class="ways sheet">
    <div><h3>${e(t.install.aiH)}</h3><p>${e(t.install.aiP)}</p><pre id="prompt">${e(t.install.prompt)}</pre><button type="button" class="button quiet" data-copy="prompt" data-copied="${e(t.install.copied)}" hidden>${e(t.install.copy)}</button><p class="small">${e(t.install.warn)}</p></div>
    <div><h3>${e(t.install.selfH)}</h3><ol>${t.install.steps.map((step) => `<li>${e(step)}</li>`).join("")}</ol><a class="button" href="${DEPLOY}">${e(t.deploy)}</a></div>
    <div class="wide"><h3>${e(t.install.needH)}</h3>
    <ul class="needs">${t.install.needs.map(([name, cost]) => `<li><span>${e(name)}</span><b>${e(cost)}</b></li>`).join("")}</ul></div>
  </div>
</section>

<section>
  ${talk(t.limits)}
  <div class="ways">${t.limits.items.map(([name, items]) => `<div><h3>${e(name as string)}</h3><ul>${(items as string[]).map((item) => `<li>${e(item)}</li>`).join("")}</ul></div>`).join("")}</div>
</section>

<section>
  ${talk(t.dev)}
  <pre tabindex="0">${e(t.dev.code)}</pre>
  <p>${e(t.dev.after)} <a href="${readme}">${e(t.dev.link)}</a></p>
</section>

<section>
  ${talk(t.faq)}
  <div class="faq">${t.faq.items.map(([question, answer]) => `<details><summary>${e(question)}</summary><p>${e(answer)}</p></details>`).join("")}</div>
</section>

<section class="end"><div class="giant ours"><h2>${t.end.split(/(?<=\.) /).map((line) => `<span>${e(line)}</span>`).join(" ")}</h2>${actions}</div></section>
</main>
<footer><p>${e(t.foot)}</p></footer>
</body>
</html>
`;
}

mkdirSync("es", { recursive: true });
for (const t of [en, es]) writeFileSync(t.file, render(t));
