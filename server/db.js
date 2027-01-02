const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCALE = 10n ** 18n;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || "").split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, "hex");
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function createSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

function parseAmountWei(value) {
  const raw = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,18})?$/.test(raw)) {
    throw new Error("金额格式无效");
  }
  const [whole, frac = ""] = raw.split(".");
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(18, "0"));
}

function formatAmountWei(wei) {
  const neg = wei < 0n;
  const abs = neg ? -wei : wei;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(18, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

function sanitizeSlug(raw) {
  const base = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || `store-${crypto.randomBytes(3).toString("hex")}`;
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer', 'merchant', 'rider', 'admin')),
      display_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      wallet_address TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address_line TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '常用',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'sichuan',
      tag TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      delivery_fee TEXT NOT NULL DEFAULT '0.002',
      wallet_address TEXT NOT NULL DEFAULT '',
      cover_image TEXT NOT NULL DEFAULT '',
      is_open INTEGER NOT NULL DEFAULT 1,
      approved INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dishes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category_group TEXT NOT NULL DEFAULT '招牌菜',
      description TEXT NOT NULL DEFAULT '',
      price TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      in_stock INTEGER NOT NULL DEFAULT 1,
      sales_count INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS riders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      vehicle TEXT NOT NULL DEFAULT '电动车',
      service_area TEXT NOT NULL DEFAULT '',
      wallet_address TEXT NOT NULL DEFAULT '',
      online INTEGER NOT NULL DEFAULT 1,
      approved INTEGER NOT NULL DEFAULT 1,
      completed_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT UNIQUE NOT NULL,
      customer_id INTEGER NOT NULL REFERENCES users(id),
      store_id INTEGER NOT NULL REFERENCES stores(id),
      merchant_user_id INTEGER NOT NULL REFERENCES users(id),
      rider_user_id INTEGER REFERENCES users(id),
      items_json TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      address_snapshot_json TEXT NOT NULL,
      food_amount TEXT NOT NULL,
      delivery_fee TEXT NOT NULL,
      total_amount TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'MON',
      payment_mode TEXT NOT NULL CHECK(payment_mode IN ('sandbox', 'web3')),
      chain_id INTEGER,
      chain_order_id TEXT,
      tx_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('pending_payment', 'pending', 'accepted', 'delivering', 'delivered', 'completed', 'cancelled', 'disputed')),
      self_delivery INTEGER NOT NULL DEFAULT 0,
      dispute_reason TEXT NOT NULL DEFAULT '',
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      accepted_at INTEGER,
      delivered_at INTEGER,
      completed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES users(id),
      rider_user_id INTEGER REFERENCES users(id),
      merchant_score INTEGER NOT NULL CHECK(merchant_score BETWEEN 1 AND 5),
      merchant_comment TEXT NOT NULL DEFAULT '',
      rider_score INTEGER CHECK(rider_score IS NULL OR rider_score BETWEEN 1 AND 5),
      rider_comment TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_store ON dishes(store_id);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_merchant ON orders(merchant_user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_rider ON orders(rider_user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_reviews_store ON reviews(store_id);
  `);
}

function seedIfEmpty(db) {
  const existing = db.prepare("SELECT COUNT(*) AS cnt FROM users").get();
  if (existing.cnt > 0) return;

  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT INTO users (username, password_hash, role, display_name, phone, wallet_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAddr = db.prepare(`
    INSERT INTO addresses (user_id, recipient_name, phone, address_line, label, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertStore = db.prepare(`
    INSERT INTO stores (owner_user_id, slug, name, category, tag, description, delivery_fee, wallet_address, cover_image, is_open, approved, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
  `);
  const insertDish = db.prepare(`
    INSERT INTO dishes (store_id, name, category_group, description, price, image_url, in_stock, sales_count, sort_order, created_at)
    VALUES (?, ?, ?, ?, ?, '', 1, ?, ?, ?)
  `);
  const insertRider = db.prepare(`
    INSERT INTO riders (user_id, name, vehicle, service_area, wallet_address, online, approved, completed_count, created_at)
    VALUES (?, ?, ?, ?, ?, 1, 1, 0, ?)
  `);

  db.exec("BEGIN");
  try {
    // 1. 顾客演示账号
    const custInfo = insertUser.run(
      "user1",
      hashPassword("123456"),
      "customer",
      "小陈",
      "13800138001",
      "0x074be0c02D91F26b25Dc6a27Dd83d6BEDb248F8b",
      now
    );
    const customerId = Number(custInfo.lastInsertRowid);
    insertAddr.run(customerId, "小陈", "13800138001", "北京市朝阳区望京SOHO T1 1208室", "公司", 1, now);
    insertAddr.run(customerId, "小陈", "13800138001", "北京市朝阳区酒仙桥路 14号院 3号楼 502", "家", 0, now);

    // 2. 三个演示商家 + 13 道初始菜品
    const merchantWallet = "0x9D1Df60dCD8258C023286E1dB725042b1E772435";
    const seedStores = [
      {
        username: "sichuan",
        displayName: "川香小馆店长",
        phone: "13900139001",
        slug: "sichuan-bistro",
        name: "川香小馆",
        category: "sichuan",
        tag: "川菜 · 现炒盖饭",
        description: "每日鲜切现炒，麻辣鲜香下饭首选，支持 Web3 托管与本地演示直付。",
        deliveryFee: "0.002",
        dishes: [
          { name: "宫保鸡丁盖饭", group: "主食", desc: "花生脆爽、微辣下饭", price: "0.012", sales: 0 },
          { name: "麻婆豆腐", group: "招牌菜", desc: "花椒现磨、麻辣嫩滑", price: "0.008", sales: 0 },
          { name: "鱼香肉丝", group: "招牌菜", desc: "酸甜咸鲜、经典现炒", price: "0.014", sales: 0 },
          { name: "现煮米饭", group: "主食", desc: "五常大米、粒粒分明", price: "0.002", sales: 0 },
          { name: "冰镇酸梅汤", group: "饮品", desc: "解辣爽口、手作熬煮", price: "0.004", sales: 0 },
        ],
      },
      {
        username: "burger",
        displayName: "汉堡实验室店长",
        phone: "13900139002",
        slug: "burger-lab",
        name: "极速汉堡实验室",
        category: "burger",
        tag: "手作汉堡 · 轻食",
        description: "厚切现煎牛肉饼配手作面包胚，出餐快热乎送达。",
        deliveryFee: "0.003",
        dishes: [
          { name: "经典双层芝士牛肉堡", group: "主食", desc: "双层厚切牛肉饼 + 车打芝士", price: "0.018", sales: 0 },
          { name: "香脆鸡腿堡", group: "主食", desc: "鲜炸去骨鸡腿排 + 爽脆生菜", price: "0.015", sales: 0 },
          { name: "黑松露薯条", group: "招牌菜", desc: "现炸粗薯 + 黑松露蛋黄酱", price: "0.007", sales: 0 },
          { name: "零度可乐", group: "饮品", desc: "冰镇罐装 330ml", price: "0.003", sales: 0 },
        ],
      },
      {
        username: "tea",
        displayName: "链上茶社店长",
        phone: "13900139003",
        slug: "onchain-tea",
        name: "链上茶社",
        category: "tea",
        tag: "现制茶饮 · 甜品",
        description: "现萃原叶茶底搭配鲜牛乳，清爽不腻，下午茶好搭档。",
        deliveryFee: "0.002",
        dishes: [
          { name: "伯爵鲜奶茶", group: "饮品", desc: "斯里兰卡红茶底 + 鲜牛乳", price: "0.009", sales: 0 },
          { name: "杨枝甘露", group: "饮品", desc: "芒果肉 + 西柚粒 + 椰浆", price: "0.011", sales: 0 },
          { name: "抹茶生巧大福", group: "招牌菜", desc: "宇治抹茶 + 绵密夹心", price: "0.008", sales: 0 },
          { name: "冰美式咖啡", group: "饮品", desc: "中深烘拼配、清爽提神", price: "0.007", sales: 0 },
        ],
      },
    ];

    for (const s of seedStores) {
      const mInfo = insertUser.run(
        s.username,
        hashPassword("123456"),
        "merchant",
        s.displayName,
        s.phone,
        merchantWallet,
        now
      );
      const ownerUserId = Number(mInfo.lastInsertRowid);
      const stInfo = insertStore.run(
        ownerUserId,
        s.slug,
        s.name,
        s.category,
        s.tag,
        s.description,
        s.deliveryFee,
        merchantWallet,
        "",
        now
      );
      const storeId = Number(stInfo.lastInsertRowid);
      s.dishes.forEach((d, idx) => {
        insertDish.run(storeId, d.name, d.group, d.desc, d.price, d.sales, idx, now);
      });
    }

    // 3. 骑手演示账号
    const riderInfo = insertUser.run(
      "rider1",
      hashPassword("123456"),
      "rider",
      "骑手阿明",
      "13700137001",
      "0x3AcC3F2F7f11077444984ec81a8F0bc96D5BB5ce",
      now
    );
    insertRider.run(
      Number(riderInfo.lastInsertRowid),
      "骑手阿明",
      "电动车",
      "望京 / 酒仙桥",
      "0x3AcC3F2F7f11077444984ec81a8F0bc96D5BB5ce",
      now
    );

    // 4. 平台管理员账号
    insertUser.run(
      "admin",
      hashPassword("123456"),
      "admin",
      "平台管理员",
      "13600136001",
      "0x074be0c02D91F26b25Dc6a27Dd83d6BEDb248F8b",
      now
    );

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function addColumnIfMissing(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function migrateSchema(db) {
  // v4.1 风控与履约保障字段（幂等迁移，不破坏已有数据库）
  const orderCols = [
    ["pickup_code", "TEXT NOT NULL DEFAULT ''"],
    ["delivery_code", "TEXT NOT NULL DEFAULT ''"],
    ["picked_up_at", "INTEGER"],
    ["reject_reason", "TEXT NOT NULL DEFAULT ''"],
    ["delivery_proof_url", "TEXT NOT NULL DEFAULT ''"],
    ["incident_type", "TEXT NOT NULL DEFAULT ''"],
    ["incident_note", "TEXT NOT NULL DEFAULT ''"],
    ["incident_photo_url", "TEXT NOT NULL DEFAULT ''"],
    ["dispute_category", "TEXT NOT NULL DEFAULT ''"],
    ["dispute_evidence_urls", "TEXT NOT NULL DEFAULT '[]'"],
    ["refund_bps", "INTEGER NOT NULL DEFAULT 0"],
    ["refund_amount", "TEXT NOT NULL DEFAULT '0'"],
    ["auto_confirm_at", "INTEGER"],
  ];
  for (const [col, def] of orderCols) addColumnIfMissing(db, "orders", col, def);

  addColumnIfMissing(db, "stores", "reject_count", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "stores", "consecutive_rejects", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "stores", "food_safety_flags", "INTEGER NOT NULL DEFAULT 0");

  addColumnIfMissing(db, "riders", "deposit_balance", "TEXT NOT NULL DEFAULT '0.05'");
  addColumnIfMissing(db, "riders", "incident_count", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "riders", "violation_count", "INTEGER NOT NULL DEFAULT 0");

  addColumnIfMissing(db, "users", "dispute_count", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "users", "require_delivery_code", "INTEGER NOT NULL DEFAULT 0");

  addColumnIfMissing(db, "reviews", "photo_urls", "TEXT NOT NULL DEFAULT '[]'");
}

function createDb(dbPath = path.resolve(__dirname, "..", "data", "app.sqlite")) {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  initSchema(db);
  migrateSchema(db);
  seedIfEmpty(db);
  return db;
}

module.exports = {
  SESSION_TTL_MS,
  createDb,
  hashPassword,
  verifyPassword,
  createSessionToken,
  parseAmountWei,
  formatAmountWei,
  sanitizeSlug,
};
