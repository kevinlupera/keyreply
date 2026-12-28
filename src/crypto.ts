const encoder = new TextEncoder();
const sha256 = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

const aesKey = async (secret: string, usage: "encrypt" | "decrypt") =>
  crypto.subtle.importKey("raw", await sha256(secret), "AES-GCM", false, [usage]);

export async function encrypt(secret: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret, "encrypt"), encoder.encode(text));
  return [iv, new Uint8Array(sealed)].map((bytes) => btoa(String.fromCharCode(...bytes))).join(".");
}

export async function decrypt(secret: string, sealed: string): Promise<string> {
  const [iv, data] = sealed.split(".").map((part) => Uint8Array.from(atob(part), (char) => char.charCodeAt(0)));
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await aesKey(secret, "decrypt"), data));
}

// Compares digests, so timing says nothing about where two values differ.
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([sha256(a), sha256(b)]);
  return left.reduce((diff, byte, index) => diff | (byte ^ right[index]), 0) === 0;
}

// Meta signs the raw body with the app secret: "X-Hub-Signature-256: sha256=<hex>".
export async function validSignature(appSecret: string, body: string, header: string | undefined): Promise<boolean> {
  const hex = header?.match(/^sha256=([0-9a-f]{64})$/i)?.[1];
  if (!hex) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16)), encoder.encode(body));
}

const linkKey = async (secret: string) => crypto.subtle.importKey("raw", await sha256(`links:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
export async function signLink(secret: string, sendId: number, url: string): Promise<string> {
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await linkKey(secret), encoder.encode(`${sendId} ${url}`)));
  return [...signature.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export const validLink = async (secret: string, sendId: number, url: string, signature: string) => safeEqual(signature, await signLink(secret, sendId, url));
