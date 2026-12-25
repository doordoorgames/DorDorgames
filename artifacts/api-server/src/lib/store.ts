import fs from "fs";
import path from "path";
import { pool } from "@workspace/db";

// NOTE: do not derive this from import.meta.url / __dirname. The production
// build bundles the whole server into a single flat dist/index.mjs, which
// collapses the src/lib nesting and makes any "../../data" relative path
// resolve one directory too high (artifacts/data instead of
// artifacts/api-server/data). process.cwd() is stable across dev (tsx) and
// the built bundle, since both are always launched from the package root.
const DATA_DIR = path.join(process.cwd(), "data");

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJson<T>(filename: string, defaultValue: T): T {
  ensureDataDir();
  const filepath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filepath)) {
    return defaultValue;
  }
  try {
    return JSON.parse(fs.readFileSync(filepath, "utf-8")) as T;
  } catch {
    return defaultValue;
  }
}

function writeJson<T>(filename: string, data: T): void {
  ensureDataDir();
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), "utf-8");
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
}

// Room codes are always five digits, so they are easy to say out loud.
function generateRoomCode(taken: Set<string>): string {
  let code: string;
  do {
    code = String(Math.floor(10000 + Math.random() * 90000));
  } while (taken.has(code));
  return code;
}

export type GameStatus = "active" | "coming_soon";

export interface Game {
  id: string;
  slug: string;
  title: string;
  titleAr: string;
  description: string | null;
  descriptionAr: string | null;
  logoUrl: string | null;
  status: GameStatus;
  visible: boolean;
  pricingText: string | null;
  route: string | null;
  externalUrl: string | null;
  createdAt: string;
}

export interface Room {
  id: string;
  code: string;
  hostPhone: string;
  activeGameId: string;
  guests: string[];
  createdAt: string;
  expiresAt: string | null;
  open: boolean;
  hostName?: string;
  /** Lets the game sites act for the host without the account cookie. Never public. */
  hostKey?: string;
  /** nickname -> key held by that player's phone. Never public. */
  guestKeys?: Record<string, string>;
  /** The game room the whole party is sent to. */
  launch?: { gameId: string; gameCode: string; at: number } | null;
}

