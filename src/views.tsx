import { raw } from "hono/html";
import { type Child, createContext, useContext } from "hono/jsx";
import type { Contact, Filter } from "./contacts";
import { LANGUAGES, type Language, type Message, type Text, type Vars, template, translate, translateSaved } from "./i18n";
import type { RuleNumbers, Stats } from "./stats";
import type { Flow } from "./flow";
import type { Rule, RuleErrors, RuleInput, Trigger } from "./rules";

// The language of the page being rendered. These read it, so call them only while rendering.
export const PageLanguage = createContext<Language>("en");
const t = (text: Text, vars?: Vars) => translate(useContext(PageLanguage), text, vars);
const saved = (text: string) => translateSaved(useContext(PageLanguage), text);
// A sentence with elements inside, such as a link.
const rich = (text: Text, parts: Record<string, Child>) =>
  template(useContext(PageLanguage), text).split(/\{(\w+)\}/).map((piece, index) => (index % 2 ? parts[piece] : piece));
const locale = () => (useContext(PageLanguage) === "es" ? "es-419" : "en-US");
const num = (value: number) => value.toLocaleString(locale());
const words = (keywords: string[]) => keywords.map((keyword) => (keyword === "*" ? t("Anything") : keyword)).join(", ");

const LanguageLinks = ({ path }: { path: string }) => (
  <nav class="languages" aria-label={t("Language")}>
    {Object.entries(LANGUAGES).map(([code, name]) => (
      <a href={`${path}?lang=${code}`} lang={code} aria-current={useContext(PageLanguage) === code ? "true" : undefined}>{name}</a>
    ))}
  </nav>
);

const PLACES: Record<Trigger, Text> = { comment: "Comments", message: "Direct messages", story: "Story replies" };

