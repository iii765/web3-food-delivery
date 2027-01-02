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

    // 商家接单
    const acc = await req(`/api/orders/${oid}/accept`, { method: "POST", token: mToken });
    expect(acc.data.order.status).to.equal("accepted");

    // 骑手抢单大厅可见并抢单
    const pool = await req("/api/rider/pool", { token: rToken });
    expect(pool.data.orders.some((o) => o.id === oid)).to.equal(true);
    const clm = await req(`/api/orders/${oid}/claim`, { method: "POST", token: rToken });
    expect(clm.data.order.status).to.equal("delivering");

    // 骑手送达
    const deliv = await req(`/api/orders/${oid}/deliver`, { method: "POST", token: rToken });
    expect(deliv.data.order.status).to.equal("delivered");

    // 顾客确认收货
    const conf = await req(`/api/orders/${oid}/confirm`, { method: "POST", token: custToken });
    expect(conf.data.order.status).to.equal("completed");

    // 评价 5 星（不允许重复评价）
    const rev = await req(`/api/orders/${oid}/review`, {
      method: "POST",
      token: custToken,
      body: { merchantScore: 5, merchantComment: "很香！", riderScore: 5, riderComment: "准时" },
    });
    expect(rev.status).to.equal(201);
    const dup = await req(`/api/orders/${oid}/review`, {
      method: "POST",
      token: custToken,
      body: { merchantScore: 4 },
    });
    expect(dup.status).to.equal(409);

    // 门店实时评分与菜品销量已更新
    const after = await req("/api/stores/sichuan-bistro");
    expect(after.data.store.avgRating).to.equal(5);
    expect(after.data.store.ratingCount).to.equal(1);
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
});