export interface Host {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  phoneVerified: boolean;
  trialUsed: boolean;
  remainingMinutes: number;
  fullAccess: boolean;
  permanentTestAccess?: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  activeSessionEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PromoCode {
  id: string;
  code: string;
  active: boolean;
  usageCount: number;
  createdAt: string;
}

const BUILT_IN_PROMO_CODES = ["DOORDOOR"];

// ---- Hosts (PostgreSQL-backed) ----
interface HostRow {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  password_hash: string;
  phone_verified: boolean;
  trial_used: boolean;
  remaining_minutes: number;
  full_access: boolean;
  permanent_test_access: boolean;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  active_session_ends_at: string | null;
  created_at: string;
  updated_at: string;
}

function rowToHost(row: HostRow): Host {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    passwordHash: row.password_hash,
    phoneVerified: row.phone_verified,
    trialUsed: row.trial_used,
    remainingMinutes: row.remaining_minutes,
    fullAccess: row.full_access,
    permanentTestAccess: row.permanent_test_access === true,
    trialStartedAt: row.trial_started_at,
    trialEndsAt: row.trial_ends_at,
    activeSessionEndsAt: row.active_session_ends_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const hostsStore = {
  async list(): Promise<Host[]> {
    const result = await pool.query<HostRow>(
      "SELECT * FROM public.hosts ORDER BY created_at DESC",
    );
    return result.rows.map(rowToHost);
  },
  async get(id: string): Promise<Host | undefined> {
    const result = await pool.query<HostRow>(
      "SELECT * FROM public.hosts WHERE id = $1",
      [id],
    );
    return result.rows[0] ? rowToHost(result.rows[0]) : undefined;
  },
  async getByPhone(phone: string): Promise<Host | undefined> {
    const result = await pool.query<HostRow>(
      "SELECT * FROM public.hosts WHERE phone = $1",
      [phone],
    );
    return result.rows[0] ? rowToHost(result.rows[0]) : undefined;
  },
  async getByEmail(email: string): Promise<Host | undefined> {
    const result = await pool.query<HostRow>(
      "SELECT * FROM public.hosts WHERE LOWER(email) = LOWER($1)",
      [email],
    );
    return result.rows[0] ? rowToHost(result.rows[0]) : undefined;
  },
  async getByIdentifier(identifier: string): Promise<Host | undefined> {
    if (/^[a-z][a-z0-9_]{2,31}$/i.test(identifier)) {
      const result = await pool.query<HostRow>(
        "SELECT * FROM public.hosts WHERE LOWER(login_alias) = LOWER($1)",
        [identifier],
      );
      return result.rows[0] ? rowToHost(result.rows[0]) : undefined;
    }
    const byEmail = await this.getByEmail(identifier);
    if (byEmail) return byEmail;
    return this.getByPhone(identifier);
  },
  async create(
    input: Omit<Host, "id" | "createdAt" | "updatedAt">,
    database: Pick<typeof pool, 'query'> = pool,
  ): Promise<Host> {
    const result = await database.query<HostRow>(
      `WITH new_host AS (INSERT INTO public.hosts
        (full_name, email, phone, password_hash, phone_verified, trial_used, remaining_minutes, full_access,
         trial_started_at, trial_ends_at, active_session_ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *), welcome_wallet AS (
         INSERT INTO public.token_wallets (host_id, balance)
         SELECT id, 5 FROM new_host RETURNING host_id
       )
       SELECT new_host.* FROM new_host JOIN welcome_wallet ON welcome_wallet.host_id = new_host.id`,
      [
        input.fullName,
        input.email.toLowerCase(),
        input.phone,
        input.passwordHash,
        input.phoneVerified,
        input.trialUsed,
        input.remainingMinutes,
        input.fullAccess,
        input.trialStartedAt,
        input.trialEndsAt,
        input.activeSessionEndsAt,
      ],
    );
    return rowToHost(result.rows[0]);
  },
  async update(
    id: string,
    updates: Partial<Omit<Host, "id" | "createdAt">>,
  ): Promise<Host | undefined> {
    const current = await this.get(id);
    if (!current) return undefined;
    const next = { ...current, ...updates };
    const result = await pool.query<HostRow>(
      `UPDATE public.hosts SET
        full_name = $2, email = $3, phone = $4, password_hash = $5,
        phone_verified = $6, trial_used = $7, remaining_minutes = $8,
        full_access = $9, trial_started_at = $10, trial_ends_at = $11,
        active_session_ends_at = $12, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        id,
        next.fullName,
        next.email.toLowerCase(),
        next.phone,
        next.passwordHash,
        next.phoneVerified,
        next.trialUsed,
        next.remainingMinutes,
        next.fullAccess,
        next.trialStartedAt,
        next.trialEndsAt,
        next.activeSessionEndsAt,
      ],
    );
    return result.rows[0] ? rowToHost(result.rows[0]) : undefined;
  },
  async addTime(id: string, minutes: number): Promise<Host | undefined> {
    const current = await this.get(id);
    if (!current) return undefined;
    return this.update(id, {
      remainingMinutes: current.remainingMinutes + minutes,
      fullAccess: true,
    });
  },
  async activatePaidSession(id: string, maximumMinutes = 180): Promise<Host | undefined> {
    const result = await pool.query<HostRow>(
      `UPDATE public.hosts
       SET remaining_minutes = remaining_minutes - LEAST(remaining_minutes, $2),
           active_session_ends_at = NOW() + (LEAST(remaining_minutes, $2) * INTERVAL '1 minute'),
           full_access = TRUE,
           updated_at = NOW()
       WHERE id = $1
         AND remaining_minutes > 0
         AND (active_session_ends_at IS NULL OR active_session_ends_at <= NOW())
       RETURNING *`,
      [id, maximumMinutes],
    );
    return result.rows[0] ? rowToHost(result.rows[0]) : this.get(id);
  },
};

export const store = {
  games: {
    list(): Game[] {
      const games = readJson<Game[]>("games.json", getDefaultGames());
      return games.map((g) => ({ ...g, externalUrl: g.externalUrl ?? null }));
    },
    get(id: string): Game | undefined {
      return this.list().find((g) => g.id === id);
    },
    getBySlug(slug: string): Game | undefined {
      return this.list().find((g) => g.slug === slug);
    },
    create(input: Omit<Game, "id" | "createdAt">): Game {
      const games = this.list();
      const game: Game = {
        ...input,
        id: generateId(),
        createdAt: new Date().toISOString(),
      };
      games.push(game);
      writeJson("games.json", games);
      return game;
    },
    update(
      id: string,
      updates: Partial<Omit<Game, "id" | "createdAt">>,
    ): Game | undefined {
      const games = readJson<Game[]>("games.json", getDefaultGames()).map(
        (g) => ({ ...g, externalUrl: g.externalUrl ?? null }),
      );
      const idx = games.findIndex((g) => g.id === id);
      if (idx === -1) return undefined;
      games[idx] = { ...games[idx], ...updates };
      writeJson("games.json", games);
      return games[idx];
    },
    delete(id: string): boolean {
      const games = this.list();
      const filtered = games.filter((g) => g.id !== id);
      if (filtered.length === games.length) return false;
      writeJson("games.json", filtered);
      return true;
    },
  },

  rooms: {
    list(): Room[] {
      const rooms = readJson<Room[]>("rooms.json", []);
      const now = new Date().toISOString();
      return rooms.filter((r) => r.open && (r.expiresAt === null || r.expiresAt > now));
    },
    listAll(): Room[] {
      return readJson<Room[]>("rooms.json", []);
    },
    get(code: string): Room | undefined {
      const now = new Date().toISOString();
      return readJson<Room[]>("rooms.json", []).find(
        (r) => r.code === code && r.open && (r.expiresAt === null || r.expiresAt > now),
      );
    },
    closeExpired(): number {
      const rooms = readJson<Room[]>("rooms.json", []);
      const now = new Date().toISOString();
      let count = 0;
      for (const room of rooms) {
        if (room.open && room.expiresAt !== null && room.expiresAt <= now) {
          room.open = false;
          count++;
        }
      }
      if (count > 0) {
        writeJson("rooms.json", rooms);
      }
      return count;
    },
    create(hostPhone: string, gameId: string, expiresAt: string | null, hostName = "", hostKey?: string): Room {
      const rooms = readJson<Room[]>("rooms.json", []);
      const code = generateRoomCode(new Set(rooms.filter((r) => r.open).map((r) => r.code)));
      const now = new Date();
      const room: Room = {
        id: generateId(),
        code,
        hostPhone,
        activeGameId: gameId,
        guests: [],
        createdAt: now.toISOString(),
        expiresAt,
        open: true,
        hostName,
        hostKey,
        guestKeys: {},
        launch: null,
      };
      rooms.push(room);
      writeJson("rooms.json", rooms);
      return room;
    },
    update(
      code: string,
      updates: Partial<Omit<Room, "id" | "code" | "createdAt">>,
    ): Room | undefined {
      const rooms = readJson<Room[]>("rooms.json", []);
      const idx = rooms.findIndex((r) => r.code === code);
      if (idx === -1) return undefined;
      rooms[idx] = { ...rooms[idx], ...updates };
      writeJson("rooms.json", rooms);
      return rooms[idx];
    },
    close(code: string): boolean {
      const rooms = readJson<Room[]>("rooms.json", []);
      const idx = rooms.findIndex((r) => r.code === code);
      if (idx === -1) return false;
      rooms[idx].open = false;
      writeJson("rooms.json", rooms);
      return true;
    },
    /** Returns "taken" when somebody else in the room already uses the name. */
    addGuest(code: string, nickname: string, key: string): Room | "taken" | undefined {
      const room = this.get(code);
      if (!room) return undefined;
      const same = (name: string) => name.toLocaleLowerCase() === nickname.toLocaleLowerCase();
      const present = room.guests.find(same);
      const keys = room.guestKeys ?? {};
      if (present ? keys[present] !== undefined && keys[present] !== key : !!room.hostName && same(room.hostName)) return "taken";
      return this.update(code, {
        guests: present ? room.guests : [...room.guests, nickname],
        guestKeys: { ...keys, [present ?? nickname]: key },
      });
    },
    removeGuest(code: string, nickname: string): Room | undefined {
      const room = this.get(code);
      if (!room) return undefined;
      const { [nickname]: _, ...guestKeys } = room.guestKeys ?? {};
      return this.update(code, { guests: room.guests.filter((name) => name !== nickname), guestKeys });
    },
  },

  hosts: hostsStore,

  promoCodes: {
    list(): PromoCode[] {
      return readJson<PromoCode[]>("promo_codes.json", getDefaultPromoCodes());
    },
    get(code: string): PromoCode | undefined {
      return this.list().find(
        (p) => p.code.toUpperCase() === code.toUpperCase(),
      );
    },
    create(input: { code: string; active?: boolean }): PromoCode {
      const codes = this.list();
      const pc: PromoCode = {
        id: generateId(),
        code: input.code.toUpperCase(),
        active: input.active ?? true,
        usageCount: 0,
        createdAt: new Date().toISOString(),
      };
      codes.push(pc);
      writeJson("promo_codes.json", codes);
      return pc;
    },
    delete(code: string): boolean {
      const codes = this.list();
      const filtered = codes.filter(
        (p) => p.code.toUpperCase() !== code.toUpperCase(),
      );
      if (filtered.length === codes.length) return false;
      writeJson("promo_codes.json", filtered);
      return true;
    },
    incrementUsage(code: string): void {
      const codes = readJson<PromoCode[]>(
        "promo_codes.json",
        getDefaultPromoCodes(),
      );
      const idx = codes.findIndex(
        (p) => p.code.toUpperCase() === code.toUpperCase(),
      );
      if (idx !== -1) {
        codes[idx].usageCount = (codes[idx].usageCount ?? 0) + 1;
        writeJson("promo_codes.json", codes);
      }
    },
  },

  isValidBuiltInPromo(code: string): boolean {
    return BUILT_IN_PROMO_CODES.includes(code.toUpperCase());
  },
};

function getDefaultGames(): Game[] {
  const now = new Date().toISOString();
  const common = {
    status: "active" as const,
    visible: true,
    pricingText: "2 KD / 3 hours",
    logoUrl: null,
    createdAt: now,
  };

  return [
    {
      ...common,
      id: "game_spy",
      slug: "spy",
      title: "Spy",
      titleAr: "???????",
      description: "Find the spy before they find you.",
      descriptionAr: "???? ??????? ??? ?? ?????.",
      route: "/spy",
      externalUrl: "https://spy.dordor.games",
    },
    {
      ...common,
      id: "game_tfadhloon",
      slug: "tfadhloon",
      title: "Tfadhloon",
      titleAr: "??????",
      description: "The ultimate party icebreaker - vote, reveal, chaos.",
      descriptionAr: "???? ??????? ???????? - ????? ????? ????.",
      route: "/tfadhloon",
      externalUrl: "https://tfadhloon.dordor.games",
    },
    {
      ...common,
      id: "game_forehead",
      slug: "forehead",
      title: "Guess Your Word",
      titleAr: "??? ?????",
      description: "Hold it to your forehead and find out.",
      descriptionAr: "???? ??? ????? ??????.",
      route: "/forehead",
      externalUrl: "https://guessyourword.dordor.games",
    },
    {
      ...common,
      id: "game_guessthecharacter",
      slug: "guessthecharacter",
      title: "Guess the Character",
      titleAr: "???? ???????",
      description: "Famous faces, mystery rounds.",
      descriptionAr: "???? ??????? ????? ?????.",
      route: "/guessthecharacter",
      externalUrl: "https://guessthecharacter.dordor.games",
    },
    {
      ...common,
      id: "game_charades",
      slug: "charades",
      title: "Charades",
      titleAr: "???? ????",
      description: "Act it out. No words allowed.",
      descriptionAr: "??????. ?? ????? ??????.",
      route: "/charades",
      externalUrl: "https://charades.dordor.games",
    },
  ];
}

function getDefaultPromoCodes(): PromoCode[] {
  return [
    {
      id: "promo_doordoor",
      code: "DOORDOOR",
      active: true,
      usageCount: 0,
      createdAt: new Date().toISOString(),
    },
  ];
}
