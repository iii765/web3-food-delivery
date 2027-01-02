const { expect } = require("chai");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../server/app");

describe("v4 全栈后端 REST + SQLite", function () {
  let tmpDir;
  let server;
  let base;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "web3-food-api-"));
    const app = createApp({
      dbPath: path.join(tmpDir, "app.sqlite"),
      uploadsDir: path.join(tmpDir, "uploads"),
      frontendDir: path.resolve(__dirname, "..", "frontend"),
    });
    server = app.server;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    server.closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function req(p, { method = "GET", body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${base}${p}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  async function login(username, password = "123456") {
    const r = await req("/api/auth/login", { method: "POST", body: { username, password } });
    expect(r.status).to.equal(200);
    return r.data.token;
  }

  it("初始种子包含 3 家门店 13 道菜，支持搜索、分类与排序", async () => {
    const all = await req("/api/stores");
    expect(all.status).to.equal(200);
    expect(all.data.stores).to.have.length(3);
    const totalDishes = all.data.stores.reduce((s, st) => s + st.dishCount, 0);
    expect(totalDishes).to.equal(13);

    const search = await req("/api/stores?q=" + encodeURIComponent("宫保鸡丁"));
    expect(search.data.stores).to.have.length(1);
    expect(search.data.stores[0].slug).to.equal("sichuan-bistro");

    const tea = await req("/api/stores?category=tea");
    expect(tea.data.stores).to.have.length(1);
    expect(tea.data.stores[0].slug).to.equal("onchain-tea");

    const detail = await req("/api/stores/sichuan-bistro");
    expect(detail.status).to.equal(200);
    expect(detail.data.dishes).to.have.length(5);
  });

  it("未登录拦截 401，跨角色访问返回 403，地址簿增删改默认地址正常", async () => {
    expect((await req("/api/addresses")).status).to.equal(401);
    expect((await req("/api/merchant/dishes")).status).to.equal(401);

    const custToken = await login("user1");
    expect((await req("/api/auth/login", { method: "POST", body: { username: "User1", password: "123456" } })).status).to.equal(200);
    expect((await req("/api/auth/register", { method: "POST", body: { username: "USER1", password: "password123", role: "customer" } })).status).to.equal(409);
    expect((await req("/api/merchant/dishes", { token: custToken })).status).to.equal(403);
    expect((await req("/api/admin/overview", { token: custToken })).status).to.equal(403);

    const list1 = await req("/api/addresses", { token: custToken });
    expect(list1.data.addresses).to.have.length(2);

    const created = await req("/api/addresses", {
      method: "POST",
      token: custToken,
      body: { recipientName: "小李", phone: "13900001111", addressLine: "国贸三期 B1", label: "公司", isDefault: true },
    });
    expect(created.status).to.equal(201);
    expect(created.data.address.isDefault).to.equal(true);

    const del = await req(`/api/addresses/${created.data.address.id}`, { method: "DELETE", token: custToken });
    expect(del.status).to.equal(200);
  });

  it("商家注册开店、上传本地图片、零 Gas 增删改菜品立即对外可见", async () => {
    const reg = await req("/api/auth/register", {
      method: "POST",
      body: {
        username: "noodle_king",
        password: "password123",
        role: "merchant",
        storeName: "老李牛肉面",
        category: "sichuan",
        storeTag: "手工拉面",
      },
    });
    expect(reg.status).to.equal(201);
    const token = reg.data.token;

    // 1x1 透明 PNG
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await req("/api/upload", { method: "POST", token, body: { dataUrl: tinyPng } });
    expect(up.status).to.equal(201);
    expect(up.data.url).to.match(/^\/uploads\/.+\.png$/);

    const imgResp = await fetch(`${base}${up.data.url}`);
    expect(imgResp.status).to.equal(200);

    const add = await req("/api/merchant/dishes", {
      method: "POST",
      token,
      body: { name: "招牌红烧牛肉面", price: "0.015", categoryGroup: "主食", description: "大块牛肉", imageUrl: up.data.url },
    });
    expect(add.status).to.equal(201);

    const stores = await req("/api/stores?q=" + encodeURIComponent("老李牛肉面"));
    expect(stores.data.stores).to.have.length(1);
    expect(stores.data.stores[0].previewDishes[0].imageUrl).to.equal(up.data.url);

    // 下架售罄
    const patch = await req(`/api/merchant/dishes/${add.data.dish.id}`, {
      method: "PATCH",
      token,
      body: { inStock: false },
    });
    expect(patch.data.dish.inStock).to.equal(false);

    const del = await req(`/api/merchant/dishes/${add.data.dish.id}`, { method: "DELETE", token });
    expect(del.status).to.equal(200);
  });

  it("完整业务闭环：服务端防篡改计价 → 商家接单 → 骑手抢单送达 → 顾客确认与评价更新销量评分", async () => {
    const custToken = await login("user1");
    const mToken = await login("sichuan");
    const rToken = await login("rider1");

    const storeRes = await req("/api/stores/sichuan-bistro");
    const dish = storeRes.data.dishes.find((d) => d.name === "宫保鸡丁盖饭");
    const addrs = await req("/api/addresses", { token: custToken });

    // 即使客户端恶意传入虚假价格，服务端仍按数据库价格重算
    const orderRes = await req("/api/orders", {
      method: "POST",
      token: custToken,
      body: {
        storeId: "sichuan-bistro",
        items: [{ dishId: dish.id, qty: 2, price: "0.0001" }],
        addressId: addrs.data.addresses[0].id,
        note: "少辣",
        paymentMode: "sandbox",
      },
    });
    expect(orderRes.status).to.equal(201);
    expect(orderRes.data.order.foodAmount).to.equal("0.024");
    expect(orderRes.data.order.deliveryFee).to.equal("0.002");
    expect(orderRes.data.order.totalAmount).to.equal("0.026");
    expect(orderRes.data.order.status).to.equal("pending");

    const oid = orderRes.data.order.id;

    // 商家接单（生成 4 位取餐码）
    const acc = await req(`/api/orders/${oid}/accept`, { method: "POST", token: mToken });
    expect(acc.data.order.status).to.equal("accepted");
    expect(acc.data.order.pickupCode).to.match(/^\d{4}$/);

    // 骑手抢单大厅可见并抢单（骑手接口绝不能看到顾客收货码或商家取餐码）
    const pool = await req("/api/rider/pool", { token: rToken });
    const pooled = pool.data.orders.find((o) => o.id === oid);
    expect(pooled).to.be.an("object");
    expect(pooled.deliveryCode).to.equal(undefined);
    expect(pooled.pickupCode).to.equal(undefined);
    const clm = await req(`/api/orders/${oid}/claim`, { method: "POST", token: rToken });
    expect(clm.data.order.status).to.equal("delivering");

    // 骑手核对取餐码
    const badPickup = await req(`/api/orders/${oid}/pickup`, { method: "POST", token: rToken, body: { pickupCode: "0000" } });
    expect(badPickup.status).to.equal(400);
    const okPickup = await req(`/api/orders/${oid}/pickup`, {
      method: "POST",
      token: rToken,
      body: { pickupCode: acc.data.order.pickupCode },
    });
    expect(okPickup.status).to.equal(200);
    expect(okPickup.data.order.pickedUpAt).to.be.a("number");

    // 所有骑手配送均须上传送达现场照片，无需收货码
    expect(okPickup.data.order.deliveryCodeRequired).to.equal(false);
    expect(okPickup.data.order.deliveryCode).to.equal(undefined);
    const noProof = await req(`/api/orders/${oid}/deliver`, { method: "POST", token: rToken, body: {} });
    expect(noProof.status).to.equal(400);
    expect(noProof.data.error).to.include("请先拍摄并上传送达现场照片");
    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const proofUp = await req("/api/upload", { method: "POST", token: rToken, body: { dataUrl: tinyPng } });
    const deliv = await req(`/api/orders/${oid}/deliver`, {
      method: "POST",
      token: rToken,
      body: { proofUrl: proofUp.data.url },
    });
    expect(deliv.status).to.equal(200);
    expect(deliv.data.order.status).to.equal("delivered");

    // 顾客确认收货
    const conf = await req(`/api/orders/${oid}/confirm`, { method: "POST", token: custToken });
    expect(conf.data.order.status).to.equal("completed");

    // 评价 5 星带晒图（不允许重复评价）
    const rev = await req(`/api/orders/${oid}/review`, {
      method: "POST",
      token: custToken,
      body: { merchantScore: 5, merchantComment: "很香！", riderScore: 5, riderComment: "准时", photoUrls: [proofUp.data.url] },
    });
    expect(rev.status).to.equal(201);
    expect(rev.data.order.review.photoUrls).to.deep.equal([proofUp.data.url]);
    const dup = await req(`/api/orders/${oid}/review`, {
      method: "POST",
      token: custToken,
      body: { merchantScore: 4 },
    });
    expect(dup.status).to.equal(409);

    // 门店实时评分、评价晒图与菜品销量已更新
    const after = await req("/api/stores/sichuan-bistro");
    expect(after.data.store.avgRating).to.equal(5);
    expect(after.data.store.ratingCount).to.equal(1);
    expect(after.data.reviews[0].photoUrls).to.deep.equal([proofUp.data.url]);
    expect(after.data.dishes.find((d) => d.id === dish.id).salesCount).to.equal(2);
  });

  it("管理员可审核下线/恢复门店与处理争议订单", async () => {
    const adminToken = await login("admin");
    const ov = await req("/api/admin/overview", { token: adminToken });
    expect(ov.status).to.equal(200);
    expect(ov.data.stores).to.have.length(3);

    const targetStore = ov.data.stores[0];
    await req(`/api/admin/stores/${targetStore.id}/approval`, {
      method: "PATCH",
      token: adminToken,
      body: { approved: false },
    });
    const listAfter = await req("/api/stores");
    expect(listAfter.data.stores.some((s) => s.id === targetStore.id)).to.equal(false);

    await req(`/api/admin/stores/${targetStore.id}/approval`, {
      method: "PATCH",
      token: adminToken,
      body: { approved: true },
    });
    const listBack = await req("/api/stores");
    expect(listBack.data.stores.some((s) => s.id === targetStore.id)).to.equal(true);
  });

  it("v4.1 商家主动拒单秒退且连续拒单 3 次自动暂停营业", async () => {
    const custToken = await login("user1");
    const mToken = await login("sichuan");
    const storeRes = await req("/api/stores/sichuan-bistro");
    const dish = storeRes.data.dishes[0];
    const addrs = await req("/api/addresses", { token: custToken });

    let lastReject = null;
    for (let i = 0; i < 3; i++) {
      const o = await req("/api/orders", {
        method: "POST",
        token: custToken,
        body: { storeId: "sichuan-bistro", items: [{ dishId: dish.id, qty: 1 }], addressId: addrs.data.addresses[0].id },
      });
      lastReject = await req(`/api/orders/${o.data.order.id}/reject`, {
        method: "POST",
        token: mToken,
        body: { reason: "食材售罄" },
      });
      expect(lastReject.status).to.equal(200);
      expect(lastReject.data.order.status).to.equal("cancelled");
      expect(lastReject.data.order.rejectReason).to.equal("食材售罄");
    }
    expect(lastReject.data.autoPaused).to.equal(true);
    const publicList = await req("/api/stores");
    expect(publicList.data.stores.some((s) => s.slug === "sichuan-bistro")).to.equal(false);
  });

  it("v4.1 骑手动态保证金拦截高额订单，未取餐免责转单 vs 已取餐意外上报", async () => {
    const custToken = await login("user1");
    const mToken = await login("burger");
    const rToken = await login("rider1");
    const storeRes = await req("/api/stores/burger-lab");
    const beef = storeRes.data.dishes.find((d) => d.name.includes("牛肉堡")); // 0.018
    const addrs = await req("/api/addresses", { token: custToken });

    // 4 份 = 0.072 > 默认保证金 0.05
    const o = await req("/api/orders", {
      method: "POST",
      token: custToken,
      body: { storeId: "burger-lab", items: [{ dishId: beef.id, qty: 4 }], addressId: addrs.data.addresses[0].id },
    });
    const oid = o.data.order.id;
    const acc = await req(`/api/orders/${oid}/accept`, { method: "POST", token: mToken });

    const blocked = await req(`/api/orders/${oid}/claim`, { method: "POST", token: rToken });
    expect(blocked.status).to.equal(400);
    expect(blocked.data.error).to.include("保证金不足");

    // 充值后抢单成功
    const topup = await req("/api/rider/deposit", { method: "POST", token: rToken, body: { amount: "0.05" } });
    expect(topup.status).to.equal(200);
    expect((await req(`/api/orders/${oid}/claim`, { method: "POST", token: rToken })).status).to.equal(200);

    // 未取餐免责转单回到抢单池
    const rel = await req(`/api/orders/${oid}/incident`, { method: "POST", token: rToken, body: { type: "车辆故障", note: "扎胎" } });
    expect(rel.data.released).to.equal(true);
    expect(rel.data.order.status).to.equal("accepted");

    // 重抢 + 取餐 + 洒餐上报转入争议
    await req(`/api/orders/${oid}/claim`, { method: "POST", token: rToken });
    await req(`/api/orders/${oid}/pickup`, { method: "POST", token: rToken, body: { pickupCode: acc.data.order.pickupCode } });
    const spill = await req(`/api/orders/${oid}/incident`, { method: "POST", token: rToken, body: { type: "洒餐", note: "雨天滑倒洒餐" } });
    expect(spill.data.released).to.equal(false);
    expect(spill.data.order.status).to.equal("disputed");
    expect(spill.data.order.disputeCategory).to.equal("rider_incident");

    // 高价值订单（>= 0.1）同样取消收货码，统一强制要求上传送达照片
    const hiOrder = await req("/api/orders", {
      method: "POST",
      token: custToken,
      body: { storeId: "burger-lab", items: [{ dishId: beef.id, qty: 6 }], addressId: addrs.data.addresses[0].id }, // 0.108
    });
    expect(hiOrder.data.order.deliveryCodeRequired).to.equal(false);
    expect(hiOrder.data.order.deliveryCode).to.equal(undefined);
    const hiAcc = await req(`/api/orders/${hiOrder.data.order.id}/accept`, { method: "POST", token: mToken });
    await req("/api/rider/deposit", { method: "POST", token: rToken, body: { amount: "0.05" } });
    await req(`/api/orders/${hiOrder.data.order.id}/claim`, { method: "POST", token: rToken });
    await req(`/api/orders/${hiOrder.data.order.id}/pickup`, { method: "POST", token: rToken, body: { pickupCode: hiAcc.data.order.pickupCode } });
    const hiNoProof = await req(`/api/orders/${hiOrder.data.order.id}/deliver`, { method: "POST", token: rToken, body: {} });
    expect(hiNoProof.status).to.equal(400);
    expect(hiNoProof.data.error).to.include("请先拍摄并上传送达现场照片");
    const hiPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const hiUp = await req("/api/upload", { method: "POST", token: rToken, body: { dataUrl: hiPng } });
    expect((await req(`/api/orders/${hiOrder.data.order.id}/deliver`, {
      method: "POST", token: rToken, body: { proofUrl: hiUp.data.url },
    })).status).to.equal(200);
  });

  it("v4.1 无接触送达需传照片，逾期自动确认；争议裁决按基点退款+扣押金+食安熔断+防白嫖强制收货码", async () => {
    // 独立短超时实例测自动确认
    const autoDir = fs.mkdtempSync(path.join(os.tmpdir(), "web3-food-auto-"));
    const autoApp = createApp({
      dbPath: path.join(autoDir, "app.sqlite"),
      uploadsDir: path.join(autoDir, "uploads"),
      frontendDir: path.resolve(__dirname, "..", "frontend"),
      autoConfirmMs: 50,
    });
    await new Promise((resolve) => autoApp.server.listen(0, "127.0.0.1", resolve));
    const aBase = `http://127.0.0.1:${autoApp.server.address().port}`;
    const aReq = async (p, opts = {}) => {
      const headers = {};
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";
      if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
      const r = await fetch(`${aBase}${p}`, { method: opts.method || "GET", headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
      return { status: r.status, data: await r.json() };
    };
    try {
      const cTok = (await aReq("/api/auth/login", { method: "POST", body: { username: "user1", password: "123456" } })).data.token;
      const mTok = (await aReq("/api/auth/login", { method: "POST", body: { username: "sichuan", password: "123456" } })).data.token;
      const rTok = (await aReq("/api/auth/login", { method: "POST", body: { username: "rider1", password: "123456" } })).data.token;
      const adTok = (await aReq("/api/auth/login", { method: "POST", body: { username: "admin", password: "123456" } })).data.token;

      const s = (await aReq("/api/stores/sichuan-bistro")).data.dishes[0];
      const addrId = (await aReq("/api/addresses", { token: cTok })).data.addresses[0].id;

      // 普通小额单：无码无图被拒；传图后成功送达并在 50ms 后自动确认收货
      const o1 = (await aReq("/api/orders", { method: "POST", token: cTok, body: { storeId: "sichuan-bistro", items: [{ dishId: s.id, qty: 1 }], addressId: addrId } })).data.order;
      const acc1 = (await aReq(`/api/orders/${o1.id}/accept`, { method: "POST", token: mTok })).data.order;
      await aReq(`/api/orders/${o1.id}/claim`, { method: "POST", token: rTok });
      await aReq(`/api/orders/${o1.id}/pickup`, { method: "POST", token: rTok, body: { pickupCode: acc1.pickupCode } });
      expect((await aReq(`/api/orders/${o1.id}/deliver`, { method: "POST", token: rTok, body: {} })).status).to.equal(400);
      const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const up = await aReq("/api/upload", { method: "POST", token: rTok, body: { dataUrl: tinyPng } });
      expect((await aReq(`/api/orders/${o1.id}/deliver`, { method: "POST", token: rTok, body: { proofUrl: up.data.url } })).status).to.equal(200);
      await new Promise((r) => setTimeout(r, 90));
      const o1After = (await aReq(`/api/orders/${o1.id}`, { token: cTok })).data.order;
      expect(o1After.status).to.equal("completed");

      // 连续 2 次食安争议 -> 顾客强制口令签收 + 门店熔断打烊 + 管理员按 3000 bps 裁决并扣骑手押金
      const d1 = await aReq(`/api/orders/${o1.id}/dispute`, {
        method: "POST", token: cTok,
        body: { category: "food_safety", reason: "发现异物", evidenceUrls: [up.data.url] },
      });
      expect(d1.data.order.status).to.equal("disputed");
      const rule1 = await aReq(`/api/admin/orders/${o1.id}/resolve`, {
        method: "POST", token: adTok,
        body: { refundBps: 3000, slashRiderDeposit: true, note: "异物部分退款" },
      });
      expect(rule1.data.order.refundBps).to.equal(3000);
      expect(Number(rule1.data.slashedAmount)).to.be.greaterThan(0);

      const o2 = (await aReq("/api/orders", { method: "POST", token: cTok, body: { storeId: "sichuan-bistro", items: [{ dishId: s.id, qty: 1 }], addressId: addrId } })).data.order;
      await aReq(`/api/orders/${o2.id}/accept`, { method: "POST", token: mTok });
      const d2 = await aReq(`/api/orders/${o2.id}/dispute`, {
        method: "POST", token: cTok,
        body: { category: "food_safety", reason: "餐品变质" },
      });
      expect(d2.data.customerStrictTriggered).to.equal(false);
      expect(d2.data.storeCircuitBreaker).to.equal(true);
      expect((await aReq("/api/stores")).data.stores.some((st) => st.slug === "sichuan-bistro")).to.equal(false);
    } finally {
      await new Promise((resolve) => autoApp.server.close(resolve));
      autoApp.server.closeDb();
      fs.rmSync(autoDir, { recursive: true, force: true });
    }
  });
});
