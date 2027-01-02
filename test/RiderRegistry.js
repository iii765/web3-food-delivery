const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("RiderRegistry - 独立骑手注册表", function () {
  async function deploy() {
    const [, r1, r2, r3] = await ethers.getSigners();
    const RiderRegistry = await ethers.getContractFactory("RiderRegistry");
    const registry = await RiderRegistry.deploy();
    await registry.waitForDeployment();
    return { registry, r1, r2, r3 };
  }

  it("支持骑手自助注册并拒绝重复注册或缺少必填项", async () => {
    const { registry, r1 } = await deploy();

    await expect(
      registry.connect(r1).registerRider("", "电动车", "望京")
    ).to.be.revertedWith("Missing name");
    await expect(
      registry.connect(r1).registerRider("阿明", "", "望京")
    ).to.be.revertedWith("Missing vehicle");

    await expect(registry.connect(r1).registerRider("阿明", "电动车", "望京"))
      .to.emit(registry, "RiderRegistered")
      .withArgs(r1.address, "阿明", "电动车", "望京")
      .and.to.emit(registry, "RiderStatusChanged")
      .withArgs(r1.address, true);

    const profile = await registry.getRider(r1.address);
    expect(profile.account).to.equal(r1.address);
    expect(profile.name).to.equal("阿明");
    expect(profile.vehicle).to.equal("电动车");
    expect(profile.serviceArea).to.equal("望京");
    expect(profile.online).to.equal(true);
    expect(profile.registered).to.equal(true);
    expect(await registry.isRiderOnline(r1.address)).to.equal(true);
    expect(await registry.getRiderCount()).to.equal(1n);
    expect(await registry.getOnlineRiderCount()).to.equal(1n);

    await expect(
      registry.connect(r1).registerRider("阿明2", "摩托车", "三里屯")
    ).to.be.revertedWith("Already registered");
  });

  it("支持更新资料、切换开工/收工并维护在线队列", async () => {
    const { registry, r1, r2, r3 } = await deploy();

    await expect(
      registry.connect(r1).updateRider("阿明", "电动车", "望京")
    ).to.be.revertedWith("Not registered");
    await expect(
      registry.connect(r1).setRiderOnline(false)
    ).to.be.revertedWith("Not registered");

    await registry.connect(r1).registerRider("阿明", "电动车", "望京");
    await registry.connect(r2).registerRider("小陈", "摩托车", "国贸");
    await registry.connect(r3).registerRider("老张", "自行车", "五道口");

    await expect(registry.connect(r2).updateRider("陈师傅", "汽车", "CBD"))
      .to.emit(registry, "RiderUpdated")
      .withArgs(r2.address, "陈师傅", "汽车", "CBD");

    const updated = await registry.getRider(r2.address);
    expect(updated.name).to.equal("陈师傅");
    expect(updated.vehicle).to.equal("汽车");
    expect(updated.serviceArea).to.equal("CBD");

    // 切换 r2 收工（触发 O(1) 末项补位）
    await expect(registry.connect(r2).setRiderOnline(false))
      .to.emit(registry, "RiderStatusChanged")
      .withArgs(r2.address, false);
    expect(await registry.isRiderOnline(r2.address)).to.equal(false);
    expect(await registry.getOnlineRiderCount()).to.equal(2n);
    expect(await registry.getOnlineRiders(0, 10)).to.deep.equal([r3.address, r1.address]);

    // 重复设为 false 不重复改动队列
    await registry.connect(r2).setRiderOnline(false);
    expect(await registry.getOnlineRiderCount()).to.equal(2n);

    // 恢复开工后排到队列末尾（倒序分页时出现在第一位）
    await registry.connect(r2).setRiderOnline(true);
    expect(await registry.getOnlineRiderCount()).to.equal(3n);
    expect(await registry.getOnlineRiders(0, 10)).to.deep.equal([r2.address, r3.address, r1.address]);
  });

  it("分页参数倒序且越界、零、极大值不溢出", async () => {
    const { registry, r1, r2, r3 } = await deploy();
    await registry.connect(r1).registerRider("一", "电动车", "A");
    await registry.connect(r2).registerRider("二", "电动车", "B");
    await registry.connect(r3).registerRider("三", "电动车", "C");

    expect(await registry.getAllRiders(0, 2)).to.deep.equal([r3.address, r2.address]);
    expect(await registry.getAllRiders(2, 2)).to.deep.equal([r1.address]);
    expect(await registry.getAllRiders(3, 5)).to.deep.equal([]);
    expect(await registry.getAllRiders(0, 0)).to.deep.equal([]);
    expect(await registry.getAllRiders(0, ethers.MaxUint256)).to.deep.equal([r3.address, r2.address, r1.address]);
    expect(await registry.getOnlineRiders(1, ethers.MaxUint256)).to.deep.equal([r2.address, r1.address]);
  });
});
