const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {
  SESSION_TTL_MS,
  createDb,
  hashPassword,
  verifyPassword,
  createSessionToken,
  parseAmountWei,
  formatAmountWei,
  sanitizeSlug,
} = require("./db");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const COOKIE_NAME = "wf_session";

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("请求体过大"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (total === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("JSON 格式无效"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function sanitizeImageUrl(url) {
  const s = String(url ?? "").trim();
  if (!s) return "";
  if (s.startsWith("/uploads/") && !s.includes("..")) return s;
  if (/^https?:\/\/.+/i.test(s)) return s;
  return "";
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    phone: row.phone,
    walletAddress: row.wallet_address,
    disputeCount: Number(row.dispute_count || 0),
    requireDeliveryCode: Boolean(row.require_delivery_code),
    createdAt: row.created_at,
  };
}

function mapDish(row) {
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    categoryGroup: row.category_group,
    description: row.description,
    price: row.price,
    imageUrl: sanitizeImageUrl(row.image_url),
    inStock: Boolean(row.in_stock),
    salesCount: row.sales_count,
    sortOrder: row.sort_order,
  };
}

function mapAddress(row) {
  return {
    id: row.id,
    userId: row.user_id,
    recipientName: row.recipient_name,
    phone: row.phone,
    addressLine: row.address_line,
    label: row.label,
    isDefault: Boolean(row.is_default),
    createdAt: row.created_at,
  };
}

function mapRider(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    vehicle: row.vehicle,
    serviceArea: row.service_area,
    walletAddress: row.wallet_address,
    online: Boolean(row.online),
    approved: Boolean(row.approved),
    completedCount: row.completed_count,
    depositBalance: row.deposit_balance || "0.05",
    incidentCount: Number(row.incident_count || 0),
    violationCount: Number(row.violation_count || 0),
    createdAt: row.created_at,
  };
}

function mapStore(row) {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    tag: row.tag,
    description: row.description,
    deliveryFee: row.delivery_fee,
    walletAddress: row.wallet_address,
    coverImage: sanitizeImageUrl(row.cover_image),
    isOpen: Boolean(row.is_open),
    approved: Boolean(row.approved),
    rejectCount: Number(row.reject_count || 0),
    consecutiveRejects: Number(row.consecutive_rejects || 0),
    foodSafetyFlags: Number(row.food_safety_flags || 0),
    createdAt: row.created_at,
  };
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function loadAbiBundle(rootDir) {
  const names = [
    ["ORDER_ABI", "OrderContract"],
    ["REGISTRY_ABI", "MerchantRegistry"],
    ["RIDER_REGISTRY_ABI", "RiderRegistry"],
    ["REPUTATION_ABI", "ReputationRegistry"],
    ["VAULT_ABI", "DeliveryVault"],
  ];
  const lines = [];
  for (const [globalName, contractName] of names) {
    const artifactPath = path.resolve(
      rootDir,
      "artifacts",
      "contracts",
      `${contractName}.sol`,
      `${contractName}.json`
    );
    let abi = [];
    if (fs.existsSync(artifactPath)) {
      abi = JSON.parse(fs.readFileSync(artifactPath, "utf8")).abi || [];
    } else if (contractName === "OrderContract") {
      return null;
    }
    lines.push(`window.${globalName} = ${JSON.stringify(abi)};`);
  }
  return lines.join("\n");
}

function inferCategoryKey(text) {
  const t = String(text || "");
  if (/茶|咖啡|饮|甜品/.test(t)) return "tea";
  if (/堡|轻食|薯条|炸鸡/.test(t)) return "burger";
  return "sichuan";
}

