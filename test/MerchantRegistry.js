const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("MerchantRegistry - 独立商家注册表", function () {
  let registry;
  let m1, m2, m3, stranger;
  const menu = JSON.stringify([{ name: "宫保鸡丁", desc: "微辣", price: "0.012" }]);
  const fee = ethers.parseEther("0.002");

  before(async () => {
    [, m1, m2, m3, stranger] = await ethers.getSigners();
  });

  beforeEach(async () => {
    registry = await ethers.deployContract("MerchantRegistry");
  });

  it("支持商家注册并拒绝重复注册或缺少必填项", async () => {
    await expect(registry.connect(m1).registerMerchant("", "川菜", "简介", fee, menu))
      .to.be.revertedWith("Missing name");
    await expect(registry.connect(m1).registerMerchant("川香小馆", "川菜", "简介", fee, ""))
      .to.be.revertedWith("Missing menu");

    await expect(registry.connect(m1).registerMerchant("川香小馆", "川菜", "简介", fee, menu))
      .to.emit(registry, "MerchantRegistered").withArgs(m1.address, "川香小馆", "川菜")
      .and.to.emit(registry, "MerchantStatusChanged").withArgs(m1.address, true);

    expect(await registry.isMerchantActive(m1.address)).to.equal(true);
    expect(await registry.getMerchantCount()).to.equal(1);
    expect(await registry.getActiveMerchantCount()).to.equal(1);

    await expect(registry.connect(m1).registerMerchant("川香二店", "川菜", "简介", fee, menu))
      .to.be.revertedWith("Already registered");
  });

  it("支持更新资料、切换营业/打烊并维护活跃队列", async () => {
    await expect(registry.connect(stranger).updateMerchant("x", "y", "z", 0, menu))
      .to.be.revertedWith("Not registered");
    await expect(registry.connect(stranger).setMerchantActive(false))
      .to.be.revertedWith("Not registered");

    await registry.connect(m1).registerMerchant("店1", "川菜", "旧", fee, menu);
    await registry.connect(m2).registerMerchant("店2", "茶饮", "旧", fee, menu);
    await registry.connect(m3).registerMerchant("店3", "汉堡", "旧", fee, menu);

    await expect(registry.connect(m1).updateMerchant("店1新", "湘菜", "新", fee * 2n, menu))
      .to.emit(registry, "MerchantUpdated").withArgs(m1.address, "店1新", "湘菜");
    const updated = await registry.getMerchant(m1.address);
    expect(updated.name).to.equal("店1新");
    expect(updated.defaultDeliveryFee).to.equal(fee * 2n);

    // 打烊中间商家 m2：用末项 m3 补位移除
    await expect(registry.connect(m2).setMerchantActive(false))
      .to.emit(registry, "MerchantStatusChanged").withArgs(m2.address, false);
    expect(await registry.isMerchantActive(m2.address)).to.equal(false);
    expect(await registry.getActiveMerchantCount()).to.equal(2);
    expect(await registry.getActiveMerchants(0, 10)).to.deep.equal([m3.address, m1.address]);
    expect(await registry.getAllMerchants(0, 10)).to.deep.equal([m3.address, m2.address, m1.address]);

    // 恢复营业
    await registry.connect(m2).setMerchantActive(true);
    expect(await registry.isMerchantActive(m2.address)).to.equal(true);
    expect(await registry.getActiveMerchantCount()).to.equal(3);
  });

  it("分页参数倒序且越界、零、极大值不溢出", async () => {
    await registry.connect(m1).registerMerchant("店1", "a", "", fee, menu);
    await registry.connect(m2).registerMerchant("店2", "b", "", fee, menu);
    expect(await registry.getActiveMerchants(0, 1)).to.deep.equal([m2.address]);
    expect(await registry.getActiveMerchants(1, ethers.MaxUint256)).to.deep.equal([m1.address]);
    expect(await registry.getActiveMerchants(2, 10)).to.deep.equal([]);
    expect(await registry.getActiveMerchants(0, 0)).to.deep.equal([]);
    expect(await registry.getActiveMerchants(ethers.MaxUint256, 1)).to.deep.equal([]);
  });
});
