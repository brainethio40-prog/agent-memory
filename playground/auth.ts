import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { IncomingMessage, ServerResponse } from "node:http";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
};

type UserRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  google_id: string | null;
};

const COOKIE = "mahder";
const DAY = 60 * 60 * 24;

export class AuthStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT,
        google_id TEXT UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
  }

  googleEnabled(): boolean {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }

  publicOrigin(req: IncomingMessage): string {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
    const host = req.headers.host ?? "127.0.0.1:5178";
    const proto = (req.headers["x-forwarded-proto"] as string) || "http";
    return `${proto}://${host}`;
  }

  async register(email: string, password: string, name: string): Promise<AuthUser> {
    const cleanEmail = normalizeEmail(email);
    const cleanName = name.trim().slice(0, 80);
    if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("Enter a valid email.");
    if (password.length < 8) throw new Error("Password must be at least 8 characters.");
    if (!cleanName) throw new Error("Enter your name.");
    const existing = this.db.prepare("SELECT id FROM users WHERE email = ?").get(cleanEmail);
    if (existing) throw new Error("An account with this email already exists.");
    const id = crypto.randomUUID();
    this.db
      .prepare(
        "INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(id, cleanEmail, cleanName, hashPassword(password), new Date().toISOString());
    return { id, email: cleanEmail, name: cleanName };
  }

  async login(email: string, password: string): Promise<AuthUser> {
    const row = this.db
      .prepare("SELECT id, email, name, password_hash, google_id FROM users WHERE email = ?")
      .get(normalizeEmail(email)) as UserRow | undefined;
    if (!row?.password_hash || !verifyPassword(password, row.password_hash)) {
      throw new Error("Email or password is incorrect.");
    }
    return { id: row.id, email: row.email, name: row.name };
  }

  async upsertGoogle(profile: { email: string; name: string; googleId: string }): Promise<AuthUser> {
    const email = normalizeEmail(profile.email);
    const byGoogle = this.db
      .prepare("SELECT id, email, name FROM users WHERE google_id = ?")
      .get(profile.googleId) as AuthUser | undefined;
    if (byGoogle) return byGoogle;
    const byEmail = this.db
      .prepare("SELECT id, email, name FROM users WHERE email = ?")
      .get(email) as AuthUser | undefined;
    if (byEmail) {
      this.db.prepare("UPDATE users SET google_id = ? WHERE id = ?").run(profile.googleId, byEmail.id);
      return byEmail;
    }
    const id = crypto.randomUUID();
    const name = profile.name.trim().slice(0, 80) || email.split("@")[0] || "there";
    this.db
      .prepare(
        "INSERT INTO users (id, email, name, google_id, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(id, email, name, profile.googleId, new Date().toISOString());
    return { id, email, name };
  }

  createSession(userId: string, res: ServerResponse, secure: boolean): void {
    const id = randomBytes(24).toString("hex");
    const expires = Math.floor(Date.now() / 1000) + 14 * DAY;
    this.db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(id, userId, expires);
    const parts = [
      `${COOKIE}=${id}`,
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      `Max-Age=${14 * DAY}`,
    ];
    if (secure) parts.push("Secure");
    res.setHeader("Set-Cookie", parts.join("; "));
  }

  clearSession(req: IncomingMessage, res: ServerResponse): void {
    const id = readCookie(req, COOKIE);
    if (id) this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
  }

  userFromRequest(req: IncomingMessage): AuthUser | null {
    const sid = readCookie(req, COOKIE);
    if (!sid) return null;
    const now = Math.floor(Date.now() / 1000);
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.name
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.expires_at > ?`,
      )
      .get(sid, now) as AuthUser | undefined;
    return row ?? null;
  }

  googleAuthUrl(req: IncomingMessage, state: string): string {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      redirect_uri: `${this.publicOrigin(req)}/auth/google/callback`,
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async googleProfile(req: IncomingMessage, code: string): Promise<{ email: string; name: string; googleId: string }> {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        redirect_uri: `${this.publicOrigin(req)}/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
    if (!tokenJson.access_token) throw new Error(tokenJson.error || "Google sign-in failed.");
    const meRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { authorization: `Bearer ${tokenJson.access_token}` },
    });
    const me = (await meRes.json()) as { id?: string; email?: string; name?: string };
    if (!me.id || !me.email) throw new Error("Google did not return an email.");
    return { googleId: me.id, email: me.email, name: me.name || me.email.split("@")[0] || "there" };
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

function readCookie(req: IncomingMessage, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
