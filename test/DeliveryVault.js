const { expect } = require("chai");
const { ethers } = require("hardhat");
const privacy = require("../frontend/privacy");

describe("F4 DeliveryVault 与端到端加密配送信息", function () {
  async function deployFixture() {
    const [owner, customer, merchant, rider1, rider2, bystander] = await ethers.getSigners();
    const order = await ethers.deployContract("OrderContract", [7200]);
    const vault = await ethers.deployContract("DeliveryVault");
    const stake = await order.riderStake();
    return { owner, customer, merchant, rider1, rider2, bystander, order, vault, stake };
  }

  async function createAndAcceptOrder(order, customer, merchant) {
    const tx = await order.connect(customer).createOrder(merchant.address, 800n, 200n, "1份宫保鸡丁", { value: 1000n });
    const receipt = await tx.wait();
    const orderId = receipt.logs
      .map(l => { try { return order.interface.parseLog(l); } catch { return null; } })
      .find(e => e && e.name === "OrderCreated").args.orderId;
    await order.connect(merchant).acceptOrder(orderId);
    return orderId;
  }

  it("限制管理员设置 orderContract 与公钥长度校验", async function () {
    const { owner, customer, bystander, order, vault } = await deployFixture();
    await expect(vault.connect(bystander).setOrderContract(await order.getAddress())).to.be.revertedWith("Only owner");
    await expect(vault.connect(owner).setOrderContract(ethers.ZeroAddress)).to.be.revertedWith("Invalid order contract");

    await expect(vault.connect(customer).registerEncryptionKey("0x" + "11".repeat(31))).to.be.revertedWith("Invalid public key");
    await expect(vault.connect(customer).registerEncryptionKey("0x" + "11".repeat(257))).to.be.revertedWith("Invalid public key");

    const validKey = "0x04" + "aa".repeat(64);
    expect(await vault.hasEncryptionKey(customer.address)).to.equal(false);
    await expect(vault.connect(customer).registerEncryptionKey(validKey))
      .to.emit(vault, "EncryptionKeyRegistered")
      .withArgs(customer.address, validKey);
    expect(await vault.hasEncryptionKey(customer.address)).to.equal(true);
    expect(await vault.getEncryptionKey(customer.address)).to.equal(validKey);
  });

  it("严格校验写入密文、状态限制与共享骑手权限", async function () {
    const { owner, customer, merchant, rider1, rider2, bystander, order, vault, stake } = await deployFixture();
    const orderId = await createAndAcceptOrder(order, customer, merchant);

    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "ct", "ck", "mk")
    ).to.be.revertedWith("Order contract not set");

    await vault.connect(owner).setOrderContract(await order.getAddress());

    await expect(
      vault.connect(merchant).storeDeliveryPayload(orderId, "ct", "ck", "mk")
    ).to.be.revertedWith("Only customer");
    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "", "ck", "mk")
    ).to.be.revertedWith("Empty ciphertext");
    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "ct", "", "mk")
    ).to.be.revertedWith("Empty customer key");
    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "ct", "ck", "")
    ).to.be.revertedWith("Empty merchant key");

    // 无密文时不能共享给骑手
    await order.connect(rider1).claimOrder(orderId, { value: stake });
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, "rk1")
    ).to.be.revertedWith("No payload stored");

    // 正常写入密文（Delivering 状态仍允许写入）
    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "ct-1", "ck-1", "mk-1")
    ).to.emit(vault, "DeliveryPayloadStored").withArgs(orderId, customer.address, merchant.address);

    // 非顾客/商家不可共享
    await expect(
      vault.connect(bystander).shareKeyWithRider(orderId, rider1.address, "rk1")
    ).to.be.revertedWith("Not authorized");
    await expect(
      vault.connect(rider1).shareKeyWithRider(orderId, rider1.address, "rk1")
    ).to.be.revertedWith("Not authorized");
    // 错误骑手地址与空密钥均被拒绝
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider2.address, "rk2")
    ).to.be.revertedWith("Invalid rider");
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, "")
    ).to.be.revertedWith("Empty rider key");

    // 骑手 1 放弃后，骑手 2 抢单；旧骑手不可再被授权，新骑手可被顾客/商家授权
    await order.connect(rider1).abandonOrder(orderId);
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, "rk1")
    ).to.be.revertedWith("Order not delivering");

    await order.connect(rider2).claimOrder(orderId, { value: stake });
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, "rk1")
    ).to.be.revertedWith("Invalid rider");
    await expect(
      vault.connect(customer).shareKeyWithRider(orderId, rider2.address, "rk2")
    ).to.emit(vault, "RiderKeyShared").withArgs(orderId, rider2.address, customer.address);

    // 送达后不允许再更新密文或共享密钥
    await order.connect(rider2).confirmDelivery(orderId);
    await expect(
      vault.connect(customer).storeDeliveryPayload(orderId, "ct-2", "ck-2", "mk-2")
    ).to.be.revertedWith("Order cannot update payload");
    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider2.address, "rk2-new")
    ).to.be.revertedWith("Order not delivering");
  });

  it("商家自配送订单禁止 shareKeyWithRider", async function () {
    const { owner, customer, merchant, rider1, order, vault } = await deployFixture();
    await vault.connect(owner).setOrderContract(await order.getAddress());
    const orderId = await createAndAcceptOrder(order, customer, merchant);
    await order.connect(merchant).startSelfDelivery(orderId);
    await vault.connect(customer).storeDeliveryPayload(orderId, "ct", "ck", "mk");

    await expect(
      vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, "rk")
    ).to.be.revertedWith("Invalid rider");
    await expect(
      vault.connect(customer).shareKeyWithRider(orderId, merchant.address, "mk2")
    ).to.be.revertedWith("Invalid rider");
  });

  it("完成 Web Crypto 端到端加解密、重加密共享骑手与旁观者解密失败闭环", async function () {
    const { owner, customer, merchant, rider1, bystander, order, vault, stake } = await deployFixture();
    await vault.connect(owner).setOrderContract(await order.getAddress());
    const orderId = await createAndAcceptOrder(order, customer, merchant);

    const customerKeys = await privacy.generateKeyPair();
    const merchantKeys = await privacy.generateKeyPair();
    const riderKeys = await privacy.generateKeyPair();
    const bystanderKeys = await privacy.generateKeyPair();

    await vault.connect(customer).registerEncryptionKey(customerKeys.publicKeyHex);
    await vault.connect(merchant).registerEncryptionKey(merchantKeys.publicKeyHex);

    const secretPayload = { address: "望京SOHO T1 1208", phone: "13800138000" };
    const merchantPubOnChain = await vault.getEncryptionKey(merchant.address);
    const enc = await privacy.encryptDeliveryInfo(secretPayload, customerKeys.publicKeyHex, merchantPubOnChain);

    await vault.connect(customer).storeDeliveryPayload(
      orderId,
      enc.ciphertext,
      enc.customerWrappedKey,
      enc.merchantWrappedKey
    );

    // 顾客与商家均可正常解密
    const [custCt, custKey] = await vault.getDeliveryAccess(orderId, customer.address);
    expect(await privacy.decryptDeliveryInfo(custCt, custKey, customerKeys.privateJwk)).to.deep.equal(secretPayload);

    const [merchCt, merchKey] = await vault.getDeliveryAccess(orderId, merchant.address);
    expect(await privacy.decryptDeliveryInfo(merchCt, merchKey, merchantKeys.privateJwk)).to.deep.equal(secretPayload);

    // 骑手抢单并注册公钥，商家重加密共享给骑手
    await order.connect(rider1).claimOrder(orderId, { value: stake });
    await vault.connect(rider1).registerEncryptionKey(riderKeys.publicKeyHex);
    const riderPubOnChain = await vault.getEncryptionKey(rider1.address);
    const riderWrappedKey = await privacy.rewrapKeyForRider(merchKey, merchantKeys.privateJwk, riderPubOnChain);
    await vault.connect(merchant).shareKeyWithRider(orderId, rider1.address, riderWrappedKey);

    // 骑手成功解密
    const [riderCt, riderKey] = await vault.getDeliveryAccess(orderId, rider1.address);
    expect(await privacy.decryptDeliveryInfo(riderCt, riderKey, riderKeys.privateJwk)).to.deep.equal(secretPayload);

    // 旁观者既无信封密钥，也无法用自身私钥解开任何一方信封
    const [, bystanderKey] = await vault.getDeliveryAccess(orderId, bystander.address);
    expect(bystanderKey).to.equal("");
    await expect(
      privacy.decryptDeliveryInfo(merchCt, merchKey, bystanderKeys.privateJwk)
    ).to.be.rejected;
    await expect(
      privacy.decryptDeliveryInfo(riderCt, riderKey, bystanderKeys.privateJwk)
    ).to.be.rejected;
    await expect(
      privacy.decryptDeliveryInfo(custCt, custKey, bystanderKeys.privateJwk)
    ).to.be.rejected;
  });
});