function Document({ title, children, head }: { title: string; children: Child; head?: Child }) {
  return (
    <>
      {raw("<!doctype html>")}
      <html lang={useContext(PageLanguage)}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{`${title} | KeyReply`}</title>
          <link rel="icon" href="/icon.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/style.css" />
          <script src="/app.js" defer></script>
          {head}
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}

type Shell = { account?: string; problem?: string | null };
function Panel({ title, current, account, problem, children }: Shell & { title: string; current: string; children: Child }) {
  const link = (href: string, label: Text) => <a href={href} aria-current={current === href ? "page" : undefined}>{t(label)}</a>;
  return (
    <Document title={title}>
      <header class="top">
        <a class="logo" href="/"><img src="/icon.svg" alt="" width="28" height="28" />KeyReply</a>
        <nav aria-label={t("Main")}>{link("/", "Rules")}{link("/activity", "Activity")}{link("/contacts", "Contacts")}{link("/setup", "Setup")}</nav>
        <p class="account">{account ? `@${account}` : t("Not connected")}</p>
      </header>
      <main>
        {problem && <p class="notice bad" role="alert">{saved(problem)} {t("Replies are stopped.")} {t("Generate a new token in your Meta app (step 5) and paste it in Setup with the app secret.")} <a href="/setup#connect">{t("Connect again")}</a></p>}
        {children}
      </main>
    </Document>
  );
}

const Reply = ({ rule }: { rule: Partial<RuleInput> }) => (
  <div class="bubble ours">
    <p data-preview="message" data-fallback={t("Your message")}>{rule.message || t("Your message")}</p>
    <span class="bubble-button" data-preview="buttonTitle" hidden={!rule.buttonTitle}>{rule.buttonTitle}</span>
  </div>
);

export function RulesPage({ rules, sent, ...shell }: Shell & { rules: Rule[]; sent: Map<number, number> }) {
  return (
    <Panel title={t("Rules")} current="/" {...shell}>
      <div class="heading">
        <h1>{t("Rules")}</h1>
        <div class="actions">
          <a class="button quiet" href="/flows/new">{t("New flow")}</a>
          <a class="button" href="/rules/new">{t("New rule")}</a>
        </div>
      </div>
      {!rules.length && (
        <section class="empty">
          <div class="exchange">
            <div class="bubble theirs">{t("guide")}</div>
            <div class="bubble ours"><p>{t("Here is your guide.")}</p><span class="bubble-button">{t("Open guide")}</span></div>
          </div>
          <h2>{t("Answer your first keyword")}</h2>
          <p>{t("Pick a word people can comment or send you, and write what they get back.")}</p>
          <a class="button" href="/rules/new">{t("Create a rule")}</a>
        </section>
      )}
      <ul class="rules">
        {rules.map((rule) => (
          <li class={rule.enabled ? "rule" : "rule off"}>
            <div class="exchange">
              <div class="bubble theirs">{words(rule.keywords)}</div>
              <Reply rule={rule} />
            </div>
            <div class="rule-foot">
              <p>
                {[
                  ...rule.triggers.map((trigger, index) => (index ? t(PLACES[trigger]).toLowerCase() : t(PLACES[trigger]))),
                  rule.mediaId && t("on one post"),
                  rule.publicReply && t("with a public reply"),
                  rule.flow && t("flow with {count} messages", { count: Object.values(rule.flow.nodes).filter((step) => step.type === "message").length }),
                ].filter(Boolean).join(", ")}.{" "}
                {t("{count} sent in the last 30 days.", { count: num(sent.get(rule.id) ?? 0) })}
              </p>
              <div class="actions">
                <a class="button quiet" href={`/rules/${rule.id}`} aria-label={`${t("Edit rule")}: ${words(rule.keywords)}`}>{t("Edit")}</a>
                <form method="post" action={`/rules/${rule.id}/toggle`}>
                  <button class="button quiet" aria-label={`${t(rule.enabled ? "Turn off" : "Turn on")}: ${words(rule.keywords)}`}>{t(rule.enabled ? "Turn off" : "Turn on")}</button>
                </form>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Field({ name, label, hint, error, children }: { name: string; label: string; hint?: string; error?: string; children: Child }) {
  return (
    <div class="field">
      <label for={name}>{label}</label>
      {hint && <p class="hint" id={`${name}-hint`}>{hint}</p>}
      {children}
      {error && <p class="error" id={`${name}-error`}>{saved(error)}</p>}
    </div>
  );
}
const described = (name: string, error?: string) => ({ "aria-describedby": `${name}-hint${error ? ` ${name}-error` : ""}`, "aria-invalid": error ? ("true" as const) : undefined });

type Media = { id: string; caption: string; image: string | null }[];
const Numbers = ({ numbers: { sent, people, linked, clicked, failed } }: { numbers: RuleNumbers }) => (
  <section class="sheet">
    <h2>{t("Last 30 days")}</h2>
    <dl class="numbers">
      <div><dt>{t("Messages sent")}</dt><dd>{num(sent)}</dd></div>
      <div><dt>{t("People")}</dt><dd>{num(people)}</dd></div>
      {linked > 0 && <div><dt>{t("Opened a link")}</dt><dd>{`${num(clicked)} (${Math.round((clicked / linked) * 100)}%)`}</dd></div>}
      {failed > 0 && <div><dt>{t("Not delivered")}</dt><dd>{num(failed)}</dd></div>}
    </dl>
  </section>
);

export function RuleForm({ rule, id, errors, media, numbers, ...shell }: Shell & { rule: Partial<RuleInput>; id?: number; errors: RuleErrors; media: Media; numbers?: RuleNumbers }) {
  const posts = rule.mediaId && !media.some((item) => item.id === rule.mediaId) ? [{ id: rule.mediaId, caption: t("The post chosen before"), image: null }, ...media] : media;
  return (
    <Panel title={t(id ? "Edit rule" : "New rule")} current="/rules" {...shell}>
      <h1>{t(id ? "Edit rule" : "New rule")}</h1>
      {Object.keys(errors).length > 0 && <p class="notice bad" role="alert">{t("The rule was not saved. Fix the fields marked below.")}</p>}
      {numbers && numbers.sent + numbers.failed > 0 && <Numbers numbers={numbers} />}
      <div class="editor">
        <form method="post" action={id ? `/rules/${id}` : "/rules"} class="sheet" data-rule-form data-anything={t("Anything")}>
          <Field name="keywords" label={t("When someone writes")} hint={t("Separate keywords with commas. Capitals and accents do not matter. Use * to answer everything.")} error={errors.keywords}>
            <input id="keywords" name="keywords" value={rule.keywords?.join(", ")} required autocomplete="off" placeholder={t("guide, info")} {...described("keywords", errors.keywords)} />
          </Field>
          <fieldset aria-describedby={errors.triggers ? "triggers-error" : undefined}>
            <legend>{t("Where")}</legend>
            {(Object.keys(PLACES) as Trigger[]).map((trigger) => (
              <label class="check"><input type="checkbox" name="triggers" value={trigger} checked={rule.triggers?.includes(trigger)} />{t(PLACES[trigger])}</label>
            ))}
            {errors.triggers && <p class="error" id="triggers-error">{saved(errors.triggers)}</p>}
          </fieldset>
          <Field name="message" label={t("Send them this message")} error={errors.message}>
            <textarea id="message" name="message" rows={4} maxlength={640} required {...(errors.message ? { "aria-invalid": "true" as const, "aria-describedby": "message-error" } : {})}>{rule.message}</textarea>
          </Field>
          <div class="pair">
            <Field name="buttonTitle" label={t("Button text")} hint={t("Optional, up to 20 characters.")} error={errors.buttonTitle}>
              <input id="buttonTitle" name="buttonTitle" value={rule.buttonTitle ?? ""} maxlength={20} {...described("buttonTitle", errors.buttonTitle)} />
            </Field>
            <Field name="buttonUrl" label={t("Button link")} hint={t("Starts with https://")} error={errors.buttonUrl}>
              <input id="buttonUrl" name="buttonUrl" type="url" value={rule.buttonUrl ?? ""} {...described("buttonUrl", errors.buttonUrl)} />
            </Field>
          </div>
          <section data-comment-only>
            <h2>{t("For comments")}</h2>
            <Field name="publicReply" label={t("Also reply in public")} hint={t("Optional. Posted under the comment once the message is sent.")} error={errors.publicReply}>
              <input id="publicReply" name="publicReply" value={rule.publicReply ?? ""} maxlength={300} placeholder={t("Sent! Check your messages.")} {...described("publicReply", errors.publicReply)} />
            </Field>
            <fieldset>
              <legend>{t("Which post")}</legend>
              <label class="check"><input type="radio" name="mediaId" value="" checked={!rule.mediaId} />{t("Any post")}</label>
              {!media.length && <p class="hint">{t("Your posts did not load. Reload the page to choose one.")}</p>}
              {posts.length > 0 && (
                <div class="posts">
                  {posts.map((item) => (
                    <label class="post">
                      <input type="radio" name="mediaId" value={item.id} checked={rule.mediaId === item.id} />
                      {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span class="no-image"></span>}
                      <span class="caption">{item.caption.slice(0, 60) || t("No caption")}</span>
                    </label>
                  ))}
                </div>
              )}
              {errors.mediaId && <p class="error">{saved(errors.mediaId)}</p>}
            </fieldset>
          </section>
          <div class="actions save">
            <button class="button">{t("Save rule")}</button>
            <a class="button quiet" href="/">{t("Cancel")}</a>
          </div>
        </form>
        <aside class="preview" aria-label={t("Preview")}>
          <div class="bubble theirs" data-preview="keywords" data-fallback={t("guide")}>{rule.keywords?.[0] ?? t("guide")}</div>
          <Reply rule={rule} />
        </aside>
      </div>
      <section class="sheet after">
        <h2>{t("Flow")}</h2>
        <p>{t("Ask with buttons, send a different answer for each one, and follow up later.")}</p>
        <a class="button quiet" href={id ? `/rules/${id}?flow` : "/flows/new"}>{t(id ? "Turn into a flow" : "Build a flow")}</a>
      </section>
      {id && <RuleEnd id={id} />}
    </Panel>
  );
}

const RuleEnd = ({ id }: { id: number }) => (
  <section class="sheet after">
    <h2>{t("Reset history")}</h2>
    <p>{t("Each person gets a comment reply once a day per rule. Reset it to test again with the same account.")}</p>
    <form method="post" action={`/rules/${id}/reset`}><button class="button quiet">{t("Reset history")}</button></form>
    <h2>{t("Delete rule")}</h2>
    <details>
      <summary>{t("Delete this rule")}</summary>
      <p>{t("People who write these keywords will stop getting an answer. This cannot be undone.")}</p>
      <form method="post" action={`/rules/${id}/delete`}><button class="button danger">{t("Delete rule")}</button></form>
    </details>
  </section>
);

const STATUS: Record<string, Text> = { scheduled: "Scheduled", stopped: "Stopped", queued: "Sending", sending: "Sending", waiting: "Waiting", sent: "Sent", unknown: "Not confirmed", failed: "Failed" };
const KIND: Record<string, Text> = { comment: "commented", live: "commented on your live", message: "sent a message", story: "replied to a story", tap: "tapped a button", flow: "reached the next step" };

const When = ({ at }: { at: number }) => {
  const iso = new Date(at).toISOString();
  return <time datetime={iso}>{iso.slice(0, 16).replace("T", " ")} UTC</time>;
};

const dayName = (day: string) => new Date(`${day}T00:00Z`).toLocaleDateString(locale(), { month: "short", day: "numeric", timeZone: "UTC" });
const count = (total: number) => `${num(total)} ${t(total === 1 ? "reply" : "replies")}`;

// Sizes go in SVG attributes, because the page's security policy blocks inline styles.
function Days({ days }: { days: Stats["days"] }) {
  const max = Math.max(...days.map((day) => day.sent), 1);
  const best = days.reduce((top, day) => (day.sent > top.sent ? day : top));
  const step = 100 / days.length;
  return (
    <figure class="sheet chart">
      <figcaption><h2>{t("Replies sent per day")}</h2></figcaption>
      <div class="plot">
        <span class="max">{num(max)}</span>
        <svg width="100%" height="160" role="img" aria-label={t("Replies sent per day over 30 days. The best day was {day}, with {count}.", { day: dayName(best.day), count: num(best.sent) })}>
          {days.map(({ day, sent }, index) => (
            <g data-tip={`${dayName(day)}: ${count(sent)}`}>
              <rect class="hit" x={`${index * step}%`} width={`${step}%`} height="100%" />
              {sent > 0 && <rect class="bar" x={`${(index + 0.12) * step}%`} width={`${step * 0.76}%`} y={`${100 - Math.max((sent / max) * 100, 2)}%`} height="110%" rx="4" />}
            </g>
          ))}
        </svg>
        <div class="ends"><span>{dayName(days[0].day)}</span><span>{t("Today")}</span></div>
      </div>
      <details>
        <summary>{t("See the numbers")}</summary>
        <table>
          <thead><tr><th scope="col">{t("Day")}</th><th scope="col">{t("Replies sent")}</th></tr></thead>
          <tbody>{days.filter((day) => day.sent).reverse().map((day) => <tr><th scope="row">{dayName(day.day)}</th><td>{day.sent}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

function Bars({ title, rows }: { title: string; rows: { label: string; sent: number }[] }) {
  const max = Math.max(...rows.map((row) => row.sent), 1);
  return (
    <figure class="sheet chart">
      <figcaption><h2>{title}</h2></figcaption>
      <ul class="bars">
        {rows.map(({ label, sent }) => (
          <li>
            <span class="bar-label">{label}</span><span class="value">{num(sent)}</span>
            <svg width="100%" height="12" aria-hidden="true"><rect class="bar" width={`${(sent / max) * 100}%`} height="12" rx="4" /></svg>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Overview({ stats }: { stats: Stats }) {
  const { sent = 0, waiting = 0, unknown = 0, failed = 0 } = stats.statuses;
  const others = [waiting && t("{count} waiting", { count: num(waiting) }), unknown && t("{count} not confirmed", { count: num(unknown) }), failed && t("{count} failed", { count: num(failed) })].filter(Boolean);
  return (
    <>
      <p class="total"><b>{num(sent)}</b> {t(sent === 1 ? "reply sent in the last 30 days" : "replies sent in the last 30 days")}{others.length ? `, ${others.join(", ")}` : ""}</p>
      {sent > 0 && (
        <>
          <Days days={stats.days} />
          <div class="charts">
            <Bars title={t("By rule")} rows={stats.rules.map(({ keywords, more, sent }) => ({ label: more ? t("{count} more", { count: more }) : keywords ? words(keywords) : t("Deleted rules"), sent }))} />
            <Bars title={t("Where people wrote")} rows={stats.places.map(({ place, sent }) => ({ label: place === "live" ? t("Live comments") : t(PLACES[place]), sent }))} />
          </div>
        </>
      )}
    </>
  );
}

export function ActivityPage({ sends, stats, ...shell }: Shell & { sends: Record<string, any>[]; stats: Stats }) {
  return (
    <Panel title={t("Activity")} current="/activity" {...shell}>
      <h1>{t("Activity")}</h1>
      {sends.length > 0 && <Overview stats={stats} />}
      {sends.length > 0 && <h2>{t("Latest replies")}</h2>}
      {sends.length ? (
        <ul class="activity">
          {sends.map((send) => (
            <li>
              <span class={`status ${send.status}`}>{t(STATUS[send.status])}</span>
              <div>
                <p>
                  <b>{send.username ? `@${send.username}` : t("Someone")}</b> {t(KIND[send.kind])}
                  {send.keywords ? `. ${t("Rule")}: ${words(JSON.parse(send.keywords))}` : `. ${t("Deleted rule")}`}
                </p>
                {send.reason && <p class="hint">{saved(send.reason)}</p>}
                {send.public_reply === "failed" && <p class="hint">{t("The message was sent, but the public reply was not posted.")}</p>}
              </div>
              <When at={send.created_at} />
            </li>
          ))}
        </ul>
      ) : (
        <section class="empty">
          <h2>{t("Nothing yet")}</h2>
          <p>{t("Write one of your keywords from another Instagram account. It shows up here within seconds.")}</p>
        </section>
      )}
      <p class="hint">{t("The last 100 replies. KeyReply keeps 30 days of activity and never stores what people wrote.")}</p>
    </Panel>
  );
}

const Day = ({ at }: { at: number }) => <time data-day datetime={new Date(at).toISOString()}>{new Date(at).toISOString().slice(0, 10)}</time>;
const who = (contact: Contact) => (contact.username ? `@${contact.username}` : t("Someone"));
const Tags = ({ tags }: { tags: string[] }) => (tags.length ? <ul class="tags">{tags.map((tag) => <li class="tag">{tag}</li>)}</ul> : null);

type ContactsProps = Shell & { contacts: Contact[]; total: number; filter: Filter; tags: { tag: string; total: number }[]; page: number; pages: number };
export function ContactsPage({ contacts, total, filter, tags, page, pages, ...shell }: ContactsProps) {
  const filtered = Boolean(filter.tag || filter.search);
  const query = (extra: Record<string, string> = {}) => {
    const params = new URLSearchParams(Object.entries({ tag: filter.tag, q: filter.search, ...extra }).filter(([, value]) => value)).toString();
    return params ? `?${params}` : "";
  };
  return (
    <Panel title={t("Contacts")} current="/contacts" {...shell}>
      <div class="heading">
        <h1>{t("Contacts")}</h1>
        {total > 0 && <a class="button quiet" href={`/contacts.csv${query()}`} download>{t("Export CSV")}</a>}
      </div>
      {(total > 0 || filtered) && (
        <form method="get" action="/contacts" class="sheet filter">
          <div class="field">
            <label for="q">{t("Username")}</label>
            <input id="q" name="q" type="search" value={filter.search} autocomplete="off" />
          </div>
          <div class="field">
            <label for="tag">{t("Tag")}</label>
            <select id="tag" name="tag">
              <option value="">{t("All tags")}</option>
              {tags.map(({ tag, total }) => <option value={tag} selected={tag === filter.tag}>{`${tag} (${num(total)})`}</option>)}
            </select>
          </div>
          <div class="actions">
            <button class="button">{t("Filter")}</button>
            {filtered && <a class="button quiet" href="/contacts">{t("Clear")}</a>}
          </div>
        </form>
      )}
      {contacts.length ? (
        <>
          <p>{t(total === 1 ? "{count} contact" : "{count} contacts", { count: num(total) })}</p>
          <ul class="contacts">
            {contacts.map((contact) => (
              <li>
                <a href={`/contacts/${encodeURIComponent(contact.personId)}`}>
                  <b>{who(contact)}</b>
                  <span class="hint">{contact.username ? "" : `ID ${contact.personId}`}</span>
                  <Tags tags={contact.tags} />
                  <span class="seen">{rich("Last time: {date}", { date: <Day at={contact.lastSeenAt} /> })}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <section class="empty">
          <h2>{t(filtered || total ? "No contacts match" : "No contacts yet")}</h2>
          {!filtered && !total && <p>{t("Everyone who writes one of your keywords shows up here.")}</p>}
        </section>
      )}
      {pages > 1 && (
        <nav class="actions" aria-label={t("Pages")}>
          {page > 1 && <a class="button quiet" href={`/contacts${query({ page: String(page - 1) })}`}>{t("Previous")}</a>}
          {page < pages && <a class="button quiet" href={`/contacts${query({ page: String(page + 1) })}`}>{t("Next")}</a>}
        </nav>
      )}
      <p class="hint">{t("A contact is removed after 12 months without writing a keyword or tapping a button. KeyReply never stores what people wrote.")}</p>
    </Panel>
  );
}

export function ContactPage({ contact, tags, error, typed, ...shell }: Shell & { contact: Contact; tags: { tag: string }[]; error?: Text; typed?: string }) {
  const path = `/contacts/${encodeURIComponent(contact.personId)}`;
  return (
    <Panel title={who(contact)} current="/contacts" {...shell}>
      <p><a href="/contacts">{t("All contacts")}</a></p>
      <h1>{who(contact)}</h1>
      <section class="sheet">
        <dl class="facts">
          <dt>{t("Instagram ID")}</dt><dd>{contact.personId}</dd>
          <dt>{t("First time")}</dt><dd><Day at={contact.firstSeenAt} /></dd>
          <dt>{t("Last time")}</dt><dd><Day at={contact.lastSeenAt} /></dd>
        </dl>
      </section>
      <section class="sheet">
        <h2>{t("Tags")}</h2>
        {contact.tags.length ? (
          <ul class="tags">
            {contact.tags.map((tag) => (
              <li>
                <form method="post" action={`${path}/untag`}>
                  <input type="hidden" name="tag" value={tag} />
                  <button class="tag remove" aria-label={t("Remove tag {tag}", { tag })}>{tag} <span aria-hidden="true">✕</span></button>
                </form>
              </li>
            ))}
          </ul>
        ) : <p class="hint">{t("No tags yet.")}</p>}
        <form method="post" action={`${path}/tags`} class="connect">
          <Field name="tags" label={t("Add tags")} hint={t("Separate several with commas.")} error={error}>
            <input id="tags" name="tags" value={typed} list="known-tags" required autocomplete="off" {...described("tags", error)} />
          </Field>
          <datalist id="known-tags">{tags.filter(({ tag }) => !contact.tags.includes(tag)).map(({ tag }) => <option value={tag} />)}</datalist>
          <button class="button">{t("Add")}</button>
        </form>
      </section>
      <section class="sheet">
        <details>
          <summary>{t("Delete this contact")}</summary>
          <p>{t("Deletes them and their tags, and removes their name from the activity. Messages still waiting for them are not sent. If they write a keyword again, they come back as a new contact. This cannot be undone.")}</p>
          <form method="post" action={`${path}/delete`}><button class="button danger">{t("Delete contact")}</button></form>
        </details>
      </section>
    </Panel>
  );
}

const Copy = ({ id, label, value }: { id: string; label: string; value: string }) => (
  <div class="field">
    <label for={id}>{label}</label>
    <div class="copy"><input id={id} readonly value={value} /><button type="button" class="button quiet" data-copy={id} data-copied={t("Copied")}>{t("Copy")}</button></div>
  </div>
);

type SetupProps = Shell & { origin: string; error?: Message; contactEmail?: string; verifyToken: string; lastEventAt: number; countsLinks: boolean };
export function SetupPage({ origin, error, contactEmail, verifyToken, lastEventAt, countsLinks, ...shell }: SetupProps) {
  const { account } = shell;
  const form = (
    <form method="post" action="/setup/connect" class="connect" autocomplete="off">
      <Field name="appSecret" label={t("App secret")} hint={t("From step 2.")}><input id="appSecret" name="appSecret" type="password" required autocomplete="off" {...described("appSecret")} /></Field>
      <Field name="token" label={t("Access token")} hint={t("From step 5. It starts with EA.")}><input id="token" name="token" type="password" required autocomplete="off" {...described("token")} /></Field>
      <Field name="contactEmail" label={t("Contact email")} hint={t("Shown on your privacy page, which Meta requires.")}><input id="contactEmail" name="contactEmail" type="email" required value={contactEmail} {...described("contactEmail")} /></Field>
      <button class="button">{t("Connect Instagram")}</button>
    </form>
  );
  return (
    <Panel title={t("Setup")} current="/setup" {...shell}>
      <h1>{t(account ? "Setup" : "Connect your Instagram")}</h1>
      {error && <p class="notice bad" role="alert">{t(error.text, error.vars)}</p>}
      {account && (
        <section class="sheet">
          <h2>{t("Connected as {account}", { account: `@${account}` })}</h2>
          {lastEventAt ? <p>{rich("Last news from Instagram: {time}.", { time: <When at={lastEventAt} /> })}</p> : (
            <>
              <p>{t("Instagram has not sent anything yet. If a test comment gets no answer, check these in order:")}</p>
              <ul>
                <li>{t("The Meta app is published.")}</li>
                <li>{t("Your Instagram account is public.")}</li>
                <li>{t("Your business account accepted the tester invite (step 4).")}</li>
                <li>{t("The comment came from a different account.")}</li>
              </ul>
            </>
          )}
          <a class="button" href="/rules/new">{t("Create a rule")}</a>
        </section>
      )}
      <section class="sheet" id="connect">
        <details open={!account || Boolean(error || shell.problem)}>
          <summary><h2>{t(account ? "Connect again" : "Create your Meta app")}</h2></summary>
          <p>{t("Instagram asks every reply tool to run on a Meta app. This one is yours, so nobody else can read your messages. You do not need App Review for an account you own.")}</p>
          <p><b>{t("Already created it?")}</b> {t("Go straight to step 5 and paste the app secret and the token.")}</p>
          <ol class="steps">
            <li>
              <h3>{t("Create the app")}</h3>
              <p>{rich("Open {link} and choose Create app. Pick the use case Manage messaging & content on Instagram, and link your business portfolio.", {
                link: <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">developers.facebook.com/apps</a>,
              })}</p>
              <details>
                <summary>{t("Or let your AI create it")}</summary>
                <p>{rich("Claude, ChatGPT, Cursor and others can do this step through Meta's official MCP server. Add this address to your AI ({guide}), sign in to Meta and send it the request below.", {
                  guide: <a href="https://developers.facebook.com/documentation/mcp/connect-an-mcp-client" target="_blank" rel="noreferrer">{t("how to add it")}</a>,
                })}</p>
                <Copy id="mcp" label={t("Address of Meta's server")} value="https://mcp.facebook.com/devtools" />
                <Copy id="mcp-request" label={t("Request for your AI")} value={t("Create a Meta app for me with Meta's MCP server. Use the business portfolio that has my Instagram account and add the use case INSTAGRAM_BUSINESS. Ask me for the name and the contact email, and wait for my yes before each change. At the end, give me the link to App settings, Basic. Never ask me for the app secret or a token.")} />
              </details>
            </li>
            <li>
              <h3>{t("Copy the app secret")}</h3>
              <p>{t("In App settings, Basic: paste this privacy address, save, and copy the app secret.")}</p>
              <Copy id="privacy" label={t("Privacy policy URL")} value={`${origin}/privacy`} />
            </li>
            <li>
              <h3>{t("Create the configuration")}</h3>
              <p>{t("In Use cases, Customize, API setup with Unified login: choose Create new configuration and keep the suggested values. If it asks for a redirect URL, use this one.")}</p>
              <Copy id="redirect" label={t("Redirect URL")} value={`${origin}/setup`} />
            </li>
            <li>
              <h3>{t("Add your Instagram account")}</h3>
              <p>{t("On the same page, under Generate access tokens, choose Add account and invite your business account. Then accept from that account on instagram.com: Settings, Website permissions, Apps and websites, Tester invites.")}</p>
            </li>
            <li>
              <h3>{t("Generate the token")}</h3>
              <p>{t("Choose Generate token. Meta shows it once, so paste it here right away.")}</p>
              {form}
            </li>
            <li>
              <h3>{t("Publish the app")}</h3>
              <p>{t("Once connected, choose Publish in the Meta app. Until then only people with a role on the app get answers.")}</p>
            </li>
          </ol>
          <details>
            <summary>{t("Set the webhook by hand")}</summary>
            <p>{t("KeyReply does this for you. Use these values only if connecting fails at that point, with the fields comments, live_comments and messages.")}</p>
            <Copy id="callback" label={t("Callback URL")} value={`${origin}/webhook`} />
            <Copy id="verify" label={t("Verify token")} value={verifyToken} />
          </details>
        </details>
      </section>
      {account && (
        <section class="sheet">
          <h2>{t("Count who opens your links")}</h2>
          <p>{t("Links in your buttons pass through this address first, so people may see it instead of yours. It starts with the next message sent.")}</p>
          <form method="post" action="/setup/links">
            <input type="hidden" name="on" value={countsLinks ? "" : "yes"} />
            <button class="button quiet">{t(countsLinks ? "Stop counting" : "Start counting")}</button>
          </form>
        </section>
      )}
      <LanguageLinks path="/setup" />
      <form method="post" action="/logout"><button class="button quiet">{t("Sign out")}</button></form>
      {account && (
        <section class="sheet">
          <details>
            <summary><h2>{t("Disconnect and erase")}</h2></summary>
            <p>{t("Deletes the connection, all rules, contacts and activity from your database. This cannot be undone.")}</p>
            <form method="post" action="/setup/erase">
              <label class="check"><input type="checkbox" name="confirm" value="yes" required />{t("Erase everything")}</label>
              <button class="button danger">{t("Disconnect and erase")}</button>
            </form>
          </details>
        </section>
      )}
    </Panel>
  );
}

// Texts the editor needs in the browser, where the dictionary is not loaded.
const EDITOR_TEXTS = [
  "1 hour", "{count} hours", "{count} sent", "{count} tapped", "A button goes nowhere. Connect it or remove it.", "Add button", "Add step", "After", "Also reply in public",
  "Any post", "Button", "Button text", "Close", "Comments", "Connect the first message.", "Connected", "Continues the flow", "Delete step", "Direct messages", "Done", "Empty message", "End",
  "How it would look", "How long", "Last 30 days", "Instagram only allows messages within 24 hours of their last reply.", "Link", "Loose step: connect it or delete it.",
  "May not arrive: first the person has to tap a button.", "Message", "Messages sent", "New flow", "No caption", "Not delivered", "Opened a link", "Opened the link: {count}", "Opens a link", "People", "People: {count}", "Remove button", "Remove connection", "Send a message", "Sent! Check your messages.",
  "Separate keywords with commas. Capitals and accents do not matter. Use * to answer everything.", "Story replies", "Tapped a button", "That would go around forever.",
  "The flow was not saved. Fix the steps marked in red.", "The link must start with https://", "Then", "Wait", "When someone writes", "When tapped", "When they write", "Where", "Which post",
  "Write the button text.", "Write the message.",
  "Check if they follow you", "Condition", "Connect both Yes and No.", "Does not follow", "Follows", "Follows you?", "Instagram cannot tell yet: without a button before this, they take No.",
  "Instagram only says if someone follows you after they have written to you or tapped a button. If it does not say, they take the No path. After a comment, ask with a button first.", "No", "Yes",
] satisfies Text[];

type FlowPageProps = { rule: Partial<RuleInput> & { flow: Flow }; id?: number; media: Media; counts: Record<string, number>; numbers: RuleNumbers; arrange: boolean; unsaved: boolean; error?: Text };
export function FlowPage({ rule, id, media, counts, numbers, arrange, unsaved, error }: FlowPageProps) {
  const known = !rule.mediaId || media.some((item) => item.id === rule.mediaId);
  const data = {
    rule: { keywords: rule.keywords?.join(", ") ?? "", triggers: rule.triggers ?? ["comment"], publicReply: rule.publicReply ?? "", mediaId: rule.mediaId ?? "" },
    flow: rule.flow, counts, numbers, arrange, unsaved, error,
    media: [...(known ? [] : [{ id: rule.mediaId, caption: t("The post chosen before") }]), ...media.map(({ id, caption }) => ({ id, caption }))],
    texts: Object.fromEntries([...EDITOR_TEXTS, ...(error ? [error] : [])].map((text) => [text, template(useContext(PageLanguage), text)])),
  };
  return (
    <Document title={t(id ? "Edit flow" : "New flow")} head={<><link rel="stylesheet" href="/flow.css" /><script type="module" src="/flow.js"></script></>}>
      <main class="flow-app">
        <form method="post" action={id ? `/rules/${id}` : "/rules"} class="flow-top" id="flow-form">
          <a class="back" href="/" aria-label={t("Back to rules")}>✕</a>
          <h1 id="title">{t(id ? "Edit flow" : "New flow")}</h1>
          <button type="button" class="button quiet" id="try">{t("Try it")}</button>
          <button class="button">{t("Save flow")}</button>
        </form>
        <div class="stage" id="stage">
          <noscript><p class="notice bad">{t("The flow editor needs JavaScript. Turn it on in your browser.")}</p></noscript>
          <div class="world" id="world"><svg class="wires" id="wires" aria-hidden="true"></svg></div>
          <div class="tools">
            <button type="button" class="button quiet" id="zoom-in" aria-label={t("Zoom in")}>+</button>
            <button type="button" class="button quiet" id="zoom-out" aria-label={t("Zoom out")}>−</button>
            <button type="button" class="button quiet" id="fit" aria-label={t("See everything")}>⤢</button>
            <button type="button" class="button quiet" id="tidy" aria-label={t("Tidy up")}>≣</button>
          </div>
        </div>
        <aside class="side" id="panel" hidden></aside>
      </main>
      <script type="application/json" id="flow-data">{raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
    </Document>
  );
}

// Yellow means "the account speaks", so the sign-in page is the first thing it says.
const Gate = ({ title, greeting, error, path, children }: { title: Text; greeting: Text; error?: Text; path: string; children: Child }) => (
  <Document title={t(title)}>
    <main class="gate">
      <p class="logo"><img src="/icon.svg" alt="" width="28" height="28" />KeyReply</p>
      <div class="bubble ours"><p>{t(greeting)}</p></div>
      <section class="sheet">
        <h1>{t(title)}</h1>
        {error && <p class="notice bad" role="alert">{t(error)}</p>}
        {children}
      </section>
      <LanguageLinks path={path} />
    </main>
  </Document>
);

export const LoginPage = ({ next, email, error }: { next: string; email?: string; error?: Text }) => (
  <Gate title="Sign in" greeting="Welcome back." error={error} path="/login">
    <form method="post" action="/login" class="connect">
      <input type="hidden" name="next" value={next} />
      <Field name="email" label={t("Email")}><input id="email" name="email" type="email" required autocomplete="username" value={email} autofocus={!email} /></Field>
      <Field name="password" label={t("Password")}><input id="password" name="password" type="password" required autocomplete="current-password" autofocus={Boolean(email)} /></Field>
      <button class="button">{t("Sign in")}</button>
    </form>
    <p><a href="/welcome">{t("I forgot my password")}</a></p>
  </Gate>
);

export const ClaimPage = ({ exists, email, error }: { exists: boolean; email?: string; error?: Text }) => (
  <Gate title={exists ? "Reset your password" : "Create your account"} greeting={exists ? "Prove it is you, and choose a new password." : "Hi! Create your account and let's connect Instagram."} error={error} path="/welcome">
    <form method="post" action="/welcome" class="connect">
      <Field name="code" label={t("Admin password from Cloudflare")} hint={t("The ADMIN_PASSWORD you chose when deploying. If you lost it, set a new one in Cloudflare: this Worker, Settings, Variables and Secrets.")}>
        <input id="code" name="code" type="password" required autocomplete="off" {...described("code")} />
      </Field>
      <Field name="email" label={t("Your email")} hint={t("To sign in from now on. KeyReply does not send email.")}><input id="email" name="email" type="email" required autocomplete="username" value={email} {...described("email")} /></Field>
      <Field name="password" label={t("New password")} hint={t("At least 12 characters.")}><input id="password" name="password" type="password" required minlength={12} maxlength={128} autocomplete="new-password" {...described("password")} /></Field>
      <button class="button">{t(exists ? "Save and sign in" : "Create account")}</button>
    </form>
    {exists && <p class="hint">{t("This signs out every other device.")} <a href="/login">{t("Back to sign in")}</a></p>}
  </Gate>
);

export const NotReadyPage = () => (
  <Document title={t("Finish in Cloudflare")}>
    <main class="plain">
      <h1>{t("Two secrets are missing")}</h1>
      <p>{t("In the Cloudflare dashboard open this Worker, then Settings, Variables and Secrets. Add both as type Secret:")}</p>
      <ul>
        <li><code>ADMIN_PASSWORD</code>: {t("at least 12 characters. You will need it once, to create your account.")}</li>
        <li><code>ENCRYPTION_KEY</code>: {t("at least 32 random characters. It protects your Instagram token.")}</li>
      </ul>
      <p>{t("Save, then reload this page.")}</p>
    </main>
  </Document>
);

export function LegalPage({ page, account, email }: { page: "privacy" | "terms" | "data-deletion"; account?: string; email?: string }) {
  const owner = account ? `@${account}` : t("the owner of this account");
  const contact = email ? <a href={`mailto:${email}`}>{email}</a> : t("a message to the Instagram account");
  const content = {
    privacy: ["Privacy policy", (
      <>
        <p>{t("{owner} uses this service to answer Instagram comments, messages and story replies that contain certain keywords.", { owner })}</p>
        <h2>{t("What it keeps")}</h2>
        <p>{t("When a keyword matches, it stores your Instagram user ID, your username if Instagram provides it, the comment ID, the time and whether the reply was sent. It does not store what you wrote. Some replies depend on whether you follow the account, which is then asked to Instagram. The record of each reply is deleted after 30 days. Your user ID, username, the dates you first and last wrote a keyword or tapped a button, and any tags the owner adds are kept as a contact until 12 months pass without you doing either.")}</p>
        <p>{t("It may also store when you first opened a link it sent you.")}</p>
        <h2>{t("Who can see it")}</h2>
        <p>{t("Only {owner}. The data stays in their Cloudflare account. It is not sold, shared or used for advertising. Replies are sent through Meta's official API.", { owner })}</p>
        <h2>{t("Your data")}</h2>
        <p>{rich("To see or delete your data, write to {contact}.", { contact })}</p>
      </>
    )],
    terms: ["Terms of service", (
      <>
        <p>{t("{owner} runs this service to send automatic replies to people who write a keyword first. Replies can be late or fail when Instagram limits them.", { owner })}</p>
        <p>{rich("To stop getting replies, do not use the keywords, or block the account on Instagram. Questions: {contact}.", { contact })}</p>
      </>
    )],
    "data-deletion": ["Data deletion", (
      <>
        <p>{rich("The record of each reply is deleted on its own after 30 days, and your contact after 12 months without writing a keyword or tapping a button. To have yours deleted sooner, write to {contact} and include your Instagram username.", { contact })}</p>
      </>
    )],
  }[page] as [Text, Child];
  return <Document title={t(content[0])}><main class="plain"><h1>{t(content[0])}</h1>{content[1]}<LanguageLinks path={`/${page}`} /></main></Document>;
}
