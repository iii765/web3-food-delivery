const { expect } = require("chai");
const { ethers, artifacts } = require("hardhat");
const fs = require("node:fs");
const vm = require("node:vm");

describe("T0 前端", function () {
  function loadUI(chain) {
    const context = { window: { WEB3_FOOD_CONFIG: require("../frontend/config") },
      location: { search: "?chain=" + chain }, URLSearchParams };
    const source = fs.readFileSync(require.resolve("../frontend/order-ui"), "utf8");
    return vm.runInNewContext(source + "\norderUI", context);
  }

  it("顾客按自己的订单 ID 倒序翻页，兼容 ethers 的只读结果", () => {
    const ui = loadUI(31337);
    const ids = ethers.Result.fromItems([1n, 35n, 51n, 80n, 100n]);
    expect(ui.customerPage(ids, 0, 2)).to.deep.equal([100n, 80n]);
    expect(ui.customerPage(ids, 1, 2)).to.deep.equal([51n, 35n]);
    expect(ui.customerPage(ids, 2, 2)).to.deep.equal([1n]);
    expect(ui.customerPage(ids, 3, 2)).to.deep.equal([]);
    expect(ui.customerPage([], 0, 2)).to.deep.equal([]);
  });

  it("切换币种并拒绝旧分账接口，检查无需连接公网", async () => {
    const ui = loadUI(10143);
    expect(ui.network.currency).to.equal("MON");
    expect(loadUI(31337).network.currency).to.equal("ETH");
    await ui.checkContract(await ethers.deployContract("OrderContract", [7200]));
    await expect(ui.checkContract({
      MERCHANT_SHARE: async () => 85n, RIDER_SHARE: async () => 12n,
    })).to.be.rejectedWith("没有兼容的分账合约");
    await expect(ui.checkContract({
      MERCHANT_SHARE: () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    })).to.be.rejectedWith("没有兼容的分账合约");
  });

  it("阻止旧质押合约被误认为有分页接口的新版", async () => {
    const legacy = {
      MERCHANT_SHARE: async () => 90n, RIDER_SHARE: async () => 90n,
      RECEIPT_WINDOW: async () => 86400n, disputeGracePeriod: async () => 259200n,
      riderStake: async () => 1n,
      getAvailableOrders: async () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    };
    await expect(loadUI(31337).checkContract(legacy)).to.be.rejectedWith("没有兼容的分账合约");
  });

  it("四端共用编译 ABI，能够解析真实下单回执和订单详情", async () => {
    const { createServer } = require("../scripts/serve-frontend");
    const server = createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const context = { window: {} };
      const script = await fetch(base + "/order-abi.js");
      expect(script.ok).to.equal(true);
      vm.runInNewContext(await script.text(), context);
      const abi = context.window.ORDER_ABI;
      expect(abi).to.deep.equal((await artifacts.readArtifact("OrderContract")).abi);
      for (const role of ["customer", "merchant", "rider", "admin"]) {
        const html = await (await fetch(base + "/" + role + ".html")).text();
        expect(html).to.include('src="./order-abi.js"');
        expect(html).to.include("window.ORDER_ABI");
        for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
      }
      const [customer, merchant] = await ethers.getSigners();
      const order = await ethers.deployContract("OrderContract", [7200]);
      const client = new ethers.Contract(await order.getAddress(), abi, customer);
      const receipt = await (await client.createOrder(merchant.address, 90, 10, "test", { value: 100 })).wait();
      const event = client.interface.parseLog(receipt.logs[0]);
      expect(event.name).to.equal("OrderCreated");
      expect([...event.args]).to.deep.equal([1n, customer.address, 90n, 10n]);
      expect((await client.getOrder(event.args.orderId)).deliveryFee).to.equal(10n);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it("管理端具备管理员配置与分页容错，用户与骑手端锁定同块查询", () => {
    const readPage = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const adminHtml = readPage("admin.html");
    for (const token of ["withdrawFees", "setDeliveryTimeout", "setRiderStake", "adminPager", "batchMaxCount: 1"]) {
      expect(adminHtml).to.include(token);
    }
    expect(adminHtml).to.not.include(" ${suffix}");
    for (const name of ["customer.html", "rider.html", "admin.html"]) {
      const html = readPage(name);
      expect(html).to.include("blockTag");
      for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }
  });

  it("四端提供切换账户入口并防止重复绑定钱包与操作监听", () => {
    const readFile = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const uiSource = readFile("order-ui.js");
    for (const token of ["wallet_requestPermissions", "listenersBound", "actionsBound"]) {
      expect(uiSource).to.include(token);
    }
    for (const name of ["customer.html", "merchant.html", "rider.html"]) {
      const html = readFile(name);
      expect(html).to.include("switchAccountBtn");
      for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }
    const adminHtml = readFile("admin.html");
    expect(adminHtml).to.include("switchOwnerBtn");
    for (const [, source] of adminHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
  });

  it("拒绝缺少待提现、顾客分页、接单超时或代币白名单接口的旧合约，三端提供提现入口与顾客链上分页", async () => {
    const v1Base = {
      MERCHANT_SHARE: async () => 90n, RIDER_SHARE: async () => 90n,
      RECEIPT_WINDOW: async () => 86400n, disputeGracePeriod: async () => 259200n,
      riderStake: async () => 1n,
      acceptTimeout: async () => 900n,
      allowedTokens: async () => false,
      getAvailableOrders: async () => [],
      pendingWithdrawals: async () => 0n,
      getCustomerOrdersPage: async () => [],
    };
    const ui = loadUI(31337);
    await expect(ui.checkContract({
      ...v1Base,
      pendingWithdrawals: async () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    })).to.be.rejectedWith("没有兼容的分账合约");
    await expect(ui.checkContract({
      ...v1Base,
      getCustomerOrdersPage: async () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    })).to.be.rejectedWith("没有兼容的分账合约");
    await expect(ui.checkContract({
      ...v1Base,
      acceptTimeout: async () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    })).to.be.rejectedWith("没有兼容的分账合约");
    await expect(ui.checkContract({
      ...v1Base,
      allowedTokens: async () => { throw Object.assign(new Error(), { code: "CALL_EXCEPTION" }); },
    })).to.be.rejectedWith("没有兼容的分账合约");

    const readFile = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const customerHtml = readFile("customer.html");
    expect(customerHtml).to.include("getCustomerOrdersPage");
    for (const name of ["customer.html", "merchant.html", "rider.html"]) {
      const html = readFile(name);
      expect(html).to.include("withdrawalBanner");
      expect(html).to.include("syncWithdrawal");
      for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }
  });

  it("里程碑 C 店铺目录、双模式点餐、门户首页与四端底部导航完整", () => {
    const storesLib = require("../frontend/stores");
    for (const chainId of ["10143", "31337"]) {
      const list = storesLib.getStores(chainId);
      expect(list).to.have.length(3);
      for (const store of list) {
        expect(ethers.isAddress(store.merchantAddress)).to.equal(true);
        expect(ethers.parseEther(store.deliveryFee)).to.be.greaterThan(0n);
        for (const item of store.items) {
          expect(ethers.parseEther(item.price)).to.be.greaterThan(0n);
        }
      }
    }
    const summary = storesLib.formatOrderSummary(
      { name: "川香小馆" },
      [{ name: "宫保鸡丁盖饭", qty: 1 }, { name: "现煮米饭", qty: 2 }],
      "少辣"
    );
    expect(summary).to.equal("川香小馆：宫保鸡丁盖饭x1、现煮米饭x2（备注：少辣）");

    const readFile = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const customerHtml = readFile("customer.html");
    for (const token of ['./stores.js', 'modeStorefront', 'modeCustom', 'cartSummary']) {
      expect(customerHtml).to.include(token);
    }
    const indexHtml = readFile("index.html");
    for (const token of ['10143', '31337', 'customer.html', 'admin.html']) {
      expect(indexHtml).to.include(token);
    }
    for (const name of ["index.html", "customer.html", "merchant.html", "rider.html", "admin.html"]) {
      const html = readFile(name);
      for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }
    for (const name of ["customer.html", "merchant.html", "rider.html"]) {
      expect(readFile(name)).to.include('href="admin.html"');
    }
  });

  it("公网默认选择 Monad Testnet，buildSite 输出完整静态站点", async () => {
    const os = require("node:os");
    const path = require("node:path");
    const source = fs.readFileSync(require.resolve("../frontend/order-ui"), "utf8");
    const loadAtHost = (hostname, search = "") => vm.runInNewContext(source + "\norderUI", {
      window: { WEB3_FOOD_CONFIG: require("../frontend/config") },
      location: { search, hostname },
      URLSearchParams,
    });
    expect(loadAtHost("iii765.github.io").network.chainId).to.equal(10143);
    expect(loadAtHost("iii765.github.io").network.currency).to.equal("MON");
    expect(loadAtHost("127.0.0.1").network.chainId).to.equal(10143);
    expect(loadAtHost("127.0.0.1").network.currency).to.equal("MON");
    expect(loadAtHost("127.0.0.1", "?chain=31337").network.chainId).to.equal(31337);
    expect(loadAtHost("127.0.0.1", "?chain=31337").network.currency).to.equal("ETH");

    const { buildSite } = require("../scripts/build-site");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "web3-food-site-"));
    try {
      const files = buildSite(tmpDir);
      expect(files).to.have.length(15);
      for (const required of [
        "index.html", "customer.html", "merchant.html", "rider.html", "admin.html",
        "theme.css", "food-art.js", "api-client.js", "config.js", "order-ui.js", "stores.js", "privacy.js", "order-abi.js", "ethers.umd.min.js", ".nojekyll",
      ]) {
        expect(files).to.include(required);
      }
      const abiContext = { window: {} };
      vm.runInNewContext(fs.readFileSync(path.join(tmpDir, "order-abi.js"), "utf8"), abiContext);
      expect(abiContext.window.ORDER_ABI).to.deep.equal((await artifacts.readArtifact("OrderContract")).abi);
      expect(abiContext.window.REGISTRY_ABI).to.deep.equal((await artifacts.readArtifact("MerchantRegistry")).abi);
      expect(abiContext.window.RIDER_REGISTRY_ABI).to.deep.equal((await artifacts.readArtifact("RiderRegistry")).abi);
      expect(abiContext.window.REPUTATION_ABI).to.deep.equal((await artifacts.readArtifact("ReputationRegistry")).abi);
      expect(abiContext.window.VAULT_ABI).to.deep.equal((await artifacts.readArtifact("DeliveryVault")).abi);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const readFile = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const merchantHtml = readFile("merchant.html");
    for (const token of ["startSelfDelivery", "registerMerchant", "setMerchantActive", "reputationCard", "getMerchantStats", "./privacy.js", "registerPrivacyKeyBtn", "decryptDeliveryInfoAction", "shareDeliveryKeyWithRider"]) {
      expect(merchantHtml).to.include(token);
    }
    const customerHtml = readFile("customer.html");
    for (const token of ["rateOrder", "getOrderReviews", "getMerchantAverageRating", "createTokenOrder", "paymentTokenSelect", "./privacy.js", "deliveryAddressInput", "deliveryPhoneInput", "storeDeliveryPayload", "shareDeliveryKeyWithRider"]) {
      expect(customerHtml).to.include(token);
    }
    const adminHtml = readFile("admin.html");
    for (const token of ["setAllowedToken", "withdrawTokenFees"]) {
      expect(adminHtml).to.include(token);
    }
    const riderHtml = readFile("rider.html");
    for (const token of ["reputationCard", "getRiderStats", "./privacy.js", "registerPrivacyKeyBtn", "decryptDeliveryInfoAction", 'href="admin.html"']) {
      expect(riderHtml).to.include(token);
    }
    for (const name of ["customer.html", "merchant.html", "rider.html", "admin.html"]) {
      for (const [, source] of readFile(name).matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }
    const privacyMod = require("../frontend/privacy");
    for (const fn of ["generateKeyPair", "wrapKeyForPublicKey", "unwrapOrderKey", "encryptDeliveryInfo", "decryptDeliveryInfo", "rewrapKeyForRider", "loadStoredKey", "saveStoredKey"]) {
      expect(privacyMod[fn]).to.be.a("function");
    }
    const ui = loadUI(31337);
    expect(ui.ERC20_ABI).to.be.an("array").and.not.be.empty;
    expect(ui.formatAsset(100n, "0x0000000000000000000000000000000000000000")).to.include("ETH");
  });

  it("里程碑 E 统一亮色商业外卖设计系统、原创图标插画与核心信息架构", () => {
    const readFile = name => fs.readFileSync(require.resolve("../frontend/" + name), "utf8");
    const themeCss = readFile("theme.css");
    expect(themeCss).to.include("color-scheme: light");
    expect(themeCss).to.include("#FF5000");
    expect(themeCss).to.include("#F6F6F6");
    expect(themeCss).to.include("#FFFFFF");
    expect(themeCss).to.not.include("#080d1a");
    expect(themeCss).to.include(".merchant-feed");
    expect(themeCss).to.include(".menu-layout");
    expect(themeCss).to.include(".mobile-cart-bar");

    const art = require("../frontend/food-art");
    expect(art.icon("wallet", 18)).to.include("<svg");
    expect(art.categoryIcon("sichuan")).to.include("<svg");
    expect(art.getStoreThumb({ id: "sichuan-bistro", name: "川香小馆" })).to.match(/^data:image\/svg\+xml/);
    expect(art.getDishThumb({ id: "gongbao", name: "宫保鸡丁盖饭" })).to.match(/^data:image\/svg\+xml/);

    const pages = ["index.html", "customer.html", "merchant.html", "rider.html", "admin.html"];
    for (const name of pages) {
      const html = readFile(name);
      expect(html).to.include('href="./theme.css"');
      expect(html).to.include('src="./food-art.js"');
      expect(html).to.match(/<body class="role-[a-z]+/);
      for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
    }

    const indexHtml = readFile("index.html");
    for (const token of ["OrderContract v3", "MerchantRegistry", "RiderRegistry", "ReputationRegistry", "DeliveryVault", "searchInput", "categoryRow", "merchantFeed", "getActiveMerchants"]) {
      expect(indexHtml).to.include(token);
    }
    expect(indexHtml).to.not.include("OrderContract v2");

    const customerHtml = readFile("customer.html");
    for (const token of ["menuCats", "mobileCartBar", "checkoutSheetBackdrop", "chain-record", "loadPublicCatalog"]) {
      expect(customerHtml).to.include(token);
    }

    const merchantHtml = readFile("merchant.html");
    for (const token of ["dishEditorList", "addDishBtn", "fillSampleMenuBtn"]) {
      expect(merchantHtml).to.include(token);
    }

    const riderHtml = readFile("rider.html");
    for (const token of ["riderRegistryCard", "registerRider", "setRiderOnline"]) {
      expect(riderHtml).to.include(token);
    }

    const adminHtml = readFile("admin.html");
    for (const token of ["setRequireRegisteredMerchant", "requireMerchantDisplay", "merchantDirectoryList", "riderDirectoryList"]) {
      expect(adminHtml).to.include(token);
    }

    for (const name of ["customer.html", "merchant.html", "rider.html", "admin.html"]) {
      const html = readFile(name);
      expect(html).to.not.include("background-image:linear-gradient");
    }

    expect(readFile("merchant.html")).to.not.include(">加载中...<");
    expect(readFile("rider.html")).to.not.include(">加载中...<");
    expect(readFile("admin.html")).to.include('class="status-dot connecting"');
  });

  it("bindNetworks 保留导航链接原有 tab 与 store 查询参数", () => {
    const links = [
      { search: "?tab=orders" },
      { search: "?tab=mine" },
      { search: "?store=sichuan-bistro" },
      { search: "" },
    ];
    const context = {
      window: { WEB3_FOOD_CONFIG: require("../frontend/config") },
      location: { search: "?chain=31337" },
      URLSearchParams,
      document: {
        querySelectorAll(sel) {
          if (sel === "[data-chainid]") return [];
          return links;
        },
      },
    };
    const source = fs.readFileSync(require.resolve("../frontend/order-ui"), "utf8");
    const ui = vm.runInNewContext(source + "\norderUI", context);
    ui.bindNetworks();
    expect(links[0].search).to.equal("?tab=orders&chain=31337");
    expect(links[1].search).to.equal("?tab=mine&chain=31337");
    expect(links[2].search).to.equal("?store=sichuan-bistro&chain=31337");
    expect(links[3].search).to.equal("?chain=31337");
  });

  it("所有前端页面与脚本禁止使用严格模式不兼容的 arguments.callee", () => {
    const frontendDir = require("node:path").resolve(__dirname, "..", "frontend");
    for (const file of fs.readdirSync(frontendDir)) {
      if (!/\.(html|js)$/.test(file)) continue;
      const content = fs.readFileSync(require("node:path").join(frontendDir, file), "utf8");
      expect(content, `${file} 不应包含 arguments.callee`).to.not.include("arguments.callee");
    }
  });
});
