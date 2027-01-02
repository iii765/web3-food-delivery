// 共享前端 REST API 客户端（支持 Cookie 会话与 Bearer 兜底、XSS 转义、图片上传）
(function (root) {
  const BASE_PATH =
    typeof location !== "undefined" && location.href
      ? new URL("./", location.href).pathname.replace(/\/+$/, "")
      : "";

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeImgUrl(url) {
    const s = String(url ?? "").trim();
    if (!s) return "";
    if (s.startsWith("/uploads/") && !s.includes("..")) return `${BASE_PATH}${s}`;
    if (s.startsWith("uploads/") && !s.includes("..")) return `${BASE_PATH}/${s}`;
    if (/^https?:\/\/.+/i.test(s)) return s;
    return "";
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    let body = options.body;
    if (body && typeof body === "object" && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const target = path.startsWith("/") ? `${BASE_PATH}${path}` : path;
    const resp = await fetch(target, {
      credentials: "same-origin",
      ...options,
      headers,
      body,
    });
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${resp.status}` };
    }
    if (!resp.ok) {
      const err = new Error(data.error || `请求失败 (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  async function uploadImage(file) {
    if (!file) throw new Error("请选择图片文件");
    if (file.size > 2 * 1024 * 1024) throw new Error("图片大小需在 2MB 以内");
    const dataUrl = await fileToDataUrl(file);
    return request("/api/upload", { method: "POST", body: { dataUrl } });
  }

  function formatOrderTime(ms) {
    if (!ms) return "--";
    return new Date(Number(ms)).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const ORDER_STATUS_META = {
    pending_payment: { label: "待支付", cls: "status-Pending" },
    pending: { label: "待接单", cls: "status-Pending" },
    accepted: { label: "已接单 · 待抢单", cls: "status-Accepted" },
    delivering: { label: "配送中", cls: "status-Delivering" },
    delivered: { label: "已送达 · 待确认", cls: "status-Delivered" },
    completed: { label: "已完成", cls: "status-Completed" },
    cancelled: { label: "已取消", cls: "status-Cancelled" },
    disputed: { label: "争议中", cls: "status-Disputed" },
  };

  function statusMeta(status) {
    return ORDER_STATUS_META[status] || { label: status || "未知", cls: "status-Pending" };
  }

  function getActiveAddressId(userId) {
    if (!userId || typeof localStorage === "undefined") return null;
    try {
      const val = localStorage.getItem(`wf_active_addr_${userId}`);
      return val && /^\d+$/.test(val) ? Number(val) : null;
    } catch {
      return null;
    }
  }

  function setActiveAddressId(userId, addrId) {
    if (!userId || typeof localStorage === "undefined") return;
    try {
      if (addrId) localStorage.setItem(`wf_active_addr_${userId}`, String(addrId));
      else localStorage.removeItem(`wf_active_addr_${userId}`);
    } catch {}
  }

  function initPasswordToggles(rootEl) {
    if (typeof document === "undefined") return;
    const scope = rootEl || document;
    const art = typeof window !== "undefined" ? window.WEB3_FOOD_ART : null;
    const eyeSvg = (open) => {
      if (art && typeof art.icon === "function") return art.icon(open ? "eyeOff" : "eye", 18);
      return open
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15.4 15.4 0 0 1-3.1 3.9M6.2 6.2A16.1 16.1 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.7 0 3.2-.4 4.5-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M4 4l16 16"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>';
    };
    scope.querySelectorAll('input[type="password"]').forEach((input) => {
      if (input.dataset.pwdEnhanced === "1") return;
      input.dataset.pwdEnhanced = "1";
      const wrap = document.createElement("div");
      wrap.className = "pwd-wrap";
      const parent = input.parentNode;
      if (!parent) return;
      // 保留内联宽度样式到外层容器，避免破坏 admin.html 的横排登录框
      if (input.style && input.style.width) {
        wrap.style.width = input.style.width;
        input.style.width = "100%";
      }
      parent.insertBefore(wrap, input);
      wrap.appendChild(input);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pwd-toggle";
      btn.setAttribute("aria-label", "显示密码");
      btn.title = "显示密码";
      btn.innerHTML = eyeSvg(false);
      btn.addEventListener("click", () => {
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
        btn.title = show ? "隐藏密码" : "显示密码";
        btn.innerHTML = eyeSvg(show);
      });
      wrap.appendChild(btn);
    });
  }

  const api = {
    esc,
    safeImgUrl,
    request,
    uploadImage,
    formatOrderTime,
    statusMeta,
    getActiveAddressId,
    setActiveAddressId,
    initPasswordToggles,
    // Auth
    me: () => request("/api/auth/me"),
    login: (payload) => request("/api/auth/login", { method: "POST", body: payload }),
    register: (payload) => request("/api/auth/register", { method: "POST", body: payload }),
    logout: () => request("/api/auth/logout", { method: "POST" }),
    updateProfile: (payload) => request("/api/auth/profile", { method: "PATCH", body: payload }),
    // Stores
    getStores: (params = {}) => {
      const qs = new URLSearchParams();
      if (params.q) qs.set("q", params.q);
      if (params.category) qs.set("category", params.category);
      if (params.sort) qs.set("sort", params.sort);
      const query = qs.toString();
      return request(`/api/stores${query ? "?" + query : ""}`);
    },
    getStoreDetail: (idOrSlug) => request(`/api/stores/${encodeURIComponent(idOrSlug)}`),
    // Addresses
    getAddresses: () => request("/api/addresses"),
    createAddress: (payload) => request("/api/addresses", { method: "POST", body: payload }),
    updateAddress: (id, payload) => request(`/api/addresses/${id}`, { method: "PATCH", body: payload }),
    deleteAddress: (id) => request(`/api/addresses/${id}`, { method: "DELETE" }),
    // Orders
    createOrder: (payload) => request("/api/orders", { method: "POST", body: payload }),
    payOrder: (id, payload) => request(`/api/orders/${id}/pay`, { method: "POST", body: payload }),
    getOrders: (status) => request(`/api/orders${status ? "?status=" + encodeURIComponent(status) : ""}`),
    getOrder: (id) => request(`/api/orders/${id}`),
    cancelOrder: (id) => request(`/api/orders/${id}/cancel`, { method: "POST" }),
    acceptOrder: (id) => request(`/api/orders/${id}/accept`, { method: "POST" }),
    rejectOrder: (id, reason) => request(`/api/orders/${id}/reject`, { method: "POST", body: { reason } }),
    selfDelivery: (id) => request(`/api/orders/${id}/self-delivery`, { method: "POST" }),
    claimOrder: (id) => request(`/api/orders/${id}/claim`, { method: "POST" }),
    pickupOrder: (id, pickupCode) => request(`/api/orders/${id}/pickup`, { method: "POST", body: { pickupCode } }),
    reportIncident: (id, payload) => request(`/api/orders/${id}/incident`, { method: "POST", body: payload }),
    deliverOrder: (id, payload = {}) => request(`/api/orders/${id}/deliver`, { method: "POST", body: payload }),
    confirmOrder: (id) => request(`/api/orders/${id}/confirm`, { method: "POST" }),
    disputeOrder: (id, payload) =>
      request(`/api/orders/${id}/dispute`, {
        method: "POST",
        body: typeof payload === "string" ? { reason: payload } : payload,
      }),
    reviewOrder: (id, payload) => request(`/api/orders/${id}/review`, { method: "POST", body: payload }),
    // Merchant
    getMerchantStore: () => request("/api/merchant/store"),
    updateMerchantStore: (payload) => request("/api/merchant/store", { method: "PUT", body: payload }),
    getMerchantDishes: () => request("/api/merchant/dishes"),
    createDish: (payload) => request("/api/merchant/dishes", { method: "POST", body: payload }),
    updateDish: (id, payload) => request(`/api/merchant/dishes/${id}`, { method: "PATCH", body: payload }),
    deleteDish: (id) => request(`/api/merchant/dishes/${id}`, { method: "DELETE" }),
    // Rider
    getRiderProfile: () => request("/api/rider/profile"),
    updateRiderProfile: (payload) => request("/api/rider/profile", { method: "PUT", body: payload }),
    topupRiderDeposit: (amount) => request("/api/rider/deposit", { method: "POST", body: { amount } }),
    getRiderPool: () => request("/api/rider/pool"),
    // Admin
    getAdminOverview: () => request("/api/admin/overview"),
    setStoreApproval: (id, approved) =>
      request(`/api/admin/stores/${id}/approval`, { method: "PATCH", body: { approved } }),
    setRiderApproval: (id, approved) =>
      request(`/api/admin/riders/${id}/approval`, { method: "PATCH", body: { approved } }),
    resolveAdminOrder: (id, payload) =>
      request(`/api/admin/orders/${id}/resolve`, { method: "POST", body: payload }),
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    root.WEB3_FOOD_API = api;
    if (typeof document !== "undefined") {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => initPasswordToggles());
      } else {
        initPasswordToggles();
      }
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
