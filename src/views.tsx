import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { type Stats, words } from "./stats";
import type { Rule, RuleErrors, RuleInput, Trigger } from "./rules";

const PLACES: Record<Trigger, string> = { comment: "Comments", message: "Direct messages", story: "Story replies" };

function Document({ title, children }: { title: string; children: Child }) {
  return (
    <>
      {raw("<!doctype html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{`${title} | KeyReply`}</title>
          <link rel="icon" href="/icon.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/style.css" />
          <script src="/app.js" defer></script>
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}

type Shell = { account?: string; problem?: string | null };
function Panel({ title, current, account, problem, children }: Shell & { title: string; current: string; children: Child }) {
  const link = (href: string, label: string) => <a href={href} aria-current={current === href ? "page" : undefined}>{label}</a>;
  return (
    <Document title={title}>
      <header class="top">
        <a class="logo" href="/"><img src="/icon.svg" alt="" width="28" height="28" />KeyReply</a>
        <nav aria-label="Main">{link("/", "Rules")}{link("/activity", "Activity")}{link("/setup", "Setup")}</nav>
        <div class="account">
          <p>{account ? `@${account}` : "Not connected"}</p>
          <form method="post" action="/logout"><button class="link">Sign out</button></form>
        </div>
      </header>
      <main>
        {problem && <p class="notice bad" role="alert">{problem} Replies are stopped. <a href="/setup">Connect again</a></p>}
        {children}
      </main>
    </Document>
  );
}

const Reply = ({ rule }: { rule: Partial<RuleInput> }) => (
  <div class="bubble ours">
    <p data-preview="message">{rule.message || "Your message"}</p>
    <span class="bubble-button" data-preview="buttonTitle" hidden={!rule.buttonTitle}>{rule.buttonTitle}</span>
  </div>
);

export function RulesPage({ rules, sent, ...shell }: Shell & { rules: Rule[]; sent: Map<number, number> }) {
  return (
    <Panel title="Rules" current="/" {...shell}>
      <div class="heading">
        <h1>Rules</h1>
        <a class="button" href="/rules/new">New rule</a>
      </div>
      {!rules.length && (
        <section class="empty">
          <div class="exchange">
            <div class="bubble theirs">guide</div>
            <div class="bubble ours"><p>Here is your guide.</p><span class="bubble-button">Open guide</span></div>
          </div>
          <h2>Answer your first keyword</h2>
          <p>Pick a word people can comment or send you, and write what they get back.</p>
          <a class="button" href="/rules/new">Create a rule</a>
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
                {rule.triggers.map((trigger, index) => (index ? PLACES[trigger].toLowerCase() : PLACES[trigger])).join(", ")}
                {rule.mediaId ? ", on one post" : ""}
                {rule.publicReply ? ", with a public reply" : ""}.{" "}
                {sent.get(rule.id) ?? 0} sent in the last 30 days.
              </p>
              <div class="actions">
                <a class="button quiet" href={`/rules/${rule.id}`} aria-label={`Edit rule ${rule.keywords.join(", ")}`}>Edit</a>
                <form method="post" action={`/rules/${rule.id}/toggle`}>
                  <button class="button quiet" aria-label={`Turn ${rule.enabled ? "off" : "on"} rule ${rule.keywords.join(", ")}`}>{rule.enabled ? "Turn off" : "Turn on"}</button>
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
      {error && <p class="error" id={`${name}-error`}>{error}</p>}
    </div>
  );
}
const described = (name: string, error?: string) => ({ "aria-describedby": `${name}-hint${error ? ` ${name}-error` : ""}`, "aria-invalid": error ? ("true" as const) : undefined });

type Media = { id: string; caption: string; image: string | null }[];
export function RuleForm({ rule, id, errors, media, ...shell }: Shell & { rule: Partial<RuleInput>; id?: number; errors: RuleErrors; media: Media }) {
  const posts = rule.mediaId && !media.some((item) => item.id === rule.mediaId) ? [{ id: rule.mediaId, caption: "The post chosen before", image: null }, ...media] : media;
  return (
    <Panel title={id ? "Edit rule" : "New rule"} current="/rules" {...shell}>
      <h1>{id ? "Edit rule" : "New rule"}</h1>
      {Object.keys(errors).length > 0 && <p class="notice bad" role="alert">The rule was not saved. Fix the fields marked below.</p>}
      <div class="editor">
        <form method="post" action={id ? `/rules/${id}` : "/rules"} class="sheet" data-rule-form>
          <Field name="keywords" label="When someone writes" hint="Separate keywords with commas. Capitals and accents do not matter. Use * to answer everything." error={errors.keywords}>
            <input id="keywords" name="keywords" value={rule.keywords?.join(", ")} required autocomplete="off" placeholder="guide, info" {...described("keywords", errors.keywords)} />
          </Field>
          <fieldset aria-describedby={errors.triggers ? "triggers-error" : undefined}>
            <legend>Where</legend>
            {(Object.keys(PLACES) as Trigger[]).map((trigger) => (
              <label class="check"><input type="checkbox" name="triggers" value={trigger} checked={rule.triggers?.includes(trigger)} />{PLACES[trigger]}</label>
            ))}
            {errors.triggers && <p class="error" id="triggers-error">{errors.triggers}</p>}
          </fieldset>
          <Field name="message" label="Send them this message" error={errors.message}>
            <textarea id="message" name="message" rows={4} maxlength={640} required {...(errors.message ? { "aria-invalid": "true" as const, "aria-describedby": "message-error" } : {})}>{rule.message}</textarea>
          </Field>
          <div class="pair">
            <Field name="buttonTitle" label="Button text" hint="Optional, up to 20 characters." error={errors.buttonTitle}>
              <input id="buttonTitle" name="buttonTitle" value={rule.buttonTitle ?? ""} maxlength={20} {...described("buttonTitle", errors.buttonTitle)} />
            </Field>
            <Field name="buttonUrl" label="Button link" hint="Starts with https://" error={errors.buttonUrl}>
              <input id="buttonUrl" name="buttonUrl" type="url" value={rule.buttonUrl ?? ""} {...described("buttonUrl", errors.buttonUrl)} />
            </Field>
          </div>
          <section data-comment-only>
            <h2>For comments</h2>
            <Field name="publicReply" label="Also reply in public" hint="Optional. Posted under the comment once the message is sent." error={errors.publicReply}>
              <input id="publicReply" name="publicReply" value={rule.publicReply ?? ""} maxlength={300} placeholder="Sent! Check your messages." {...described("publicReply", errors.publicReply)} />
            </Field>
            <fieldset>
              <legend>Which post</legend>
              <label class="check"><input type="radio" name="mediaId" value="" checked={!rule.mediaId} />Any post</label>
              {!media.length && <p class="hint">Your posts did not load. Reload the page to choose one.</p>}
              {posts.length > 0 && (
                <div class="posts">
                  {posts.map((item) => (
                    <label class="post">
                      <input type="radio" name="mediaId" value={item.id} checked={rule.mediaId === item.id} />
                      {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span class="no-image"></span>}
                      <span class="caption">{item.caption.slice(0, 60) || "No caption"}</span>
                    </label>
                  ))}
                </div>
              )}
              {errors.mediaId && <p class="error">{errors.mediaId}</p>}
            </fieldset>
          </section>
          <div class="actions">
            <button class="button">Save rule</button>
            <a class="button quiet" href="/">Cancel</a>
          </div>
        </form>
        <aside class="preview" aria-label="Preview">
          <div class="bubble theirs" data-preview="keywords">{rule.keywords?.[0] ?? "guide"}</div>
          <Reply rule={rule} />
        </aside>
      </div>
      {id && (
        <section class="sheet after">
          <h2>Reset history</h2>
          <p>Each person gets a comment reply once a day per rule. Reset it to test again with the same account.</p>
          <form method="post" action={`/rules/${id}/reset`}><button class="button quiet">Reset history</button></form>
          <h2>Delete rule</h2>
          <details>
            <summary>Delete this rule</summary>
            <p>People who write these keywords will stop getting an answer. This cannot be undone.</p>
            <form method="post" action={`/rules/${id}/delete`}><button class="button danger">Delete rule</button></form>
          </details>
        </section>
      )}
    </Panel>
  );
}

const STATUS: Record<string, string> = { queued: "Sending", sending: "Sending", waiting: "Waiting", sent: "Sent", unknown: "Not confirmed", failed: "Failed" };
const KIND: Record<string, string> = { comment: "commented", live: "commented on your live", message: "sent a message", story: "replied to a story" };

const When = ({ at }: { at: number }) => {
  const iso = new Date(at).toISOString();
  return <time datetime={iso}>{iso.slice(0, 16).replace("T", " ")} UTC</time>;
};

const dayName = (day: string) => new Date(`${day}T00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const count = (total: number) => `${total.toLocaleString("en-US")} ${total === 1 ? "reply" : "replies"}`;

// Sizes go in SVG attributes, because the page's security policy blocks inline styles.
function Days({ days }: { days: Stats["days"] }) {
  const max = Math.max(...days.map((day) => day.sent), 1);
  const best = days.reduce((top, day) => (day.sent > top.sent ? day : top));
  const step = 100 / days.length;
  return (
    <figure class="sheet chart">
      <figcaption><h2>Replies sent per day</h2></figcaption>
      <div class="plot">
        <span class="max">{max.toLocaleString("en-US")}</span>
        <svg width="100%" height="160" role="img" aria-label={`Replies sent per day over 30 days. The best day was ${dayName(best.day)}, with ${best.sent}.`}>
          {days.map(({ day, sent }, index) => (
            <g data-tip={`${dayName(day)}: ${count(sent)}`}>
              <rect class="hit" x={`${index * step}%`} width={`${step}%`} height="100%" />
              {sent > 0 && <rect class="bar" x={`${(index + 0.12) * step}%`} width={`${step * 0.76}%`} y={`${100 - Math.max((sent / max) * 100, 2)}%`} height="110%" rx="4" />}
            </g>
          ))}
        </svg>
        <div class="ends"><span>{dayName(days[0].day)}</span><span>Today</span></div>
      </div>
      <details>
        <summary>See the numbers</summary>
        <table>
          <thead><tr><th scope="col">Day</th><th scope="col">Replies sent</th></tr></thead>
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
            <span class="bar-label">{label}</span><span class="value">{sent.toLocaleString("en-US")}</span>
            <svg width="100%" height="12" aria-hidden="true"><rect class="bar" width={`${(sent / max) * 100}%`} height="12" rx="4" /></svg>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Overview({ stats }: { stats: Stats }) {
  const { sent = 0, waiting = 0, unknown = 0, failed = 0 } = stats.statuses;
  const others = [waiting && `${waiting} waiting`, unknown && `${unknown} not confirmed`, failed && `${failed} failed`].filter(Boolean);
  return (
    <>
      <p class="total"><b>{sent.toLocaleString("en-US")}</b> {sent === 1 ? "reply" : "replies"} sent in the last 30 days{others.length ? `, ${others.join(", ")}` : ""}</p>
      {sent > 0 && (
        <>
          <Days days={stats.days} />
          <div class="charts"><Bars title="By rule" rows={stats.rules} /><Bars title="Where people wrote" rows={stats.places} /></div>
        </>
      )}
    </>
  );
}

export function ActivityPage({ sends, stats, ...shell }: Shell & { sends: Record<string, any>[]; stats: Stats }) {
  return (
    <Panel title="Activity" current="/activity" {...shell}>
      <h1>Activity</h1>
      {sends.length > 0 && <Overview stats={stats} />}
      {sends.length > 0 && <h2>Latest replies</h2>}
      {sends.length ? (
        <ul class="activity">
          {sends.map((send) => (
            <li>
              <span class={`status ${send.status}`}>{STATUS[send.status]}</span>
              <div>
                <p>
                  <b>{send.username ? `@${send.username}` : "Someone"}</b> {KIND[send.kind]}
                  {send.keywords ? `. Rule: ${JSON.parse(send.keywords).join(", ")}` : ". Deleted rule"}
                </p>
                {send.reason && <p class="hint">{send.reason}</p>}
                {send.public_reply === "failed" && <p class="hint">The message was sent, but the public reply was not posted.</p>}
              </div>
              <When at={send.created_at} />
            </li>
          ))}
        </ul>
      ) : (
        <section class="empty">
          <h2>Nothing yet</h2>
          <p>Write one of your keywords from another Instagram account. It shows up here within seconds.</p>
        </section>
      )}
      <p class="hint">The last 100 replies. KeyReply keeps 30 days and never stores what people wrote.</p>
    </Panel>
  );
}

const Copy = ({ id, label, value }: { id: string; label: string; value: string }) => (
  <div class="field">
    <label for={id}>{label}</label>
    <div class="copy"><input id={id} readonly value={value} /><button type="button" class="button quiet" data-copy={id}>Copy</button></div>
  </div>
);

type SetupProps = Shell & { origin: string; error?: string; contactEmail?: string; verifyToken: string; lastEventAt: number };
export function SetupPage({ origin, error, contactEmail, verifyToken, lastEventAt, ...shell }: SetupProps) {
  const { account } = shell;
  const form = (
    <form method="post" action="/setup/connect" class="connect" autocomplete="off">
      <Field name="appSecret" label="App secret" hint="From step 2."><input id="appSecret" name="appSecret" type="password" required autocomplete="off" {...described("appSecret")} /></Field>
      <Field name="token" label="Access token" hint="From step 5. It starts with EA."><input id="token" name="token" type="password" required autocomplete="off" {...described("token")} /></Field>
      <Field name="contactEmail" label="Contact email" hint="Shown on your privacy page, which Meta requires."><input id="contactEmail" name="contactEmail" type="email" required value={contactEmail} {...described("contactEmail")} /></Field>
      <button class="button">Connect Instagram</button>
    </form>
  );
  return (
    <Panel title="Setup" current="/setup" {...shell}>
      <h1>{account ? "Setup" : "Connect your Instagram"}</h1>
      {error && <p class="notice bad" role="alert">{error}</p>}
      {account && (
        <section class="sheet">
          <h2>{`Connected as @${account}`}</h2>
          {lastEventAt ? <p>Last news from Instagram: <When at={lastEventAt} />.</p> : (
            <>
              <p>Instagram has not sent anything yet. If a test comment gets no answer, check these in order:</p>
              <ul>
                <li>The Meta app is published.</li>
                <li>Your Instagram account is public.</li>
                <li>Your business account accepted the tester invite (step 4).</li>
                <li>The comment came from a different account.</li>
              </ul>
            </>
          )}
          <a class="button" href="/rules/new">Create a rule</a>
        </section>
      )}
      <section class="sheet">
        <details open={!account || Boolean(error)}>
          <summary><h2>{account ? "Connect again" : "Create your Meta app"}</h2></summary>
          <p>Instagram asks every reply tool to run on a Meta app. This one is yours, so nobody else can read your messages. You do not need App Review for an account you own.</p>
          <p><b>Already created it?</b> Go straight to step 5 and paste the app secret and the token.</p>
          <ol class="steps">
            <li>
              <h3>Create the app</h3>
              <p>Open <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> and choose Create app. Pick the use case Manage messaging &amp; content on Instagram, and link your business portfolio.</p>
            </li>
            <li>
              <h3>Copy the app secret</h3>
              <p>In App settings, Basic: paste this privacy address, save, and copy the app secret.</p>
              <Copy id="privacy" label="Privacy policy URL" value={`${origin}/privacy`} />
            </li>
            <li>
              <h3>Create the configuration</h3>
              <p>In Use cases, Customize, API setup with Unified login: choose Create new configuration and keep the suggested values. If it asks for a redirect URL, use this one.</p>
              <Copy id="redirect" label="Redirect URL" value={`${origin}/setup`} />
            </li>
            <li>
              <h3>Add your Instagram account</h3>
              <p>On the same page, under Generate access tokens, choose Add account and invite your business account. Then accept from that account on instagram.com: Settings, Website permissions, Apps and websites, Tester invites.</p>
            </li>
            <li>
              <h3>Generate the token</h3>
              <p>Choose Generate token. Meta shows it once, so paste it here right away.</p>
              {form}
            </li>
            <li>
              <h3>Publish the app</h3>
              <p>Once connected, choose Publish in the Meta app. Until then only people with a role on the app get answers.</p>
            </li>
          </ol>
          <details>
            <summary>Set the webhook by hand</summary>
            <p>KeyReply does this for you. Use these values only if connecting fails at that point, with the fields comments, live_comments and messages.</p>
            <Copy id="callback" label="Callback URL" value={`${origin}/webhook`} />
            <Copy id="verify" label="Verify token" value={verifyToken} />
          </details>
        </details>
      </section>
      {account && (
        <section class="sheet">
          <details>
            <summary><h2>Disconnect and erase</h2></summary>
            <p>Deletes the connection, all rules and all activity from your database. This cannot be undone.</p>
            <form method="post" action="/setup/erase">
              <label class="check"><input type="checkbox" name="confirm" value="yes" required />Erase everything</label>
              <button class="button danger">Disconnect and erase</button>
            </form>
          </details>
        </section>
      )}
    </Panel>
  );
}

// Yellow means "the account speaks", so the sign-in page is the first thing it says.
const Gate = ({ title, greeting, error, children }: { title: string; greeting: string; error?: string; children: Child }) => (
  <Document title={title}>
    <main class="gate">
      <p class="logo"><img src="/icon.svg" alt="" width="28" height="28" />KeyReply</p>
      <div class="bubble ours"><p>{greeting}</p></div>
      <section class="sheet">
        <h1>{title}</h1>
        {error && <p class="notice bad" role="alert">{error}</p>}
        {children}
      </section>
    </main>
  </Document>
);

export const LoginPage = ({ next, email, error }: { next: string; email?: string; error?: string }) => (
  <Gate title="Sign in" greeting="Welcome back." error={error}>
    <form method="post" action="/login" class="connect">
      <input type="hidden" name="next" value={next} />
      <Field name="email" label="Email"><input id="email" name="email" type="email" required autocomplete="username" value={email} autofocus={!email} /></Field>
      <Field name="password" label="Password"><input id="password" name="password" type="password" required autocomplete="current-password" autofocus={Boolean(email)} /></Field>
      <button class="button">Sign in</button>
    </form>
    <p><a href="/welcome">I forgot my password</a></p>
  </Gate>
);

export const ClaimPage = ({ exists, email, error }: { exists: boolean; email?: string; error?: string }) => (
  <Gate title={exists ? "Reset your password" : "Create your account"} greeting={exists ? "Prove it is you, and choose a new password." : "Hi! Create your account and let's connect Instagram."} error={error}>
    <form method="post" action="/welcome" class="connect">
      <Field name="code" label="Admin password from Cloudflare" hint="The ADMIN_PASSWORD you chose when deploying. If you lost it, set a new one in Cloudflare: this Worker, Settings, Variables and Secrets.">
        <input id="code" name="code" type="password" required autocomplete="off" {...described("code")} />
      </Field>
      <Field name="email" label="Your email" hint="To sign in from now on. KeyReply does not send email."><input id="email" name="email" type="email" required autocomplete="username" value={email} {...described("email")} /></Field>
      <Field name="password" label="New password" hint="At least 12 characters."><input id="password" name="password" type="password" required minlength={12} maxlength={128} autocomplete="new-password" {...described("password")} /></Field>
      <button class="button">{exists ? "Save and sign in" : "Create account"}</button>
    </form>
    {exists && <p class="hint">This signs out every other device. <a href="/login">Back to sign in</a></p>}
  </Gate>
);

export const NotReadyPage = () => (
  <Document title="Finish in Cloudflare">
    <main class="plain">
      <h1>Two secrets are missing</h1>
      <p>In the Cloudflare dashboard open this Worker, then Settings, Variables and Secrets. Add both as type Secret:</p>
      <ul>
        <li><code>ADMIN_PASSWORD</code>: at least 12 characters. You will need it once, to create your account.</li>
        <li><code>ENCRYPTION_KEY</code>: at least 32 random characters. It protects your Instagram token.</li>
      </ul>
      <p>Save, then reload this page.</p>
    </main>
  </Document>
);

export function LegalPage({ page, account, email }: { page: "privacy" | "terms" | "data-deletion"; account?: string; email?: string }) {
  const owner = account ? `@${account}` : "the owner of this account";
  const contact = email ? <a href={`mailto:${email}`}>{email}</a> : "a message to the Instagram account";
  const content = {
    privacy: ["Privacy policy", (
      <>
        <p>{owner} uses this service to answer Instagram comments, messages and story replies that contain certain keywords.</p>
        <h2>What it keeps</h2>
        <p>When a keyword matches, it stores your Instagram user ID, your username if Instagram provides it, the comment ID, the time and whether the reply was sent. It does not store what you wrote. Records are deleted after 30 days.</p>
        <h2>Who can see it</h2>
        <p>Only {owner}. The data stays in their Cloudflare account. It is not sold, shared or used for advertising. Replies are sent through Meta's official API.</p>
        <h2>Your data</h2>
        <p>To see or delete your data, write to {contact}.</p>
      </>
    )],
    terms: ["Terms of service", (
      <>
        <p>{owner} runs this service to send automatic replies to people who write a keyword first. Replies can be late or fail when Instagram limits them.</p>
        <p>To stop getting replies, do not use the keywords, or block the account on Instagram. Questions: {contact}.</p>
      </>
    )],
    "data-deletion": ["Data deletion", (
      <>
        <p>Records are deleted on their own after 30 days. To have yours deleted sooner, write to {contact} and include your Instagram username.</p>
      </>
    )],
  }[page] as [string, Child];
  return <Document title={content[0]}><main class="plain"><h1>{content[0]}</h1>{content[1]}</main></Document>;
}