function createApp(options = {}) {
  const rootDir = path.resolve(__dirname, "..");
  const dbPath = options.dbPath || path.resolve(rootDir, "data", "app.sqlite");
  const uploadsDir = options.uploadsDir || path.resolve(rootDir, "data", "uploads");
  const frontendDir = options.frontendDir || path.resolve(rootDir, "frontend");
  const autoConfirmMs = options.autoConfirmMs !== undefined ? Number(options.autoConfirmMs) : 2 * 60 * 60 * 1000;
  const highValueWei = parseAmountWei("0.02");
  fs.mkdirSync(uploadsDir, { recursive: true });

  const db = createDb(dbPath);

  function random4Code() {
    return String(crypto.randomInt(1000, 10000));
  }

  function completeOrderInternal(orderRow, now) {
    db.exec("BEGIN");
    try {
      const upd = db
        .prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ? AND status = 'delivered'")
        .run(now, orderRow.id);
      if (!upd.changes) {
        db.exec("COMMIT");
        return false;
      }
      const items = safeJsonParse(orderRow.items_json, []);
      const updDish = db.prepare("UPDATE dishes SET sales_count = sales_count + ? WHERE id = ?");
      for (const item of items) {
        if (item && item.dishId && Number(item.qty) > 0) {
          updDish.run(Number(item.qty), Number(item.dishId));
        }
      }
      if (orderRow.rider_user_id) {
        db.prepare("UPDATE riders SET completed_count = completed_count + 1 WHERE user_id = ?").run(
          orderRow.rider_user_id
        );
      }
      db.exec("COMMIT");
      return true;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  function autoConfirmExpiredOrders() {
    const now = Date.now();
    const expired = db
      .prepare("SELECT * FROM orders WHERE status = 'delivered' AND auto_confirm_at IS NOT NULL AND auto_confirm_at <= ?")
      .all(now);
    for (const o of expired) {
      completeOrderInternal(o, now);
    }
    return expired.length;
  }

  const autoConfirmTimer = setInterval(() => {
    try { autoConfirmExpiredOrders(); } catch {}
  }, 60 * 1000);
  if (autoConfirmTimer.unref) autoConfirmTimer.unref();

  function createSession(userId) {
    const token = createSessionToken();
    const now = Date.now();
    db.prepare(
      "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
    ).run(token, userId, now, now + SESSION_TTL_MS);
    return token;
  }

  function getSessionToken(req) {
    const auth = req.headers.authorization || "";
    if (auth.toLowerCase().startsWith("bearer ")) {
      return auth.slice(7).trim();
    }
    const cookies = parseCookies(req.headers.cookie);
    return cookies[COOKIE_NAME] || "";
  }

  function getCurrentUser(req) {
    const token = getSessionToken(req);
    if (!token) return null;
    const row = db
      .prepare(
        `SELECT u.*, s.expires_at FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`
      )
      .get(token);
    if (!row) return null;
    if (row.expires_at < Date.now()) {
      db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
      return null;
    }
    return { user: row, token };
  }

  function requireAuth(req, res, allowedRoles) {
    const auth = getCurrentUser(req);
    if (!auth) {
      sendJson(res, 401, { error: "请先登录账号" });
      return null;
    }
    if (allowedRoles && !allowedRoles.includes(auth.user.role)) {
      sendJson(res, 403, { error: "当前账号无权执行此操作" });
      return null;
    }
    return auth;
  }

  function buildOrderDto(row, viewer) {
    const store = db.prepare("SELECT id, slug, name, category, wallet_address FROM stores WHERE id = ?").get(row.store_id);
    const customer = db.prepare("SELECT id, username, display_name, phone, require_delivery_code FROM users WHERE id = ?").get(row.customer_id);
    const rider = row.rider_user_id
      ? db.prepare("SELECT u.id, u.display_name, u.phone, r.vehicle, r.service_area FROM users u LEFT JOIN riders r ON r.user_id = u.id WHERE u.id = ?").get(row.rider_user_id)
      : null;
    const review = db.prepare("SELECT * FROM reviews WHERE order_id = ?").get(row.id);

    const viewerRole = viewer ? viewer.role : "";
    const isOrderCustomer = Boolean(viewer && viewer.id === row.customer_id);
    const isOrderMerchant = Boolean(viewer && viewer.id === row.merchant_user_id);
    const isAdmin = viewerRole === "admin";
    let isHighValue = false;
    try { isHighValue = parseAmountWei(row.food_amount) >= highValueWei; } catch {}
    const deliveryCodeRequired = Boolean((customer && customer.require_delivery_code) || isHighValue);
    const evidenceUrls = safeJsonParse(row.dispute_evidence_urls || "[]", []);

    return {
      id: row.id,
      orderNo: row.order_no,
      customerId: row.customer_id,
      customerName: customer ? customer.display_name : "",
      storeId: row.store_id,
      storeSlug: store ? store.slug : "",
      storeName: store ? store.name : "",
      merchantUserId: row.merchant_user_id,
      merchantWallet: store ? store.wallet_address : "",
      riderUserId: row.rider_user_id,
      rider: rider
        ? {
            userId: rider.id,
            name: rider.display_name,
            phone: rider.phone,
            vehicle: rider.vehicle || "电动车",
            serviceArea: rider.service_area || "",
          }
        : null,
      items: safeJsonParse(row.items_json, []),
      note: row.note,
      addressSnapshot: safeJsonParse(row.address_snapshot_json, {}),
      foodAmount: row.food_amount,
      deliveryFee: row.delivery_fee,
      totalAmount: row.total_amount,
      currency: row.currency,
      paymentMode: row.payment_mode,
      chainId: row.chain_id,
      chainOrderId: row.chain_order_id,
      txHash: row.tx_hash,
      status: row.status,
      selfDelivery: Boolean(row.self_delivery),
      pickupCode: (isOrderMerchant || isAdmin) ? (row.pickup_code || "") : undefined,
      deliveryCode: (isOrderCustomer || isAdmin) ? (row.delivery_code || "") : undefined,
      deliveryCodeRequired,
      pickedUpAt: row.picked_up_at || null,
      rejectReason: row.reject_reason || "",
      deliveryProofUrl: sanitizeImageUrl(row.delivery_proof_url),
      incidentType: row.incident_type || "",
      incidentNote: row.incident_note || "",
      incidentPhotoUrl: sanitizeImageUrl(row.incident_photo_url),
      disputeCategory: row.dispute_category || "",
      disputeEvidenceUrls: Array.isArray(evidenceUrls) ? evidenceUrls.map(sanitizeImageUrl).filter(Boolean) : [],
      disputeReason: row.dispute_reason,
      refundBps: Number(row.refund_bps || 0),
      refundAmount: row.refund_amount || "0",
      autoConfirmAt: row.auto_confirm_at || null,
      resolutionNote: row.resolution_note,
      createdAt: row.created_at,
      paidAt: row.paid_at,
      acceptedAt: row.accepted_at,
      deliveredAt: row.delivered_at,
      completedAt: row.completed_at,
      review: review
        ? {
            id: review.id,
            merchantScore: review.merchant_score,
            merchantComment: review.merchant_comment,
            riderScore: review.rider_score,
            riderComment: review.rider_comment,
            createdAt: review.created_at,
          }
        : null,
    };
  }

  function enrichStoreSummary(row) {
    const ratingAgg = db
      .prepare(
        "SELECT COUNT(*) AS cnt, AVG(merchant_score) AS avg_score FROM reviews WHERE store_id = ?"
      )
      .get(row.id);
    const dishes = db
      .prepare(
        `SELECT * FROM dishes
         WHERE store_id = ? AND in_stock = 1
         ORDER BY sort_order ASC, id ASC`
      )
      .all(row.id);

    let minWei = null;
    let totalSales = 0;
    for (const d of dishes) {
      totalSales += Number(d.sales_count || 0);
      try {
        const w = parseAmountWei(d.price);
        if (minWei === null || w < minWei) minWei = w;
      } catch {}
    }

    return {
      ...mapStore(row),
      avgRating: ratingAgg && ratingAgg.cnt > 0 ? Number(Number(ratingAgg.avg_score).toFixed(1)) : null,
      ratingCount: ratingAgg ? Number(ratingAgg.cnt) : 0,
      dishCount: dishes.length,
      minDishPrice: minWei !== null ? formatAmountWei(minWei) : "0",
      totalSales,
      previewDishes: dishes.slice(0, 3).map(mapDish),
      _allDishText: dishes.map((d) => `${d.name} ${d.description}`).join(" "),
    };
  }

  function resolveStoreByIdOrSlug(idOrSlug) {
    if (/^\d+$/.test(String(idOrSlug))) {
      return db.prepare("SELECT * FROM stores WHERE id = ?").get(Number(idOrSlug));
    }
    return db.prepare("SELECT * FROM stores WHERE slug = ?").get(String(idOrSlug));
  }

  function uniqueSlug(name) {
    let base = sanitizeSlug(name);
    let candidate = base;
    let suffix = 1;
    while (db.prepare("SELECT 1 FROM stores WHERE slug = ?").get(candidate)) {
      suffix += 1;
      candidate = `${base}-${suffix}`;
    }
    return candidate;
  }

  function makeOrderNo() {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
    const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
    return `WF${ymd}-${rand}`;
  }

  async function handleApi(req, res, pathname, url) {
    const method = (req.method || "GET").toUpperCase();

    // ---- Auth ----
    if (pathname === "/api/auth/register" && method === "POST") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const role = String(body.role || "customer").trim();
      const displayName = String(body.displayName || username).trim();
      const phone = String(body.phone || "").trim();
      const walletAddress = String(body.walletAddress || "").trim();

      if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
        return sendJson(res, 400, { error: "账号需为 3–32 位字母、数字、下划线或短横线" });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: "密码长度至少 6 位" });
      }
      if (!["customer", "merchant", "rider"].includes(role)) {
        return sendJson(res, 400, { error: "不支持直接注册该角色" });
      }
      if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) {
        return sendJson(res, 409, { error: "该账号已存在" });
      }

      const now = Date.now();
      let newUserId;
      db.exec("BEGIN");
      try {
        const resUser = db
          .prepare(
            "INSERT INTO users (username, password_hash, role, display_name, phone, wallet_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
          )
          .run(username, hashPassword(password), role, displayName, phone, walletAddress, now);
        newUserId = Number(resUser.lastInsertRowid);

        if (role === "merchant") {
          const storeName = String(body.storeName || `${displayName}的店`).trim();
          const tag = String(body.storeTag || "现做热食").trim();
          const category = ["sichuan", "burger", "tea"].includes(body.category)
            ? body.category
            : inferCategoryKey(`${storeName} ${tag}`);
          const feeRaw = String(body.deliveryFee || "0.002").trim();
          parseAmountWei(feeRaw);
          db.prepare(
            `INSERT INTO stores (owner_user_id, slug, name, category, tag, description, delivery_fee, wallet_address, cover_image, is_open, approved, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 1, 1, ?)`
          ).run(
            newUserId,
            uniqueSlug(storeName),
            storeName,
            category,
            tag,
            String(body.description || "新入驻优质门店，欢迎下单").trim(),
            feeRaw,
            walletAddress,
            now
          );
        } else if (role === "rider") {
          db.prepare(
            `INSERT INTO riders (user_id, name, vehicle, service_area, wallet_address, online, approved, completed_count, created_at)
             VALUES (?, ?, ?, ?, ?, 1, 1, 0, ?)`
          ).run(
            newUserId,
            String(body.riderName || displayName).trim(),
            String(body.vehicle || "电动车").trim(),
            String(body.serviceArea || "全城配送").trim(),
            walletAddress,
            now
          );
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        return sendJson(res, 400, { error: err.message || "注册失败" });
      }

      const token = createSession(newUserId);
      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(newUserId);
      return sendJson(
        res,
        201,
        { user: publicUser(user), token },
        { "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}` }
      );
    }

    if (pathname === "/api/auth/login" && method === "POST") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: "账号或密码错误" });
      }
      const token = createSession(user.id);
      return sendJson(
        res,
        200,
        { user: publicUser(user), token },
        { "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}` }
      );
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      const token = getSessionToken(req);
      if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
      return sendJson(
        res,
        200,
        { ok: true },
        { "Set-Cookie": `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0` }
      );
    }

    if (pathname === "/api/auth/me" && method === "GET") {
      const auth = getCurrentUser(req);
      if (!auth) return sendJson(res, 200, { user: null });
      const extra = {};
      if (auth.user.role === "merchant") {
        const s = db.prepare("SELECT * FROM stores WHERE owner_user_id = ?").get(auth.user.id);
        extra.store = s ? mapStore(s) : null;
      } else if (auth.user.role === "rider") {
        const r = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id);
        extra.rider = r ? mapRider(r) : null;
      }
      return sendJson(res, 200, { user: publicUser(auth.user), ...extra });
    }

    if (pathname === "/api/auth/profile" && method === "PATCH") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const displayName = body.displayName !== undefined ? String(body.displayName).trim() : auth.user.display_name;
      const phone = body.phone !== undefined ? String(body.phone).trim() : auth.user.phone;
      const walletAddress = body.walletAddress !== undefined ? String(body.walletAddress).trim() : auth.user.wallet_address;
      if (!displayName) return sendJson(res, 400, { error: "昵称不能为空" });
      db.prepare("UPDATE users SET display_name = ?, phone = ?, wallet_address = ? WHERE id = ?").run(
        displayName,
        phone,
        walletAddress,
        auth.user.id
      );
      if (auth.user.role === "merchant" && body.walletAddress !== undefined) {
        db.prepare("UPDATE stores SET wallet_address = ? WHERE owner_user_id = ?").run(walletAddress, auth.user.id);
      }
      if (auth.user.role === "rider" && body.walletAddress !== undefined) {
        db.prepare("UPDATE riders SET wallet_address = ? WHERE user_id = ?").run(walletAddress, auth.user.id);
      }
      const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id);
      return sendJson(res, 200, { user: publicUser(updated) });
    }

    // ---- Image Upload ----
    if (pathname === "/api/upload" && method === "POST") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const dataUrl = String(body.dataUrl || "");
      const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!match) {
        return sendJson(res, 400, { error: "仅支持上传 PNG / JPG / WEBP 图片" });
      }
      const ext = match[1] === "jpeg" ? "jpg" : match[1];
      const buffer = Buffer.from(match[2], "base64");
      if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
        return sendJson(res, 400, { error: "图片大小需在 2MB 以内" });
      }
      const filename = `${crypto.randomUUID()}.${ext}`;
      fs.writeFileSync(path.join(uploadsDir, filename), buffer);
      return sendJson(res, 201, { url: `/uploads/${filename}` });
    }

    // ---- Public Stores ----
    if (pathname === "/api/stores" && method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const category = (url.searchParams.get("category") || "all").trim();
      const sort = (url.searchParams.get("sort") || "default").trim();

      const rows = db
        .prepare("SELECT * FROM stores WHERE approved = 1 AND is_open = 1 ORDER BY id ASC")
        .all();
      let list = rows.map(enrichStoreSummary);

      if (category && category !== "all") {
        list = list.filter((s) => s.category === category);
      }
      if (q) {
        list = list.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.tag.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q) ||
            s._allDishText.toLowerCase().includes(q)
        );
      }
      if (sort === "fee") {
        list.sort((a, b) => Number(a.deliveryFee) - Number(b.deliveryFee));
      } else if (sort === "price") {
        list.sort((a, b) => Number(a.minDishPrice) - Number(b.minDishPrice));
      } else if (sort === "rating") {
        list.sort((a, b) => (b.avgRating || 0) - (a.avgRating || 0));
      } else if (sort === "sales") {
        list.sort((a, b) => b.totalSales - a.totalSales);
      }

      const cleaned = list.map(({ _allDishText, ...rest }) => rest);
      return sendJson(res, 200, { stores: cleaned });
    }

    const storeMatch = /^\/api\/stores\/([^/]+)$/.exec(pathname);
    if (storeMatch && method === "GET") {
      const row = resolveStoreByIdOrSlug(decodeURIComponent(storeMatch[1]));
      if (!row) return sendJson(res, 404, { error: "门店不存在" });
      const summary = enrichStoreSummary(row);
      delete summary._allDishText;
      const dishes = db
        .prepare("SELECT * FROM dishes WHERE store_id = ? ORDER BY sort_order ASC, id ASC")
        .all(row.id)
        .map(mapDish);
      const reviews = db
        .prepare(
          `SELECT rv.*, u.display_name AS customer_name
           FROM reviews rv
           JOIN users u ON u.id = rv.customer_id
           WHERE rv.store_id = ?
           ORDER BY rv.created_at DESC
           LIMIT 30`
        )
        .all(row.id)
        .map((r) => ({
          id: r.id,
          orderId: r.order_id,
          customerName: r.customer_name,
          merchantScore: r.merchant_score,
          merchantComment: r.merchant_comment,
          riderScore: r.rider_score,
          riderComment: r.rider_comment,
          createdAt: r.created_at,
        }));
      return sendJson(res, 200, { store: summary, dishes, reviews });
    }

    // ---- Addresses ----
    if (pathname === "/api/addresses" && method === "GET") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const rows = db
        .prepare("SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC")
        .all(auth.user.id);
      return sendJson(res, 200, { addresses: rows.map(mapAddress) });
    }

    if (pathname === "/api/addresses" && method === "POST") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const recipientName = String(body.recipientName || "").trim();
      const phone = String(body.phone || "").trim();
      const addressLine = String(body.addressLine || "").trim();
      const label = String(body.label || "常用").trim();
      const isDefault = Boolean(body.isDefault);
      if (!recipientName || !phone || !addressLine) {
        return sendJson(res, 400, { error: "请完整填写收货人、电话和地址" });
      }
      const existingCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM addresses WHERE user_id = ?")
        .get(auth.user.id).cnt;
      const finalDefault = isDefault || existingCount === 0 ? 1 : 0;
      db.exec("BEGIN");
      try {
        if (finalDefault) {
          db.prepare("UPDATE addresses SET is_default = 0 WHERE user_id = ?").run(auth.user.id);
        }
        const info = db
          .prepare(
            "INSERT INTO addresses (user_id, recipient_name, phone, address_line, label, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
          )
          .run(auth.user.id, recipientName, phone, addressLine, label, finalDefault, Date.now());
        db.exec("COMMIT");
        const created = db.prepare("SELECT * FROM addresses WHERE id = ?").get(Number(info.lastInsertRowid));
        return sendJson(res, 201, { address: mapAddress(created) });
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }

    const addrMatch = /^\/api\/addresses\/(\d+)$/.exec(pathname);
    if (addrMatch && method === "PATCH") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const id = Number(addrMatch[1]);
      const row = db.prepare("SELECT * FROM addresses WHERE id = ? AND user_id = ?").get(id, auth.user.id);
      if (!row) return sendJson(res, 404, { error: "地址不存在" });
      const body = await readJsonBody(req);
      const recipientName = body.recipientName !== undefined ? String(body.recipientName).trim() : row.recipient_name;
      const phone = body.phone !== undefined ? String(body.phone).trim() : row.phone;
      const addressLine = body.addressLine !== undefined ? String(body.addressLine).trim() : row.address_line;
      const label = body.label !== undefined ? String(body.label).trim() : row.label;
      const setDefault = body.isDefault !== undefined ? (body.isDefault ? 1 : 0) : row.is_default;
      if (!recipientName || !phone || !addressLine) {
        return sendJson(res, 400, { error: "收货人、电话和地址不能为空" });
      }
      db.exec("BEGIN");
      try {
        if (setDefault) {
          db.prepare("UPDATE addresses SET is_default = 0 WHERE user_id = ?").run(auth.user.id);
        }
        db.prepare(
          "UPDATE addresses SET recipient_name = ?, phone = ?, address_line = ?, label = ?, is_default = ? WHERE id = ?"
        ).run(recipientName, phone, addressLine, label, setDefault, id);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      const updated = db.prepare("SELECT * FROM addresses WHERE id = ?").get(id);
      return sendJson(res, 200, { address: mapAddress(updated) });
    }

    if (addrMatch && method === "DELETE") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const id = Number(addrMatch[1]);
      const row = db.prepare("SELECT * FROM addresses WHERE id = ? AND user_id = ?").get(id, auth.user.id);
      if (!row) return sendJson(res, 404, { error: "地址不存在" });
      db.prepare("DELETE FROM addresses WHERE id = ?").run(id);
      if (row.is_default) {
        const next = db.prepare("SELECT id FROM addresses WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(auth.user.id);
        if (next) db.prepare("UPDATE addresses SET is_default = 1 WHERE id = ?").run(next.id);
      }
      return sendJson(res, 200, { ok: true });
    }

    // ---- Orders ----
    if (pathname === "/api/orders" && method === "POST") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const storeRow = resolveStoreByIdOrSlug(body.storeId);
      if (!storeRow || !storeRow.approved || !storeRow.is_open) {
        return sendJson(res, 400, { error: "当前门店暂不可下单" });
      }
      const reqItems = Array.isArray(body.items) ? body.items : [];
      if (reqItems.length === 0) {
        return sendJson(res, 400, { error: "请至少选择一道菜品" });
      }

      const dbDishes = db.prepare("SELECT * FROM dishes WHERE store_id = ?").all(storeRow.id);
      const dishMap = new Map(dbDishes.map((d) => [d.id, d]));
      const items = [];
      let foodWei = 0n;
      for (const reqItem of reqItems) {
        const dishId = Number(reqItem.dishId);
        const qty = Number(reqItem.qty);
        if (!Number.isInteger(qty) || qty <= 0 || qty > 99) {
          return sendJson(res, 400, { error: "菜品数量无效" });
        }
        const dish = dishMap.get(dishId);
        if (!dish) return sendJson(res, 400, { error: `菜品 #${dishId} 不存在` });
        if (!dish.in_stock) return sendJson(res, 400, { error: `${dish.name} 已售罄` });
        const unitWei = parseAmountWei(dish.price);
        const subWei = unitWei * BigInt(qty);
        foodWei += subWei;
        items.push({
          dishId: dish.id,
          name: dish.name,
          price: dish.price,
          qty,
          subtotal: formatAmountWei(subWei),
          imageUrl: sanitizeImageUrl(dish.image_url),
        });
      }

      const deliveryWei = parseAmountWei(storeRow.delivery_fee);
      const totalWei = foodWei + deliveryWei;

      let addressSnapshot = null;
      if (body.addressId) {
        const addrRow = db
          .prepare("SELECT * FROM addresses WHERE id = ? AND user_id = ?")
          .get(Number(body.addressId), auth.user.id);
        if (!addrRow) return sendJson(res, 400, { error: "收货地址不存在" });
        addressSnapshot = {
          recipientName: addrRow.recipient_name,
          phone: addrRow.phone,
          addressLine: addrRow.address_line,
          label: addrRow.label,
        };
      } else if (body.addressSnapshot && body.addressSnapshot.addressLine) {
        addressSnapshot = {
          recipientName: String(body.addressSnapshot.recipientName || auth.user.display_name).trim(),
          phone: String(body.addressSnapshot.phone || auth.user.phone).trim(),
          addressLine: String(body.addressSnapshot.addressLine || "").trim(),
          label: String(body.addressSnapshot.label || "临时").trim(),
        };
      }
      if (!addressSnapshot || !addressSnapshot.addressLine) {
        return sendJson(res, 400, { error: "请选择或填写收货地址" });
      }

      const paymentMode = body.paymentMode === "web3" ? "web3" : "sandbox";
      const currency = String(body.currency || "MON").trim().slice(0, 12);
      const chainId = body.chainId ? Number(body.chainId) : null;
      const chainOrderId = body.chainOrderId ? String(body.chainOrderId) : null;
      const txHash = String(body.txHash || "").trim();
      const autoPaySandbox = paymentMode === "sandbox" && body.autoPay !== false;
      const hasWeb3Proof = paymentMode === "web3" && Boolean(txHash);
      const initialStatus = autoPaySandbox || hasWeb3Proof ? "pending" : "pending_payment";
      const now = Date.now();
      const paidAt = initialStatus === "pending" ? now : null;

      const info = db
        .prepare(
          `INSERT INTO orders (
            order_no, customer_id, store_id, merchant_user_id, rider_user_id,
            items_json, note, address_snapshot_json,
            food_amount, delivery_fee, total_amount, currency,
            payment_mode, chain_id, chain_order_id, tx_hash,
            status, self_delivery, dispute_reason, resolution_note,
            delivery_code, created_at, paid_at
          ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', ?, ?, ?)`
        )
        .run(
          makeOrderNo(),
          auth.user.id,
          storeRow.id,
          storeRow.owner_user_id,
          JSON.stringify(items),
          String(body.note || "").trim().slice(0, 200),
          JSON.stringify(addressSnapshot),
          formatAmountWei(foodWei),
          formatAmountWei(deliveryWei),
          formatAmountWei(totalWei),
          currency,
          paymentMode,
          chainId,
          chainOrderId,
          txHash,
          initialStatus,
          random4Code(),
          now,
          paidAt
        );

      const created = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(info.lastInsertRowid));
      return sendJson(res, 201, { order: buildOrderDto(created, auth.user) });
    }

    if (pathname === "/api/orders" && method === "GET") {
      const auth = requireAuth(req, res);
      if (!auth) return;
      autoConfirmExpiredOrders();
      const statusFilter = (url.searchParams.get("status") || "").trim();
      const params = [];
      let where = "";
      if (auth.user.role === "customer") {
        where = "WHERE customer_id = ?";
        params.push(auth.user.id);
      } else if (auth.user.role === "merchant") {
        where = "WHERE merchant_user_id = ?";
        params.push(auth.user.id);
      } else if (auth.user.role === "rider") {
        where = "WHERE rider_user_id = ?";
        params.push(auth.user.id);
      } else {
        where = "WHERE 1 = 1";
      }
      if (statusFilter) {
        where += " AND status = ?";
        params.push(statusFilter);
      }
      const rows = db
        .prepare(`SELECT * FROM orders ${where} ORDER BY id DESC LIMIT 100`)
        .all(...params);
      return sendJson(res, 200, { orders: rows.map((r) => buildOrderDto(r, auth.user)) });
    }

    const orderActionMatch = /^\/api\/orders\/(\d+)(?:\/([a-z-]+))?$/.exec(pathname);
    if (orderActionMatch) {
      const auth = requireAuth(req, res);
      if (!auth) return;
      autoConfirmExpiredOrders();
      const orderId = Number(orderActionMatch[1]);
      const action = orderActionMatch[2] || "";
      const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
      if (!order) return sendJson(res, 404, { error: "订单不存在" });

      const isCustomer = order.customer_id === auth.user.id;
      const isMerchant = order.merchant_user_id === auth.user.id;
      const isRider = order.rider_user_id === auth.user.id;
      const isAdmin = auth.user.role === "admin";

      if (!action && method === "GET") {
        const canViewPool = auth.user.role === "rider" && order.status === "accepted" && !order.self_delivery;
        if (!isCustomer && !isMerchant && !isRider && !isAdmin && !canViewPool) {
          return sendJson(res, 403, { error: "无权查看该订单" });
        }
        return sendJson(res, 200, { order: buildOrderDto(order, auth.user) });
      }

      if (action === "pay" && method === "POST") {
        if (!isCustomer && !isAdmin) return sendJson(res, 403, { error: "仅下单顾客可支付" });
        if (order.status !== "pending_payment") {
          return sendJson(res, 400, { error: "当前订单状态无需支付" });
        }
        const body = await readJsonBody(req);
        const paymentMode = body.paymentMode === "web3" ? "web3" : order.payment_mode;
        const chainId = body.chainId ? Number(body.chainId) : order.chain_id;
        const chainOrderId = body.chainOrderId ? String(body.chainOrderId) : order.chain_order_id;
        const txHash = body.txHash !== undefined ? String(body.txHash).trim() : order.tx_hash;
        db.prepare(
          "UPDATE orders SET status = 'pending', payment_mode = ?, chain_id = ?, chain_order_id = ?, tx_hash = ?, paid_at = ? WHERE id = ?"
        ).run(paymentMode, chainId, chainOrderId, txHash, Date.now(), orderId);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "cancel" && method === "POST") {
        if (!isCustomer && !isAdmin) return sendJson(res, 403, { error: "仅下单顾客或管理员可取消" });
        if (!["pending_payment", "pending"].includes(order.status)) {
          return sendJson(res, 400, { error: "商家接单后无法直接取消" });
        }
        db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(orderId);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "accept" && method === "POST") {
        if (!isMerchant && !isAdmin) return sendJson(res, 403, { error: "仅本店商家可接单" });
        if (order.status !== "pending") return sendJson(res, 400, { error: "订单当前不可接单" });
        const pickupCode = order.pickup_code || random4Code();
        db.prepare("UPDATE orders SET status = 'accepted', accepted_at = ?, pickup_code = ? WHERE id = ?").run(Date.now(), pickupCode, orderId);
        db.prepare("UPDATE stores SET consecutive_rejects = 0 WHERE id = ?").run(order.store_id);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "reject" && method === "POST") {
        if (!isMerchant && !isAdmin) return sendJson(res, 403, { error: "仅本店商家可拒单" });
        if (order.status !== "pending") return sendJson(res, 400, { error: "仅待接单订单可主动拒单" });
        const body = await readJsonBody(req);
        const reason = String(body.reason || "").trim().slice(0, 120);
        if (!reason) return sendJson(res, 400, { error: "请选择或填写拒单原因" });
        db.prepare("UPDATE orders SET status = 'cancelled', reject_reason = ?, refund_bps = 10000, refund_amount = total_amount WHERE id = ?").run(reason, orderId);
        db.prepare("UPDATE stores SET reject_count = reject_count + 1, consecutive_rejects = consecutive_rejects + 1 WHERE id = ?").run(order.store_id);
        const st = db.prepare("SELECT consecutive_rejects FROM stores WHERE id = ?").get(order.store_id);
        let autoPaused = false;
        if (st && st.consecutive_rejects >= 3) {
          db.prepare("UPDATE stores SET is_open = 0 WHERE id = ?").run(order.store_id);
          autoPaused = true;
        }
        return sendJson(res, 200, {
          autoPaused,
          order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user),
        });
      }

      if (action === "self-delivery" && method === "POST") {
        if (!isMerchant && !isAdmin) return sendJson(res, 403, { error: "仅本店商家可操作自配送" });
        if (order.status !== "accepted") return sendJson(res, 400, { error: "请先接单再开启自配送" });
        db.prepare("UPDATE orders SET status = 'delivering', self_delivery = 1, picked_up_at = ? WHERE id = ?").run(Date.now(), orderId);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "claim" && method === "POST") {
        if (auth.user.role !== "rider") return sendJson(res, 403, { error: "仅骑手账号可抢单" });
        const riderRow = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id);
        if (!riderRow || !riderRow.approved) return sendJson(res, 403, { error: "骑手账号未通过审核" });
        if (!riderRow.online) return sendJson(res, 400, { error: "请先切换为开工接单状态" });
        if (order.status !== "accepted" || order.self_delivery) {
          return sendJson(res, 400, { error: "该订单已被抢走或已转为自配送" });
        }
        const depositWei = parseAmountWei(riderRow.deposit_balance || "0");
        const foodWei = parseAmountWei(order.food_amount || "0");
        if (depositWei < foodWei) {
          return sendJson(res, 400, {
            error: `保证金不足：当前 ${riderRow.deposit_balance}，本单需 ≥ ${order.food_amount}，请先补充保证金`,
          });
        }
        const upd = db
          .prepare(
            "UPDATE orders SET status = 'delivering', rider_user_id = ? WHERE id = ? AND status = 'accepted' AND self_delivery = 0"
          )
          .run(auth.user.id, orderId);
        if (!upd.changes) return sendJson(res, 409, { error: "抢单晚了一步，订单已被接走" });
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "pickup" && method === "POST") {
        if (!isRider && !isAdmin) return sendJson(res, 403, { error: "仅本单骑手可确认取餐" });
        if (order.status !== "delivering" || order.self_delivery) return sendJson(res, 400, { error: "当前订单状态不可确认取餐" });
        if (order.picked_up_at) {
          return sendJson(res, 200, { order: buildOrderDto(order, auth.user) });
        }
        const body = await readJsonBody(req);
        const code = String(body.pickupCode || "").trim();
        if (order.pickup_code && code !== order.pickup_code) {
          return sendJson(res, 400, { error: "取餐码不正确，请向商家核对 4 位取餐码" });
        }
        db.prepare("UPDATE orders SET picked_up_at = ? WHERE id = ?").run(Date.now(), orderId);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "incident" && method === "POST") {
        if (!isRider) return sendJson(res, 403, { error: "仅本单骑手可上报配送异常" });
        if (order.status !== "delivering" || order.self_delivery) return sendJson(res, 400, { error: "当前状态不支持上报配送异常" });
        const body = await readJsonBody(req);
        const type = String(body.type || "意外情况").trim().slice(0, 40);
        const note = String(body.note || "").trim().slice(0, 200);
        const photoUrl = sanitizeImageUrl(body.photoUrl);

        if (!order.picked_up_at) {
          // 未取餐：免责释放回抢单池，顾客与商家零损失
          db.prepare(
            "UPDATE orders SET status = 'accepted', rider_user_id = NULL, incident_type = ?, incident_note = ? WHERE id = ?"
          ).run(type, note, orderId);
          return sendJson(res, 200, {
            released: true,
            order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user),
          });
        }

        // 已取餐：餐品毁损/意外，转入争议待平台/保险基金核实处理
        if (!note) return sendJson(res, 400, { error: "已取餐异常请说明现场情况" });
        db.prepare(
          `UPDATE orders
           SET status = 'disputed', dispute_category = 'rider_incident',
               dispute_reason = ?, incident_type = ?, incident_note = ?, incident_photo_url = ?
           WHERE id = ?`
        ).run(`[配送意外/${type}] ${note}`, type, note, photoUrl, orderId);
        db.prepare("UPDATE riders SET incident_count = incident_count + 1 WHERE user_id = ?").run(auth.user.id);
        return sendJson(res, 200, {
          released: false,
          order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user),
        });
      }

      if (action === "deliver" && method === "POST") {
        const canDeliver = (isRider && !order.self_delivery) || (isMerchant && Boolean(order.self_delivery)) || isAdmin;
        if (!canDeliver) return sendJson(res, 403, { error: "仅本单配送方可执行送达" });
        if (order.status !== "delivering") return sendJson(res, 400, { error: "当前订单不在配送中" });
        const body = await readJsonBody(req);
        const deliveryCode = String(body.deliveryCode || "").trim();
        const proofUrl = sanitizeImageUrl(body.proofUrl);

        if (isRider && !order.self_delivery && order.pickup_code && !order.picked_up_at) {
          return sendJson(res, 400, { error: "请先输入取餐码完成取餐确认" });
        }

        const custRow = db.prepare("SELECT require_delivery_code FROM users WHERE id = ?").get(order.customer_id);
        let isHighValue = false;
        try { isHighValue = parseAmountWei(order.food_amount) >= highValueWei; } catch {}
        const strict = Boolean((custRow && custRow.require_delivery_code) || isHighValue);

        if (deliveryCode) {
          if (order.delivery_code && deliveryCode !== order.delivery_code) {
            return sendJson(res, 400, { error: "收货码不正确，请向顾客核对 4 位口令" });
          }
        } else if (strict && !isAdmin) {
          return sendJson(res, 400, { error: "本单为高价值或风控订单，必须核验顾客 4 位收货码" });
        } else if (!proofUrl && !isAdmin) {
          return sendJson(res, 400, { error: "无接触配送请上传送达现场照片，或输入顾客 4 位收货码" });
        }

        const now = Date.now();
        db.prepare(
          "UPDATE orders SET status = 'delivered', delivered_at = ?, auto_confirm_at = ?, delivery_proof_url = ? WHERE id = ?"
        ).run(now, now + autoConfirmMs, proofUrl, orderId);
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "confirm" && method === "POST") {
        if (!isCustomer && !isAdmin) return sendJson(res, 403, { error: "仅下单顾客可确认收货" });
        if (order.status !== "delivered") return sendJson(res, 400, { error: "等待配送完成后再确认收货" });
        completeOrderInternal(order, Date.now());
        return sendJson(res, 200, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }

      if (action === "dispute" && method === "POST") {
        if (!isCustomer && !isMerchant && !isRider) return sendJson(res, 403, { error: "无权发起争议" });
        if (!["accepted", "delivering", "delivered", "completed"].includes(order.status)) {
          return sendJson(res, 400, { error: "当前状态不支持发起争议" });
        }
        const body = await readJsonBody(req);
        const category = ["not_received", "quality_defect", "food_safety", "rider_incident", "other"].includes(body.category)
          ? body.category
          : "other";
        const reason = String(body.reason || "").trim().slice(0, 300);
        if (!reason) return sendJson(res, 400, { error: "请填写争议原因" });
        const rawUrls = Array.isArray(body.evidenceUrls) ? body.evidenceUrls : [];
        const evidenceUrls = rawUrls.map(sanitizeImageUrl).filter(Boolean).slice(0, 3);

        db.prepare(
          "UPDATE orders SET status = 'disputed', dispute_category = ?, dispute_reason = ?, dispute_evidence_urls = ? WHERE id = ?"
        ).run(category, reason, JSON.stringify(evidenceUrls), orderId);

        let customerStrictTriggered = false;
        let storeCircuitBreaker = false;
        if (isCustomer) {
          db.prepare("UPDATE users SET dispute_count = dispute_count + 1 WHERE id = ?").run(auth.user.id);
          const u = db.prepare("SELECT dispute_count FROM users WHERE id = ?").get(auth.user.id);
          if (u && u.dispute_count >= 2) {
            db.prepare("UPDATE users SET require_delivery_code = 1 WHERE id = ?").run(auth.user.id);
            customerStrictTriggered = true;
          }
        }
        if (category === "food_safety") {
          db.prepare("UPDATE stores SET food_safety_flags = food_safety_flags + 1 WHERE id = ?").run(order.store_id);
          const st = db.prepare("SELECT food_safety_flags FROM stores WHERE id = ?").get(order.store_id);
          if (st && st.food_safety_flags >= 2) {
            db.prepare("UPDATE stores SET is_open = 0 WHERE id = ?").run(order.store_id);
            storeCircuitBreaker = true;
          }
        }
        return sendJson(res, 200, {
          customerStrictTriggered,
          storeCircuitBreaker,
          order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user),
        });
      }

      if (action === "review" && method === "POST") {
        if (!isCustomer) return sendJson(res, 403, { error: "仅下单顾客可评价" });
        if (order.status !== "completed") return sendJson(res, 400, { error: "订单完成后才能评价" });
        if (db.prepare("SELECT 1 FROM reviews WHERE order_id = ?").get(orderId)) {
          return sendJson(res, 409, { error: "该订单已评价过" });
        }
        const body = await readJsonBody(req);
        const merchantScore = Number(body.merchantScore);
        if (!Number.isInteger(merchantScore) || merchantScore < 1 || merchantScore > 5) {
          return sendJson(res, 400, { error: "商家评分需为 1–5 分整数" });
        }
        const merchantComment = String(body.merchantComment || "").trim().slice(0, 200);
        const hasRider = Boolean(order.rider_user_id && !order.self_delivery);
        let riderScore = null;
        let riderComment = "";
        if (hasRider && body.riderScore !== undefined && body.riderScore !== null && body.riderScore !== "") {
          const rs = Number(body.riderScore);
          if (!Number.isInteger(rs) || rs < 1 || rs > 5) {
            return sendJson(res, 400, { error: "骑手评分需为 1–5 分整数" });
          }
          riderScore = rs;
          riderComment = String(body.riderComment || "").trim().slice(0, 200);
        }
        db.prepare(
          `INSERT INTO reviews (order_id, store_id, customer_id, rider_user_id, merchant_score, merchant_comment, rider_score, rider_comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          orderId,
          order.store_id,
          auth.user.id,
          hasRider ? order.rider_user_id : null,
          merchantScore,
          merchantComment,
          riderScore,
          riderComment,
          Date.now()
        );
        return sendJson(res, 201, { order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user) });
      }
    }

    // ---- Merchant Workbench ----
    if (pathname === "/api/merchant/store" && method === "GET") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT * FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 404, { error: "尚未创建门店资料" });
      const summary = enrichStoreSummary(s);
      delete summary._allDishText;
      return sendJson(res, 200, { store: summary });
    }

    if (pathname === "/api/merchant/store" && method === "PUT") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT * FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 404, { error: "尚未创建门店资料" });
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : s.name;
      const category = body.category !== undefined ? String(body.category).trim() : s.category;
      const tag = body.tag !== undefined ? String(body.tag).trim() : s.tag;
      const description = body.description !== undefined ? String(body.description).trim() : s.description;
      const deliveryFee = body.deliveryFee !== undefined ? String(body.deliveryFee).trim() : s.delivery_fee;
      const walletAddress = body.walletAddress !== undefined ? String(body.walletAddress).trim() : s.wallet_address;
      const coverImage = body.coverImage !== undefined ? sanitizeImageUrl(body.coverImage) : s.cover_image;
      const isOpen = body.isOpen !== undefined ? (body.isOpen ? 1 : 0) : s.is_open;
      if (!name) return sendJson(res, 400, { error: "店名不能为空" });
      try {
        parseAmountWei(deliveryFee);
      } catch {
        return sendJson(res, 400, { error: "配送费格式无效" });
      }
      db.prepare(
        `UPDATE stores
         SET name = ?, category = ?, tag = ?, description = ?, delivery_fee = ?, wallet_address = ?, cover_image = ?, is_open = ?
         WHERE id = ?`
      ).run(name, category || "sichuan", tag, description, deliveryFee, walletAddress, coverImage, isOpen, s.id);
      if (body.walletAddress !== undefined) {
        db.prepare("UPDATE users SET wallet_address = ? WHERE id = ?").run(walletAddress, auth.user.id);
      }
      const updated = enrichStoreSummary(db.prepare("SELECT * FROM stores WHERE id = ?").get(s.id));
      delete updated._allDishText;
      return sendJson(res, 200, { store: updated });
    }

    if (pathname === "/api/merchant/dishes" && method === "GET") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT id FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 200, { dishes: [] });
      const rows = db.prepare("SELECT * FROM dishes WHERE store_id = ? ORDER BY sort_order ASC, id ASC").all(s.id);
      return sendJson(res, 200, { dishes: rows.map(mapDish) });
    }

    if (pathname === "/api/merchant/dishes" && method === "POST") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT id FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 404, { error: "门店不存在" });
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const price = String(body.price || "").trim();
      if (!name) return sendJson(res, 400, { error: "菜品名称不能为空" });
      try {
        if (parseAmountWei(price) <= 0n) throw new Error();
      } catch {
        return sendJson(res, 400, { error: "菜品价格须大于 0" });
      }
      const info = db
        .prepare(
          `INSERT INTO dishes (store_id, name, category_group, description, price, image_url, in_stock, sales_count, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          s.id,
          name,
          String(body.categoryGroup || "招牌菜").trim(),
          String(body.description || "").trim(),
          price,
          sanitizeImageUrl(body.imageUrl),
          body.inStock === false ? 0 : 1,
          Number(body.sortOrder || 0),
          Date.now()
        );
      const created = db.prepare("SELECT * FROM dishes WHERE id = ?").get(Number(info.lastInsertRowid));
      return sendJson(res, 201, { dish: mapDish(created) });
    }

    const dishMatch = /^\/api\/merchant\/dishes\/(\d+)$/.exec(pathname);
    if (dishMatch && method === "PATCH") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT id FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 404, { error: "门店不存在" });
      const dishId = Number(dishMatch[1]);
      const d = db.prepare("SELECT * FROM dishes WHERE id = ? AND store_id = ?").get(dishId, s.id);
      if (!d) return sendJson(res, 404, { error: "菜品不存在" });
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : d.name;
      const categoryGroup = body.categoryGroup !== undefined ? String(body.categoryGroup).trim() : d.category_group;
      const description = body.description !== undefined ? String(body.description).trim() : d.description;
      const price = body.price !== undefined ? String(body.price).trim() : d.price;
      const imageUrl = body.imageUrl !== undefined ? sanitizeImageUrl(body.imageUrl) : d.image_url;
      const inStock = body.inStock !== undefined ? (body.inStock ? 1 : 0) : d.in_stock;
      const sortOrder = body.sortOrder !== undefined ? Number(body.sortOrder) : d.sort_order;
      if (!name) return sendJson(res, 400, { error: "菜品名称不能为空" });
      try {
        if (parseAmountWei(price) <= 0n) throw new Error();
      } catch {
        return sendJson(res, 400, { error: "菜品价格须大于 0" });
      }
      db.prepare(
        `UPDATE dishes
         SET name = ?, category_group = ?, description = ?, price = ?, image_url = ?, in_stock = ?, sort_order = ?
         WHERE id = ?`
      ).run(name, categoryGroup || "招牌菜", description, price, imageUrl, inStock, sortOrder, dishId);
      return sendJson(res, 200, { dish: mapDish(db.prepare("SELECT * FROM dishes WHERE id = ?").get(dishId)) });
    }

    if (dishMatch && method === "DELETE") {
      const auth = requireAuth(req, res, ["merchant"]);
      if (!auth) return;
      const s = db.prepare("SELECT id FROM stores WHERE owner_user_id = ?").get(auth.user.id);
      if (!s) return sendJson(res, 404, { error: "门店不存在" });
      const dishId = Number(dishMatch[1]);
      const del = db.prepare("DELETE FROM dishes WHERE id = ? AND store_id = ?").run(dishId, s.id);
      if (!del.changes) return sendJson(res, 404, { error: "菜品不存在" });
      return sendJson(res, 200, { ok: true });
    }

    // ---- Rider Workbench ----
    if (pathname === "/api/rider/profile" && method === "GET") {
      const auth = requireAuth(req, res, ["rider"]);
      if (!auth) return;
      const r = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id);
      if (!r) return sendJson(res, 404, { error: "骑手档案不存在" });
      const ratingAgg = db
        .prepare("SELECT COUNT(*) AS cnt, AVG(rider_score) AS avg_score FROM reviews WHERE rider_user_id = ? AND rider_score IS NOT NULL")
        .get(auth.user.id);
      return sendJson(res, 200, {
        rider: {
          ...mapRider(r),
          avgRating: ratingAgg && ratingAgg.cnt > 0 ? Number(Number(ratingAgg.avg_score).toFixed(1)) : null,
          ratingCount: ratingAgg ? Number(ratingAgg.cnt) : 0,
        },
      });
    }

    if (pathname === "/api/rider/profile" && method === "PUT") {
      const auth = requireAuth(req, res, ["rider"]);
      if (!auth) return;
      const r = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id);
      if (!r) return sendJson(res, 404, { error: "骑手档案不存在" });
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : r.name;
      const vehicle = body.vehicle !== undefined ? String(body.vehicle).trim() : r.vehicle;
      const serviceArea = body.serviceArea !== undefined ? String(body.serviceArea).trim() : r.service_area;
      const walletAddress = body.walletAddress !== undefined ? String(body.walletAddress).trim() : r.wallet_address;
      const online = body.online !== undefined ? (body.online ? 1 : 0) : r.online;
      if (!name) return sendJson(res, 400, { error: "骑手昵称不能为空" });
      db.prepare(
        "UPDATE riders SET name = ?, vehicle = ?, service_area = ?, wallet_address = ?, online = ? WHERE user_id = ?"
      ).run(name, vehicle || "电动车", serviceArea, walletAddress, online, auth.user.id);
      if (body.walletAddress !== undefined) {
        db.prepare("UPDATE users SET wallet_address = ? WHERE id = ?").run(walletAddress, auth.user.id);
      }
      if (body.name !== undefined) {
        db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(name, auth.user.id);
      }
      return sendJson(res, 200, { rider: mapRider(db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id)) });
    }

    if (pathname === "/api/rider/deposit" && method === "POST") {
      const auth = requireAuth(req, res, ["rider"]);
      if (!auth) return;
      const r = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id);
      if (!r) return sendJson(res, 404, { error: "骑手档案不存在" });
      const body = await readJsonBody(req);
      const addRaw = String(body.amount || "0.05").trim();
      let addWei;
      try {
        addWei = parseAmountWei(addRaw);
        if (addWei <= 0n || addWei > parseAmountWei("10")) throw new Error();
      } catch {
        return sendJson(res, 400, { error: "充值金额须在 0 到 10 之间" });
      }
      const nextWei = parseAmountWei(r.deposit_balance || "0") + addWei;
      db.prepare("UPDATE riders SET deposit_balance = ? WHERE user_id = ?").run(formatAmountWei(nextWei), auth.user.id);
      return sendJson(res, 200, { rider: mapRider(db.prepare("SELECT * FROM riders WHERE user_id = ?").get(auth.user.id)) });
    }

    if (pathname === "/api/rider/pool" && method === "GET") {
      const auth = requireAuth(req, res, ["rider"]);
      if (!auth) return;
      const rows = db
        .prepare("SELECT * FROM orders WHERE status = 'accepted' AND self_delivery = 0 ORDER BY accepted_at ASC, id ASC LIMIT 50")
        .all();
      return sendJson(res, 200, { orders: rows.map((r) => buildOrderDto(r, auth.user)) });
    }

    // ---- Admin Console ----
    if (pathname === "/api/admin/overview" && method === "GET") {
      const auth = requireAuth(req, res, ["admin"]);
      if (!auth) return;
      autoConfirmExpiredOrders();
      const userCount = db.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
      const storeRows = db.prepare("SELECT * FROM stores ORDER BY id DESC").all();
      const riderRows = db.prepare("SELECT * FROM riders ORDER BY id DESC").all();
      const orderRows = db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 100").all();
      const totalOrders = db.prepare("SELECT COUNT(*) AS cnt FROM orders").get().cnt;
      const completedOrders = db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status = 'completed'").get().cnt;
      const disputedOrders = db.prepare("SELECT COUNT(*) AS cnt FROM orders WHERE status = 'disputed'").get().cnt;
      const statusRows = db.prepare("SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status").all();
      const byStatus = {};
      for (const r of statusRows) byStatus[r.status] = r.cnt;
      return sendJson(res, 200, {
        stats: {
          userCount,
          storeCount: storeRows.length,
          riderCount: riderRows.length,
          totalOrders,
          completedOrders,
          disputedOrders,
          byStatus,
        },
        stores: storeRows.map((s) => {
          const sum = enrichStoreSummary(s);
          delete sum._allDishText;
          return sum;
        }),
        riders: riderRows.map(mapRider),
        orders: orderRows.map((r) => buildOrderDto(r, auth.user)),
      });
    }

    const adminStoreMatch = /^\/api\/admin\/stores\/(\d+)\/approval$/.exec(pathname);
    if (adminStoreMatch && method === "PATCH") {
      const auth = requireAuth(req, res, ["admin"]);
      if (!auth) return;
      const storeId = Number(adminStoreMatch[1]);
      const body = await readJsonBody(req);
      const upd = db.prepare("UPDATE stores SET approved = ? WHERE id = ?").run(body.approved ? 1 : 0, storeId);
      if (!upd.changes) return sendJson(res, 404, { error: "门店不存在" });
      return sendJson(res, 200, { store: mapStore(db.prepare("SELECT * FROM stores WHERE id = ?").get(storeId)) });
    }

    const adminRiderMatch = /^\/api\/admin\/riders\/(\d+)\/approval$/.exec(pathname);
    if (adminRiderMatch && method === "PATCH") {
      const auth = requireAuth(req, res, ["admin"]);
      if (!auth) return;
      const riderId = Number(adminRiderMatch[1]);
      const body = await readJsonBody(req);
      const upd = db.prepare("UPDATE riders SET approved = ? WHERE id = ?").run(body.approved ? 1 : 0, riderId);
      if (!upd.changes) return sendJson(res, 404, { error: "骑手不存在" });
      return sendJson(res, 200, { rider: mapRider(db.prepare("SELECT * FROM riders WHERE id = ?").get(riderId)) });
    }

    const adminResolveMatch = /^\/api\/admin\/orders\/(\d+)\/resolve$/.exec(pathname);
    if (adminResolveMatch && method === "POST") {
      const auth = requireAuth(req, res, ["admin"]);
      if (!auth) return;
      const orderId = Number(adminResolveMatch[1]);
      const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
      if (!order) return sendJson(res, 404, { error: "订单不存在" });
      if (order.status !== "disputed") return sendJson(res, 400, { error: "仅支持裁决争议中订单" });
      const body = await readJsonBody(req);
      let refundBps;
      if (body.refundBps !== undefined && body.refundBps !== null && body.refundBps !== "") {
        refundBps = Number(body.refundBps);
        if (!Number.isInteger(refundBps) || refundBps < 0 || refundBps > 10000) {
          return sendJson(res, 400, { error: "退款比例须为 0–10000 基点整数" });
        }
      } else {
        refundBps = body.resolution === "complete" ? 0 : 10000;
      }
      const totalWei = parseAmountWei(order.total_amount || "0");
      const refundWei = (totalWei * BigInt(refundBps)) / 10000n;
      const refundAmount = formatAmountWei(refundWei);
      const nextStatus = refundBps === 10000 ? "cancelled" : "completed";
      const note = String(body.note || "").trim().slice(0, 300);

      let slashedAmount = "0";
      db.exec("BEGIN");
      try {
        db.prepare(
          "UPDATE orders SET status = ?, refund_bps = ?, refund_amount = ?, resolution_note = ?, completed_at = ? WHERE id = ?"
        ).run(
          nextStatus,
          refundBps,
          refundAmount,
          note || `管理员裁决：退款 ${(refundBps / 100).toFixed(0)}%（${refundAmount} ${order.currency}）`,
          Date.now(),
          orderId
        );
        if (body.slashRiderDeposit && order.rider_user_id) {
          const riderRow = db.prepare("SELECT * FROM riders WHERE user_id = ?").get(order.rider_user_id);
          if (riderRow) {
            const depWei = parseAmountWei(riderRow.deposit_balance || "0");
            const penaltyWei = parseAmountWei(order.food_amount || "0");
            const deductWei = depWei < penaltyWei ? depWei : penaltyWei;
            slashedAmount = formatAmountWei(deductWei);
            const remainWei = depWei - deductWei;
            db.prepare(
              "UPDATE riders SET deposit_balance = ?, violation_count = violation_count + 1, approved = CASE WHEN ? THEN 0 ELSE approved END WHERE user_id = ?"
            ).run(formatAmountWei(remainWei), body.banRider ? 1 : 0, order.rider_user_id);
          }
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return sendJson(res, 200, {
        slashedAmount,
        order: buildOrderDto(db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId), auth.user),
      });
    }

    return sendJson(res, 404, { error: "接口不存在" });
  }

  function serveStaticFile(res, baseDir, relPath) {
    const resolvedBase = path.resolve(baseDir);
    const target = path.resolve(resolvedBase, relPath);
    if (!target.startsWith(resolvedBase + path.sep) && target !== resolvedBase) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    fs.readFile(target, (err, content) => {
      if (err) {
        res.writeHead(err.code === "ENOENT" ? 404 : 500).end(err.code === "ENOENT" ? "Not found" : "Server error");
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": baseDir === uploadsDir ? "public, max-age=3600" : "no-store",
      });
      res.end(content);
    });
  }

  const server = http.createServer(async (req, res) => {
    let url;
    let pathname;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end("Bad request");
      return;
    }

    if (pathname.startsWith("/api/")) {
      try {
        await handleApi(req, res, pathname, url);
      } catch (err) {
        const status = Number(err.status) || 500;
        if (status >= 500) console.error("[API ERROR]", pathname, err);
        if (!res.headersSent) {
          sendJson(res, status, { error: err.message || "服务器内部错误" });
        }
      }
      return;
    }

    if (pathname === "/order-abi.js") {
      const bundle = loadAbiBundle(rootDir);
      if (!bundle) {
        res.writeHead(503).end("Run npx hardhat compile first");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME_TYPES[".js"], "Cache-Control": "no-store" });
      res.end(bundle);
      return;
    }

    if (pathname === "/ethers.umd.min.js") {
      const bundlePath = path.resolve(path.dirname(require.resolve("ethers")), "../dist/ethers.umd.min.js");
      fs.readFile(bundlePath, (err, data) => {
        if (err) {
          res.writeHead(503).end("Run npm ci first");
          return;
        }
        res.writeHead(200, { "Content-Type": MIME_TYPES[".js"], "Cache-Control": "no-store" }).end(data);
      });
      return;
    }

    if (pathname.startsWith("/uploads/")) {
      serveStaticFile(res, uploadsDir, pathname.slice("/uploads/".length));
      return;
    }

    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    serveStaticFile(res, frontendDir, rel);
  });

  server.closeDb = () => {
    clearInterval(autoConfirmTimer);
    try {
      db.close();
    } catch {}
  };

  return { server, db };
}

module.exports = { createApp };
