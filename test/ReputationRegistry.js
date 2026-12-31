const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("ReputationRegistry - 链上信誉与评价合约", function () {
  let reputation, orderContract;
  let owner, customer, merchant, rider, stranger;
  const STAKE = ethers.parseEther("0.01");
  const FOOD = ethers.parseEther("0.09");
  const DELIVERY = ethers.parseEther("0.01");
  const TOTAL = FOOD + DELIVERY;

  before(async () => {
    [owner, customer, merchant, rider, stranger] = await ethers.getSigners();
  });

  beforeEach(async () => {
    reputation = await ethers.deployContract("ReputationRegistry");
    orderContract = await ethers.deployContract("OrderContract", [7200]);
  });

  it("仅 owner 可绑定订单合约，仅订单合约可写履约统计", async () => {
    await expect(reputation.connect(stranger).setOrderContract(await orderContract.getAddress()))
      .to.be.revertedWith("Only owner");
    await expect(reputation.setOrderContract(ethers.ZeroAddress))
      .to.be.revertedWith("Invalid order contract");

    await expect(reputation.connect(customer).rateOrder(1, 5, "good", 5, "fast"))
      .to.be.revertedWith("Order contract not set");

    const orderAddr = await orderContract.getAddress();
    await expect(reputation.setOrderContract(orderAddr))
      .to.emit(reputation, "OrderContractUpdated").withArgs(orderAddr);

    await expect(reputation.connect(stranger).recordAccepted(merchant.address))
      .to.be.revertedWith("Only order contract");
    await expect(reputation.connect(stranger).recordCompleted(merchant.address, rider.address, false))
      .to.be.revertedWith("Only order contract");
    await expect(reputation.connect(stranger).recordTimeout(merchant.address, rider.address, false))
      .to.be.revertedWith("Only order contract");
    await expect(reputation.connect(stranger).recordDisputed(merchant.address, rider.address, false))
      .to.be.revertedWith("Only order contract");
    await expect(reputation.connect(stranger).recordAbandoned(rider.address))
      .to.be.revertedWith("Only order contract");
  });

  it("校验评价权限、订单状态、分值范围与重复评价拦截", async () => {
    await reputation.setOrderContract(await orderContract.getAddress());
    await orderContract.setReputationRegistry(await reputation.getAddress());

    await orderContract.connect(customer).createOrder(merchant.address, FOOD, DELIVERY, "meal", { value: TOTAL });
    await orderContract.connect(merchant).acceptOrder(1);
    await orderContract.connect(rider).claimOrder(1, { value: STAKE });
    await orderContract.connect(rider).confirmDelivery(1);

    await expect(reputation.connect(customer).rateOrder(1, 5, "nice", 5, "fast"))
      .to.be.revertedWith("Order not completed");

    await orderContract.connect(customer).confirmReceipt(1);
    await expect(reputation.connect(stranger).rateOrder(1, 5, "nice", 5, "fast"))
      .to.be.revertedWith("Only customer");
    await expect(reputation.connect(customer).rateOrder(1, 0, "bad", 5, "fast"))
      .to.be.revertedWith("Invalid merchant score");
    await expect(reputation.connect(customer).rateOrder(1, 6, "bad", 5, "fast"))
      .to.be.revertedWith("Invalid merchant score");
    await expect(reputation.connect(customer).rateOrder(1, 5, "ok", 0, "bad"))
      .to.be.revertedWith("Invalid rider score");

    await expect(reputation.connect(customer).rateOrder(1, 5, "好吃", 4, "很快"))
      .to.emit(reputation, "MerchantRated").withArgs(1, merchant.address, customer.address, 5, "好吃")
      .and.to.emit(reputation, "RiderRated").withArgs(1, rider.address, customer.address, 4, "很快");

    await expect(reputation.connect(customer).rateOrder(1, 4, "again", 4, "again"))
      .to.be.revertedWith("Already rated");

    const { merchantReview, riderReview } = await reputation.getOrderReviews(1);
    expect(merchantReview.exists).to.equal(true);
    expect(merchantReview.score).to.equal(5);
    expect(merchantReview.comment).to.equal("好吃");
    expect(riderReview.exists).to.equal(true);
    expect(riderReview.score).to.equal(4);
    expect(riderReview.comment).to.equal("很快");
  });

  it("自配送订单仅评价商家并精确计算均分（avgX100）", async () => {
    await reputation.setOrderContract(await orderContract.getAddress());
    await orderContract.setReputationRegistry(await reputation.getAddress());

    expect(await reputation.getMerchantAverageRating(merchant.address)).to.deep.equal([0n, 0n]);
    expect(await reputation.getRiderAverageRating(rider.address)).to.deep.equal([0n, 0n]);

    // 订单 1：正常配送（商家 5，骑手 4）
    await orderContract.connect(customer).createOrder(merchant.address, FOOD, DELIVERY, "m1", { value: TOTAL });
    await orderContract.connect(merchant).acceptOrder(1);
    await orderContract.connect(rider).claimOrder(1, { value: STAKE });
    await orderContract.connect(rider).confirmDelivery(1);
    await orderContract.connect(customer).confirmReceipt(1);
    await reputation.connect(customer).rateOrder(1, 5, "很棒", 4, "准时");

    // 订单 2：商家自配送（商家 4，骑手评分传 0 应忽略）
    await orderContract.connect(customer).createOrder(merchant.address, FOOD, DELIVERY, "m2", { value: TOTAL });
    await orderContract.connect(merchant).acceptOrder(2);
    await orderContract.connect(merchant).startSelfDelivery(2);
    await orderContract.connect(merchant).confirmDelivery(2);
    await orderContract.connect(customer).confirmReceipt(2);
    await reputation.connect(customer).rateOrder(2, 4, "还行", 0, "");

    expect(await reputation.getMerchantAverageRating(merchant.address)).to.deep.equal([450n, 2n]);
    expect(await reputation.getRiderAverageRating(rider.address)).to.deep.equal([400n, 1n]);
    const { riderReview } = await reputation.getOrderReviews(2);
    expect(riderReview.exists).to.equal(false);
  });
});
