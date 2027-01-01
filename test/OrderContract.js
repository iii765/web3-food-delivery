const { expect } = require("chai");

describe("OrderContract - Web3外卖平台", function () {
  let contract;
  let owner, customer, merchant, rider, stranger;
  const STAKE = ethers.parseEther("0.01");
  const FOOD_AMOUNT = ethers.parseEther("0.09");
  const DELIVERY_FEE = ethers.parseEther("0.01");
  const ORDER_AMOUNT = FOOD_AMOUNT + DELIVERY_FEE;
  const MERCHANT_AMOUNT = (FOOD_AMOUNT * 90n) / 100n;
  const RIDER_AMOUNT = (DELIVERY_FEE * 90n) / 100n;
  const PROTOCOL_AMOUNT = ORDER_AMOUNT - MERCHANT_AMOUNT - RIDER_AMOUNT;

  async function createOrder() {
    return contract.connect(customer).createOrder(
      merchant.address,
      FOOD_AMOUNT,
      DELIVERY_FEE,
      '{"items":"黄焖鸡米饭"}',
      { value: ORDER_AMOUNT }
    );
  }

  before(async () => {
    [owner, customer, merchant, rider, stranger] = await ethers.getSigners();
  });

  beforeEach(async () => {
    const OrderContract = await ethers.getContractFactory("OrderContract");
    contract = await OrderContract.deploy(7200);
  });

  describe("部署", () => {
    it("餐费和配送费的分账比例应该都是90/10", async () => {
      expect(await contract.MERCHANT_SHARE()).to.equal(90);
      expect(await contract.RIDER_SHARE()).to.equal(90);
      expect(await contract.getFoodProtocolFee()).to.equal(10);
      expect(await contract.getDeliveryProtocolFee()).to.equal(10);
    });

    it("owner应该是部署者", async () => {
      expect(await contract.owner()).to.equal(owner.address);
    });
  });

  describe("下单", () => {
    it("用户下单成功，餐费、配送费和总额均正确托管", async () => {
      await expect(createOrder())
        .to.emit(contract, "OrderCreated")
        .withArgs(1, customer.address, FOOD_AMOUNT, DELIVERY_FEE);

      const order = await contract.getOrder(1);
      expect(order.customer).to.equal(customer.address);
      expect(order.merchant).to.equal(merchant.address);
      expect(order.foodAmount).to.equal(FOOD_AMOUNT);
      expect(order.deliveryFee).to.equal(DELIVERY_FEE);
      expect(order.amount).to.equal(ORDER_AMOUNT);
    });

    it("餐费为0时应该失败", async () => {
      await expect(
        contract.connect(customer).createOrder(merchant.address, 0, DELIVERY_FEE, "{}", { value: DELIVERY_FEE })
      ).to.be.revertedWith("Food amount must be > 0");
    });

    it("支付金额必须等于餐费加配送费", async () => {
      await expect(
        contract.connect(customer).createOrder(merchant.address, FOOD_AMOUNT, DELIVERY_FEE, "{}", { value: FOOD_AMOUNT })
      ).to.be.revertedWith("Incorrect payment");
    });

    it("不能自己给自己下单", async () => {
      await expect(
        contract.connect(customer).createOrder(customer.address, FOOD_AMOUNT, DELIVERY_FEE, "{}", { value: ORDER_AMOUNT })
      ).to.be.revertedWith("Cannot order from yourself");
    });
  });

  describe("完整流程: 下单→接单→配送→确认→分账", () => {
    const orderId = 1;

    beforeEach(async () => {
      await createOrder();
    });

    it("商家接单", async () => {
      await contract.connect(merchant).acceptOrder(orderId);
      expect((await contract.getOrder(orderId)).status).to.equal(1);
    });

    it("非商家不能接单", async () => {
      await expect(contract.connect(stranger).acceptOrder(orderId)).to.be.revertedWith("Only merchant");
    });

    it("骑手抢单", async () => {
      await contract.connect(merchant).acceptOrder(orderId);
      await contract.connect(rider).claimOrder(orderId, { value: STAKE });
      const order = await contract.getOrder(orderId);
      expect(order.rider).to.equal(rider.address);
      expect(order.status).to.equal(2);
    });

    it("骑手确认送达", async () => {
      await contract.connect(merchant).acceptOrder(orderId);
      await contract.connect(rider).claimOrder(orderId, { value: STAKE });
      await contract.connect(rider).confirmDelivery(orderId);
      expect((await contract.getOrder(orderId)).status).to.equal(3);
    });

    it("用户确认收货：餐费商家90%，配送费骑手90%，协议获得两项各10%", async () => {
      await contract.connect(merchant).acceptOrder(orderId);
      await contract.connect(rider).claimOrder(orderId, { value: STAKE });
      await contract.connect(rider).confirmDelivery(orderId);

      await expect(contract.connect(customer).confirmReceipt(orderId))
        .to.emit(contract, "OrderCompleted")
        .withArgs(orderId, MERCHANT_AMOUNT, RIDER_AMOUNT, PROTOCOL_AMOUNT);

      expect((await contract.getOrder(orderId)).status).to.equal(4);
      expect(await contract.protocolFees()).to.equal(PROTOCOL_AMOUNT);
      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(PROTOCOL_AMOUNT);
    });

    it("无骑手的裁决结算：商家取得餐费90%，配送费退还顾客，协议只收餐费10%", async () => {
      await contract.connect(merchant).acceptOrder(orderId);
      await contract.connect(customer).disputeOrder(orderId, "商家自配送，用户已收货");

      const foodProtocolFee = FOOD_AMOUNT - MERCHANT_AMOUNT;
      await expect(contract.connect(owner).resolveDispute(orderId, 0))
        .to.emit(contract, "OrderCompleted")
        .withArgs(orderId, MERCHANT_AMOUNT, 0, foodProtocolFee);

      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(foodProtocolFee);
      expect(await contract.protocolFees()).to.equal(foodProtocolFee);
    });
  });

  describe("取消订单", () => {
    it("Pending状态下可以取消", async () => {
      await createOrder();
      await expect(contract.connect(customer).cancelOrder(1)).to.emit(contract, "OrderCancelled");
      expect((await contract.getOrder(1)).status).to.equal(5);
    });

    it("非Pending状态不能取消", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await expect(contract.connect(customer).cancelOrder(1)).to.be.revertedWith("Invalid order status");
    });
  });

  describe("争议系统", () => {
    it("订单参与者可以发起争议", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await expect(contract.connect(customer).disputeOrder(1, "商家超时未配送")).to.emit(contract, "OrderDisputed");
      expect((await contract.getOrder(1)).status).to.equal(6);
    });

    it("owner可以裁决争议并退款", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(customer).disputeOrder(1, "理由");
      await contract.connect(owner).resolveDispute(1, 10000);
      expect((await contract.getOrder(1)).status).to.equal(5);
    });
  });

  it("多笔订单并存时，取消和结算分别到账，不影响其他托管资金", async () => {
    await createOrder();
    await createOrder();
    await contract.connect(stranger).createOrder(merchant.address, 101, 9, "other", { value: 110 });
    await contract.connect(merchant).acceptOrder(1);
    await contract.connect(rider).claimOrder(1, { value: STAKE });
    await contract.connect(rider).confirmDelivery(1);
    await expect(contract.connect(customer).confirmReceipt(1)).to.changeEtherBalances(
      [merchant, rider, contract], [MERCHANT_AMOUNT, RIDER_AMOUNT + STAKE, PROTOCOL_AMOUNT - ORDER_AMOUNT - STAKE]
    );
    await expect(contract.connect(customer).cancelOrder(2)).to.changeEtherBalances(
      [customer, contract], [ORDER_AMOUNT, -ORDER_AMOUNT]
    );
    expect(await contract.protocolFees()).to.equal(PROTOCOL_AMOUNT);
    expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(PROTOCOL_AMOUNT + 110n);
    expect((await contract.getOrder(3)).status).to.equal(0);
    expect(await contract.getCustomerOrders(customer.address)).to.deep.equal([1n, 2n]);
    expect(await contract.getCustomerOrders(stranger.address)).to.deep.equal([3n]);
  });

  describe("T1 配送期限", () => {
    async function atDeadline(delta = 0) {
      const { deliveryDeadline } = await contract.getOrder(1);
      await ethers.provider.send("evm_setNextBlockTimestamp", [Number(deliveryDeadline) + delta]);
    }

    beforeEach(createOrder);

    it("仅管理员可改时限，拒绝无效值且不追溯已有订单", async () => {
      expect(await contract.deliveryTimeout()).to.equal(7200);
      await expect(contract.connect(stranger).setDeliveryTimeout(60)).to.be.revertedWith("Only owner");
      await expect(contract.setDeliveryTimeout(0)).to.be.revertedWith("Invalid timeout");
      await expect(contract.setDeliveryTimeout(ethers.MaxUint256)).to.be.revertedWith("Invalid timeout");
      await expect(ethers.deployContract("OrderContract", [0])).to.be.revertedWith("Invalid timeout");
      await expect(contract.setDeliveryTimeout(60)).to.emit(contract, "DeliveryTimeoutUpdated").withArgs(60);
      await createOrder();
      const [old, recent] = await Promise.all([contract.getOrder(1), contract.getOrder(2)]);
      expect(old.deliveryDeadline - old.timestamp).to.equal(7200n);
      expect(recent.deliveryDeadline - recent.timestamp).to.equal(60n);
    });

    it("未到期及截止当秒不能退款", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Not timed out");
      await atDeadline();
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Not timed out");
    });

    it("陌生地址可触发，未分配骑手时仅顾客收回全款，单笔托管归零", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await atDeadline(1);
      const tx = await contract.connect(stranger).claimTimeoutRefund(1);
      await expect(tx).to.emit(contract, "OrderTimedOut").withArgs(1, stranger.address);
      await expect(tx).to.changeEtherBalances([customer, contract], [ORDER_AMOUNT, -ORDER_AMOUNT]);
      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(0);
      expect((await contract.getOrder(1)).status).to.equal(5);
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Invalid order status");
      await expect(contract.connect(customer).confirmReceipt(1)).to.be.revertedWith("Invalid order status");
    });

    it("过期的待接单支持第三方清理退款，顾客仍可取消，且不能再接单", async () => {
      await createOrder();
      await atDeadline(1);
      await expect(contract.connect(merchant).acceptOrder(1)).to.be.revertedWith("Delivery expired");
      const tx = await contract.connect(stranger).claimTimeoutRefund(1);
      await expect(tx).to.emit(contract, "OrderTimedOut").withArgs(1, stranger.address);
      await expect(tx).to.changeEtherBalances([customer, contract], [ORDER_AMOUNT, -ORDER_AMOUNT]);
      expect(await contract.getPendingOrders(merchant.address, 0, 10)).to.deep.equal([2n]);
      expect(await contract.getMerchantOrders(merchant.address, 0, 10)).to.deep.equal([1n]);
      expect((await contract.getOrder(1)).status).to.equal(5);
      await contract.connect(customer).cancelOrder(2);
      expect(await contract.getPendingOrders(merchant.address, 0, 10)).to.deep.equal([]);
      expect(await contract.getMerchantOrders(merchant.address, 0, 10)).to.deep.equal([2n, 1n]);
    });

    it("到期后，即使尚未退款也不能再抢单或转入争议", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await atDeadline(1);
      await expect(contract.connect(rider).claimOrder(1, { value: STAKE })).to.be.revertedWith("Delivery expired");
      await expect(contract.connect(merchant).disputeOrder(1, "late")).to.be.revertedWith("Delivery expired");
    });

    it("配送超时不能标记送达，退款保留其他订单托管款", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await atDeadline(1);
      await expect(contract.connect(rider).confirmDelivery(1)).to.be.revertedWith("Delivery expired");
      await expect(contract.connect(customer).claimTimeoutRefund(1))
        .to.changeEtherBalance(customer, ORDER_AMOUNT + STAKE);
      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(ORDER_AMOUNT);
    });

    it("截止当秒仍可送达，已送达和争议中的订单不可按配送超时退款", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await atDeadline();
      await contract.connect(rider).confirmDelivery(1);
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Invalid order status");
      await contract.connect(customer).disputeOrder(1, "review");
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Invalid order status");
    });
  });

  describe("T1 送达后的 24 小时", () => {
    let deadline;
    beforeEach(async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);
      deadline = Number((await contract.getOrder(1)).deliveredAt) + 86400;
    });

    it("截止当秒仍可申诉，争议阻断代结算", async () => {
      await ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);
      await contract.connect(customer).disputeOrder(1, "wrong item");
      await expect(contract.connect(stranger).settleUnconfirmed(1)).to.be.revertedWith("Invalid order status");
    });

    it("期满后任何人都可触发一次正常分账，不能逾期争议", async () => {
      await ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);
      await expect(contract.settleUnconfirmed(1)).to.be.revertedWith("Receipt window open");
      await expect(contract.connect(customer).disputeOrder(1, "late")).to.be.revertedWith("Receipt window closed");
      await expect(contract.connect(stranger).settleUnconfirmed(1))
        .to.emit(contract, "OrderCompleted").withArgs(1, MERCHANT_AMOUNT, RIDER_AMOUNT, PROTOCOL_AMOUNT);
      await expect(contract.settleUnconfirmed(1)).to.be.revertedWith("Invalid order status");
      expect(await contract.protocolFees()).to.equal(PROTOCOL_AMOUNT);
    });
  });

  describe("T3 仲裁", () => {
    async function dispute(withRider = true, food = 101n, delivery = 9n) {
      await contract.connect(customer).createOrder(merchant.address, food, delivery, "test", { value: food + delivery });
      await contract.connect(merchant).acceptOrder(1);
      if (withRider) await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(customer).disputeOrder(1, "wrong meal");
      return Number((await contract.getOrder(1)).disputedAt) + 72 * 3600;
    }

    it("理由可读，三方能举证且不允许旁人举证和裁决", async () => {
      await dispute();
      expect((await contract.getOrder(1)).disputeReason).to.equal("wrong meal");
      for (const signer of [customer, merchant, rider]) {
        await expect(contract.connect(signer).submitEvidence(1, "digest"))
          .to.emit(contract, "EvidenceSubmitted").withArgs(1, signer.address, "digest");
        expect(await contract.evidence(1, signer.address)).to.equal("digest");
      }
      await expect(contract.connect(stranger).submitEvidence(1, "x")).to.be.revertedWith("Not a participant");
      await expect(contract.connect(customer).submitEvidence(1, "")).to.be.revertedWith("Missing evidence");
      await expect(contract.connect(stranger).resolveDispute(1, 0)).to.be.revertedWith("Only owner");
      await expect(contract.resolveDispute(1, 10001)).to.be.revertedWith("Invalid refund bps");
    });

    for (const [bps, hasRider, expected] of [
      [0, true, [90n, 8n, 12n, 0n]],
      [3000, true, [63n, 5n, 9n, 33n]],
      [9999, true, [0n, 0n, 1n, 109n]],
      [10000, true, [0n, 0n, 0n, 110n]],
      [3000, false, [63n, 0n, 8n, 39n]],
    ]) {
      it(`${bps} bps，${hasRider ? "有" : "无"}骑手，分账加退款精确守恒`, async () => {
        await dispute(hasRider);
        const [m, r, fee, refund] = expected;
        const tx = await contract.resolveDispute(1, bps);
        await expect(tx).to.emit(contract, "DisputeResolved").withArgs(1, bps, refund, false);
        await expect(tx).to.changeEtherBalances([customer, merchant, rider], [refund, m, r + (hasRider ? STAKE : 0n)]);
        expect([...(await contract.settlements(1))]).to.deep.equal(expected);
        expect(m + r + fee + refund).to.equal(110n);
        expect(await contract.protocolFees()).to.equal(fee);
        expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(fee);
        await expect(contract.resolveDispute(1, bps)).to.be.revertedWith("Invalid order status");
      });
    }

    it("72 小时截止当秒允许裁决", async () => {
      const end = await dispute();
      await ethers.provider.send("evm_setNextBlockTimestamp", [end]);
      await contract.resolveDispute(1, 0);
      expect((await contract.getOrder(1)).status).to.equal(4);
    });

    it("仲裁超期仅顾客能取回全额，禁止迟到的裁决、举证和重复退款", async () => {
      const end = await dispute();
      await ethers.provider.send("evm_setNextBlockTimestamp", [end]);
      await expect(contract.connect(customer).claimStaleDispute(1)).to.be.revertedWith("Dispute still open");
      await expect(contract.resolveDispute(1, 0)).to.be.revertedWith("Dispute expired");
      await expect(contract.connect(merchant).submitEvidence(1, "late")).to.be.revertedWith("Dispute expired");
      await expect(contract.connect(stranger).claimStaleDispute(1)).to.be.revertedWith("Only customer");
      await expect(contract.connect(customer).claimStaleDispute(1)).to.changeEtherBalances([customer, rider], [110n, STAKE]);
      await expect(contract.connect(customer).claimStaleDispute(1)).to.be.revertedWith("Invalid order status");
      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(0);
    });
  });

  describe("T2 骑手质押", () => {
    beforeEach(async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
    });

    it("金额必须恰好相等，且顾客、商家不能担任本单骑手", async () => {
      for (const value of [0n, STAKE - 1n, STAKE + 1n]) {
        await expect(contract.connect(rider).claimOrder(1, { value })).to.be.revertedWith("Incorrect stake");
      }
      await expect(contract.connect(customer).claimOrder(1, { value: STAKE })).to.be.revertedWith("Customer cannot be rider");
      await expect(contract.connect(merchant).claimOrder(1, { value: STAKE })).to.be.revertedWith("Merchant cannot be rider");
    });

    it("仅管理员可调非零质押，不改变在途实缴金额，正常收货退回原质押", async () => {
      await expect(contract.connect(stranger).setRiderStake(7)).to.be.revertedWith("Only owner");
      await expect(contract.setRiderStake(0)).to.be.revertedWith("Invalid stake");
      await expect(contract.connect(rider).claimOrder(1, { value: STAKE }))
        .to.emit(contract, "RiderStaked").withArgs(1, rider.address, STAKE);
      await contract.setRiderStake(7);
      expect((await contract.getOrder(1)).lockedStake).to.equal(STAKE);
      await contract.connect(rider).confirmDelivery(1);
      await expect(contract.connect(customer).confirmReceipt(1)).to.changeEtherBalance(rider, STAKE + RIDER_AMOUNT);
      expect((await contract.getOrder(1)).lockedStake).to.equal(0);
    });

    it("放弃限本单骑手，奇数质押罚金向下取整，可重新抢单且期限保持不变", async () => {
      await contract.setRiderStake(7);
      await contract.connect(rider).claimOrder(1, { value: 7 });
      const deadline = (await contract.getOrder(1)).deliveryDeadline;
      await expect(contract.connect(stranger).abandonOrder(1)).to.be.revertedWith("Only assigned rider");
      const tx = await contract.connect(rider).abandonOrder(1);
      await expect(tx).to.emit(contract, "RiderSlashed").withArgs(1, rider.address, 3);
      await expect(tx).to.emit(contract, "RiderAbandoned").withArgs(1, rider.address, 4);
      await expect(tx).to.changeEtherBalances([customer, rider], [3n, 4n]);
      const order = await contract.getOrder(1);
      expect(order.status).to.equal(1);
      expect(order.rider).to.equal(ethers.ZeroAddress);
      expect(order.lockedStake).to.equal(0);
      await contract.connect(stranger).claimOrder(1, { value: 7 });
      expect((await contract.getOrder(1)).deliveryDeadline).to.equal(deadline);
      await expect(contract.connect(rider).confirmDelivery(1)).to.be.revertedWith("Only assigned rider");
    });

    it("过期不能通过放弃减少扣款，第三方触发后本金和质押全部归顾客", async () => {
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await ethers.provider.send("evm_increaseTime", [7201]);
      await expect(contract.connect(rider).abandonOrder(1)).to.be.revertedWith("Delivery expired");
      const tx = await contract.connect(stranger).claimTimeoutRefund(1);
      await expect(tx).to.emit(contract, "RiderSlashed").withArgs(1, rider.address, STAKE);
      await expect(tx).to.changeEtherBalances([customer, rider], [ORDER_AMOUNT + STAKE, 0n]);
      expect((await contract.getOrder(1)).compensation).to.equal(STAKE);
      expect(await ethers.provider.getBalance(await contract.getAddress())).to.equal(0);
    });
  });

  describe("T4 角色索引", () => {
    beforeEach(async () => {
      await createOrder();
      await createOrder();
      await contract.connect(customer).createOrder(stranger.address, 1, 0, "other", { value: 1 });
    });

    it("待接队列和已处理历史分开，接单及取消后只出现在对应商家列表", async () => {
      expect(await contract.getPendingOrders(merchant.address, 0, 10)).to.deep.equal([2n, 1n]);
      expect(await contract.getMerchantOrders(merchant.address, 0, 10)).to.deep.equal([]);
      await contract.connect(merchant).acceptOrder(1);
      expect(await contract.getPendingOrders(merchant.address, 0, 10)).to.deep.equal([2n]);
      await contract.connect(customer).cancelOrder(2);
      expect(await contract.getMerchantOrders(merchant.address, 0, 10)).to.deep.equal([2n, 1n]);
      expect(await contract.getPendingOrders(stranger.address, 0, 10)).to.deep.equal([3n]);
      expect(await contract.getMerchantOrders(stranger.address, 0, 10)).to.deep.equal([]);
    });

    it("末页、越界、零和极大分页参数不溢出", async () => {
      for (const id of [1, 2]) {
        await contract.connect(merchant).acceptOrder(id);
        await contract.connect(rider).claimOrder(id, { value: STAKE });
      }
      for (const [getPage, signer] of [[contract.getMerchantOrders, merchant], [contract.getRiderOrders, rider]]) {
        expect(await getPage(signer.address, 0, 1)).to.deep.equal([2n]);
        expect(await getPage(signer.address, 1, ethers.MaxUint256)).to.deep.equal([1n]);
        expect(await getPage(signer.address, 2, 10)).to.deep.equal([]);
        expect(await getPage(signer.address, 0, 0)).to.deep.equal([]);
        expect(await getPage(signer.address, ethers.MaxUint256, 1)).to.deep.equal([]);
        expect(await getPage(customer.address, 0, 5)).to.deep.equal([]);
      }
    });

    it("抢单移出列表，放弃后重新开放，原骑手重抢不重复记录，换人保留双方历史", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(merchant).acceptOrder(2);
      for (let i = 0; i < 2; i++) {
        await contract.connect(rider).claimOrder(1, { value: STAKE });
        expect(await contract.getAvailableOrders(0, 10)).to.deep.equal([2n]);
        await contract.connect(rider).abandonOrder(1);
        expect(await contract.getAvailableOrders(0, 10)).to.deep.equal([1n, 2n]);
      }
      await contract.connect(stranger).claimOrder(1, { value: STAKE });
      expect(await contract.getRiderOrders(rider.address, 0, 5)).to.deep.equal([1n]);
      expect(await contract.getRiderOrders(stranger.address, 0, 5)).to.deep.equal([1n]);
      expect((await contract.getOrder(1)).rider).to.equal(stranger.address);
    });

    it("超过一页后重新抢旧单，首页显示重抢订单且原位置没有重复", async () => {
      for (let i = 0; i < 10; ++i) await createOrder();
      for (const id of [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
        await contract.connect(merchant).acceptOrder(id);
        await contract.connect(rider).claimOrder(id, { value: STAKE });
      }
      await contract.connect(rider).abandonOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      const first = await contract.getRiderOrders(rider.address, 0, 10);
      const second = await contract.getRiderOrders(rider.address, 10, 10);
      expect(first[0]).to.equal(1n);
      expect(second).to.have.length(2);
      expect(new Set([...first, ...second]).size).to.equal(12);
    });

    it("进入争议和超时退款都清理可抢列表", async () => {
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(merchant).acceptOrder(2);
      await contract.connect(customer).disputeOrder(1, "cancel");
      expect(await contract.getAvailableOrders(0, 5)).to.deep.equal([2n]);
      await ethers.provider.send("evm_increaseTime", [7201]);
      await contract.claimTimeoutRefund(2);
      expect(await contract.getAvailableOrders(0, 5)).to.deep.equal([]);
    });
  });

  describe("管理功能", () => {
    it("仅owner可以提取累积协议费", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);
      await contract.connect(customer).confirmReceipt(1);

      await expect(contract.connect(stranger).withdrawFees(stranger.address)).to.be.revertedWith("Only owner");
      await contract.connect(owner).withdrawFees(owner.address);
      expect(await contract.protocolFees()).to.equal(0);
    });
  });

  describe("v2 安全加固与顾客链上分页", () => {
    it("拒收原生币的商家合约不阻塞正常结算，款项转入待提现并可安全提取", async () => {
      const rejectMerchant = await ethers.deployContract("RejectingReceiver");
      const rejectAddr = await rejectMerchant.getAddress();
      const target = await contract.getAddress();
      await contract.connect(customer).createOrder(rejectAddr, FOOD_AMOUNT, DELIVERY_FEE, "reject merchant", { value: ORDER_AMOUNT });
      await rejectMerchant.acceptOrder(target, 1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);

      const tx = await contract.connect(customer).confirmReceipt(1);
      await expect(tx).to.emit(contract, "PaymentDeferred").withArgs(rejectAddr, MERCHANT_AMOUNT);
      await expect(tx).to.changeEtherBalance(rider, RIDER_AMOUNT + STAKE);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(MERCHANT_AMOUNT);

      const wTx = await rejectMerchant.withdraw(target, stranger.address);
      await expect(wTx).to.emit(contract, "WithdrawalClaimed").withArgs(rejectAddr, stranger.address, MERCHANT_AMOUNT);
      await expect(wTx).to.changeEtherBalance(stranger, MERCHANT_AMOUNT);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(0);
    });

    it("拒收原生币的顾客合约不阻塞骑手放弃与超时退款", async () => {
      const rejectCustomer = await ethers.deployContract("RejectingReceiver");
      const rejectAddr = await rejectCustomer.getAddress();
      const target = await contract.getAddress();
      await rejectCustomer.createOrder(target, merchant.address, FOOD_AMOUNT, DELIVERY_FEE, "reject customer", { value: ORDER_AMOUNT });
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });

      const penalty = STAKE / 2n;
      const abandonTx = await contract.connect(rider).abandonOrder(1);
      await expect(abandonTx).to.emit(contract, "PaymentDeferred").withArgs(rejectAddr, penalty);
      await expect(abandonTx).to.changeEtherBalance(rider, STAKE - penalty);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(penalty);

      await ethers.provider.send("evm_increaseTime", [7201]);
      const timeoutTx = await contract.connect(stranger).claimTimeoutRefund(1);
      await expect(timeoutTx).to.emit(contract, "PaymentDeferred").withArgs(rejectAddr, ORDER_AMOUNT);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(ORDER_AMOUNT + penalty);

      await expect(rejectCustomer.withdraw(target, stranger.address))
        .to.changeEtherBalance(stranger, ORDER_AMOUNT + penalty);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(0);
    });

    it("拒收原生币的骑手合约不阻塞全额裁决与仲裁超时退款", async () => {
      const rejectRider = await ethers.deployContract("RejectingReceiver");
      const rejectAddr = await rejectRider.getAddress();
      const target = await contract.getAddress();

      // 场景 1: resolveDispute(1, 10000)
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await rejectRider.claimOrder(target, 1, { value: STAKE });
      await contract.connect(customer).disputeOrder(1, "issue 1");
      const rTx = await contract.connect(owner).resolveDispute(1, 10000);
      await expect(rTx).to.emit(contract, "PaymentDeferred").withArgs(rejectAddr, STAKE);
      await expect(rTx).to.changeEtherBalance(customer, ORDER_AMOUNT);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(STAKE);

      // 场景 2: claimStaleDispute(2)
      await createOrder();
      await contract.connect(merchant).acceptOrder(2);
      await rejectRider.claimOrder(target, 2, { value: STAKE });
      await contract.connect(customer).disputeOrder(2, "issue 2");
      await ethers.provider.send("evm_increaseTime", [72 * 3600 + 1]);
      const sTx = await contract.connect(customer).claimStaleDispute(2);
      await expect(sTx).to.emit(contract, "PaymentDeferred").withArgs(rejectAddr, STAKE);
      await expect(sTx).to.changeEtherBalance(customer, ORDER_AMOUNT);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(STAKE * 2n);

      await expect(rejectRider.withdraw(target, stranger.address))
        .to.changeEtherBalance(stranger, STAKE * 2n);
      expect(await contract.pendingWithdrawals(rejectAddr)).to.equal(0);
    });

    it("withdraw 校验边界并阻断重入攻击", async () => {
      await expect(contract.connect(stranger).withdraw(ethers.ZeroAddress)).to.be.revertedWith("Invalid address");
      await expect(contract.connect(stranger).withdraw(stranger.address)).to.be.revertedWith("Nothing to withdraw");

      const attacker = await ethers.deployContract("ReentrantReceiver");
      const attackerAddr = await attacker.getAddress();
      const target = await contract.getAddress();
      await attacker.setTarget(target);
      await attacker.setRejectMode(true);
      await attacker.createOrder(target, merchant.address, FOOD_AMOUNT, DELIVERY_FEE, "attack", { value: ORDER_AMOUNT });
      await attacker.cancelOrder(target, 1);
      expect(await contract.pendingWithdrawals(attackerAddr)).to.equal(ORDER_AMOUNT);

      await attacker.setRejectMode(false);
      await attacker.setAttackMode(true);
      await expect(attacker.attackWithdraw(attackerAddr)).to.changeEtherBalance(attacker, ORDER_AMOUNT);
      expect(await attacker.reentered()).to.equal(false);
      expect(await contract.pendingWithdrawals(attackerAddr)).to.equal(0);
    });

    it("协议费为 0 时 withdrawFees revert", async () => {
      await expect(contract.connect(owner).withdrawFees(owner.address)).to.be.revertedWith("No fees to withdraw");
    });

    it("getCustomerOrdersPage 支持倒序分页且越界不溢出", async () => {
      for (let i = 0; i < 4; i++) await createOrder();
      expect(await contract.getCustomerOrdersPage(customer.address, 0, 2)).to.deep.equal([4n, 3n]);
      expect(await contract.getCustomerOrdersPage(customer.address, 2, 10)).to.deep.equal([2n, 1n]);
      expect(await contract.getCustomerOrdersPage(customer.address, 4, 10)).to.deep.equal([]);
      expect(await contract.getCustomerOrdersPage(customer.address, 0, 0)).to.deep.equal([]);
      expect(await contract.getCustomerOrdersPage(customer.address, ethers.MaxUint256, 1)).to.deep.equal([]);
      expect(await contract.getCustomerOrdersPage(customer.address, 1, ethers.MaxUint256)).to.deep.equal([3n, 2n, 1n]);
      expect(await contract.getCustomerOrders(customer.address)).to.deep.equal([1n, 2n, 3n, 4n]);
    });
  });

  describe("F1 接单超时、商家注册校验与商家自配送", () => {
    it("acceptTimeout 默认 15 分钟，仅管理员可改且校验上下界", async () => {
      expect(await contract.acceptTimeout()).to.equal(900);
      await expect(contract.connect(stranger).setAcceptTimeout(60)).to.be.revertedWith("Only owner");
      await expect(contract.setAcceptTimeout(0)).to.be.revertedWith("Invalid accept timeout");
      await expect(contract.setAcceptTimeout(7201)).to.be.revertedWith("Invalid accept timeout");
      await expect(contract.setAcceptTimeout(600)).to.emit(contract, "AcceptTimeoutUpdated").withArgs(600);

      await createOrder();
      const order = await contract.getOrder(1);
      expect(order.acceptDeadline - order.timestamp).to.equal(600n);

      // 若后续配送时限小于当前 acceptTimeout，下单自动封顶
      await contract.setDeliveryTimeout(300);
      await createOrder();
      const shortOrder = await contract.getOrder(2);
      expect(shortOrder.acceptDeadline - shortOrder.timestamp).to.equal(300n);
    });

    it("接单超时（未到配送截止）禁止接单并允许第三方立即触发退款", async () => {
      await createOrder();
      const { acceptDeadline } = await contract.getOrder(1);
      await ethers.provider.send("evm_setNextBlockTimestamp", [Number(acceptDeadline)]);
      await expect(contract.claimTimeoutRefund(1)).to.be.revertedWith("Not timed out");

      await ethers.provider.send("evm_setNextBlockTimestamp", [Number(acceptDeadline) + 1]);
      await expect(contract.connect(merchant).acceptOrder(1)).to.be.revertedWith("Accept expired");

      const tx = await contract.connect(stranger).claimTimeoutRefund(1);
      await expect(tx).to.emit(contract, "OrderTimedOut").withArgs(1, stranger.address);
      await expect(tx).to.changeEtherBalances([customer, contract], [ORDER_AMOUNT, -ORDER_AMOUNT]);
      expect(await contract.getPendingOrders(merchant.address, 0, 10)).to.deep.equal([]);
      expect(await contract.getMerchantOrders(merchant.address, 0, 10)).to.deep.equal([1n]);
    });

    it("开启商家注册强制校验后仅允许营业中的注册商家接新单", async () => {
      await expect(contract.setRequireRegisteredMerchant(true)).to.be.revertedWith("Registry not set");
      const registry = await ethers.deployContract("MerchantRegistry");
      const regAddr = await registry.getAddress();
      await expect(contract.setMerchantRegistry(regAddr))
        .to.emit(contract, "MerchantRegistryUpdated").withArgs(regAddr);
      await expect(contract.setRequireRegisteredMerchant(true))
        .to.emit(contract, "MerchantRegistrationRequirementUpdated").withArgs(true);
      await expect(contract.setMerchantRegistry(ethers.ZeroAddress))
        .to.be.revertedWith("Disable requirement first");

      await expect(createOrder()).to.be.revertedWith("Merchant not active");
      await registry.connect(merchant).registerMerchant("川香小馆", "川菜", "简介", DELIVERY_FEE, '[{"name":"面","price":"0.09"}]');
      await createOrder();
      expect((await contract.getOrder(1)).status).to.equal(0);

      await registry.connect(merchant).setMerchantActive(false);
      await expect(createOrder()).to.be.revertedWith("Merchant not active");
    });

    it("商家自配送流程：移出抢单池、禁放弃、餐费与配送费合并按 90/10 结算", async () => {
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await expect(contract.connect(stranger).startSelfDelivery(1)).to.be.revertedWith("Only merchant");
      await expect(contract.connect(merchant).startSelfDelivery(1))
        .to.emit(contract, "SelfDeliveryStarted").withArgs(1, merchant.address);

      const order = await contract.getOrder(1);
      expect(order.selfDelivery).to.equal(true);
      expect(order.rider).to.equal(merchant.address);
      expect(order.status).to.equal(2);
      expect(await contract.getAvailableOrders(0, 10)).to.deep.equal([]);
      await expect(contract.connect(merchant).abandonOrder(1)).to.be.revertedWith("Self-delivery cannot abandon");

      await contract.connect(merchant).confirmDelivery(1);
      const tx = await contract.connect(customer).confirmReceipt(1);
      const combinedMerchant = MERCHANT_AMOUNT + RIDER_AMOUNT;
      await expect(tx).to.emit(contract, "OrderCompleted").withArgs(1, combinedMerchant, 0, PROTOCOL_AMOUNT);
      await expect(tx).to.changeEtherBalance(merchant, combinedMerchant);
      expect([...(await contract.settlements(1))]).to.deep.equal([combinedMerchant, 0n, PROTOCOL_AMOUNT, 0n]);
      expect(await contract.protocolFees()).to.equal(PROTOCOL_AMOUNT);
    });

    it("商家自配送争议部分退款守恒，超时退款不触发 RiderSlashed", async () => {
      // 场景 1：争议部分退款 3000 bps（30%）
      await contract.connect(customer).createOrder(merchant.address, 101n, 9n, "self-dispute", { value: 110n });
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(merchant).startSelfDelivery(1);
      await contract.connect(customer).disputeOrder(1, "少一份配菜");
      const rTx = await contract.connect(owner).resolveDispute(1, 3000);
      await expect(rTx).to.changeEtherBalances([customer, merchant], [33n, 68n]);
      expect([...(await contract.settlements(1))]).to.deep.equal([68n, 0n, 9n, 33n]);
      expect(await contract.protocolFees()).to.equal(9n);

      // 场景 2：自配送超时退款，不发出 RiderSlashed
      await createOrder();
      await contract.connect(merchant).acceptOrder(2);
      await contract.connect(merchant).startSelfDelivery(2);
      await ethers.provider.send("evm_increaseTime", [7201]);
      const tTx = await contract.connect(stranger).claimTimeoutRefund(2);
      await expect(tTx).to.not.emit(contract, "RiderSlashed");
      await expect(tTx).to.changeEtherBalance(customer, ORDER_AMOUNT);
    });
  });

  describe("F2 链上信誉统计与订单评价", () => {
    it("自动记录接单/完成/放弃/超时/争议，且主动取消不记超时", async () => {
      const reputation = await ethers.deployContract("ReputationRegistry");
      const repAddr = await reputation.getAddress();
      await reputation.setOrderContract(await contract.getAddress());
      await expect(contract.setReputationRegistry(repAddr))
        .to.emit(contract, "ReputationRegistryUpdated").withArgs(repAddr);

      // #1 正常完成 + 放弃重抢 + 评分
      await createOrder();
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).abandonOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);
      await contract.connect(customer).confirmReceipt(1);
      await reputation.connect(customer).rateOrder(1, 5, "香", 5, "快");

      // #2 顾客主动取消（不应计入超时）
      await createOrder();
      await contract.connect(customer).cancelOrder(2);

      // #3 接单超时（计商家超时，不计骑手超时）
      await createOrder();
      await ethers.provider.send("evm_increaseTime", [901]);
      await contract.connect(stranger).claimTimeoutRefund(3);

      // #4 配送争议
      await createOrder();
      await contract.connect(merchant).acceptOrder(4);
      await contract.connect(rider).claimOrder(4, { value: STAKE });
      await contract.connect(customer).disputeOrder(4, "破损");

      // #5 商家自配送超时（计商家超时，不计骑手超时）
      await createOrder();
      await contract.connect(merchant).acceptOrder(5);
      await contract.connect(merchant).startSelfDelivery(5);
      await ethers.provider.send("evm_increaseTime", [7201]);
      await contract.connect(stranger).claimTimeoutRefund(5);

      const mStats = await reputation.getMerchantStats(merchant.address);
      expect(mStats.acceptedCount).to.equal(3n);
      expect(mStats.completedCount).to.equal(1n);
      expect(mStats.timeoutCount).to.equal(2n);
      expect(mStats.disputeCount).to.equal(1n);
      expect(mStats.ratingSum).to.equal(5n);
      expect(mStats.ratingCount).to.equal(1n);

      const rStats = await reputation.getRiderStats(rider.address);
      expect(rStats.completedCount).to.equal(1n);
      expect(rStats.abandonedCount).to.equal(1n);
      expect(rStats.timeoutCount).to.equal(0n);
      expect(rStats.disputeCount).to.equal(1n);
      expect(rStats.ratingSum).to.equal(5n);
      expect(rStats.ratingCount).to.equal(1n);
    });
  });

  describe("F3 ERC-20 稳定币双通道支付", () => {
    const USDC_FOOD = 90_000_000n;     // 90 USDC (6 decimals)
    const USDC_DELIVERY = 10_000_000n; // 10 USDC
    const USDC_TOTAL = USDC_FOOD + USDC_DELIVERY;
    const USDC_MERCHANT = 81_000_000n;
    const USDC_RIDER = 9_000_000n;
    const USDC_FEE = 10_000_000n;

    async function deployUsdc() {
      const Usdc = await ethers.getContractFactory("MockERC20");
      const usdc = await Usdc.deploy("USD Coin", "USDC", 6);
      await usdc.mint(customer.address, USDC_TOTAL * 5n);
      await usdc.connect(customer).approve(await contract.getAddress(), USDC_TOTAL * 5n);
      await contract.setAllowedToken(await usdc.getAddress(), true);
      return usdc;
    }

    it("setAllowedToken 仅 owner 可调并拦截零地址与未允许代币", async () => {
      const Usdc = await ethers.getContractFactory("MockERC20");
      const usdc = await Usdc.deploy("USD Coin", "USDC", 6);
      const tokenAddr = await usdc.getAddress();

      await expect(contract.connect(stranger).setAllowedToken(tokenAddr, true)).to.be.revertedWith("Only owner");
      await expect(contract.setAllowedToken(ethers.ZeroAddress, true)).to.be.revertedWith("Invalid token");
      await expect(contract.connect(customer).createTokenOrder(ethers.ZeroAddress, merchant.address, USDC_FOOD, USDC_DELIVERY, "x"))
        .to.be.revertedWith("Invalid token");
      await expect(contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "x"))
        .to.be.revertedWith("Token not allowed");

      await expect(contract.setAllowedToken(tokenAddr, true))
        .to.emit(contract, "AllowedTokenUpdated").withArgs(tokenAddr, true);
      expect(await contract.allowedTokens(tokenAddr)).to.equal(true);
    });

    it("USDC 6 位小数完整 5 步流转、分账、原生质押退还与协议费提取", async () => {
      const usdc = await deployUsdc();
      const tokenAddr = await usdc.getAddress();

      await expect(contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "usdc meal"))
        .to.emit(contract, "TokenOrderCreated").withArgs(1, tokenAddr, customer.address, USDC_FOOD, USDC_DELIVERY);
      expect((await contract.getOrder(1)).paymentToken).to.equal(tokenAddr);

      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);

      const mBefore = await usdc.balanceOf(merchant.address);
      const rBefore = await usdc.balanceOf(rider.address);
      await expect(contract.connect(customer).confirmReceipt(1))
        .to.changeEtherBalance(rider, STAKE);

      expect(await usdc.balanceOf(merchant.address) - mBefore).to.equal(USDC_MERCHANT);
      expect(await usdc.balanceOf(rider.address) - rBefore).to.equal(USDC_RIDER);
      expect(await contract.tokenProtocolFees(tokenAddr)).to.equal(USDC_FEE);
      expect(await contract.protocolFees()).to.equal(0);

      await expect(contract.connect(stranger).withdrawTokenFees(tokenAddr, stranger.address))
        .to.be.revertedWith("Only owner");
      const oBefore = await usdc.balanceOf(owner.address);
      await expect(contract.connect(owner).withdrawTokenFees(tokenAddr, owner.address))
        .to.emit(contract, "TokenFeesWithdrawn").withArgs(tokenAddr, owner.address, USDC_FEE);
      expect(await usdc.balanceOf(owner.address) - oBefore).to.equal(USDC_FEE);
      await expect(contract.connect(owner).withdrawTokenFees(tokenAddr, owner.address))
        .to.be.revertedWith("No fees to withdraw");
    });

    it("USDC 商家自配送合并按 90/10 结算", async () => {
      const usdc = await deployUsdc();
      const tokenAddr = await usdc.getAddress();
      await contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "self");
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(merchant).startSelfDelivery(1);
      await contract.connect(merchant).confirmDelivery(1);

      const mBefore = await usdc.balanceOf(merchant.address);
      await contract.connect(customer).confirmReceipt(1);
      expect(await usdc.balanceOf(merchant.address) - mBefore).to.equal(USDC_MERCHANT + USDC_RIDER);
      expect(await contract.tokenProtocolFees(tokenAddr)).to.equal(USDC_FEE);
    });

    it("USDC 骑手放弃仅拆原生质押，配送超时全额退 USDC 并罚没质押给顾客", async () => {
      const usdc = await deployUsdc();
      const tokenAddr = await usdc.getAddress();
      await contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "abandon-timeout");
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });

      const penalty = STAKE / 2n;
      await expect(contract.connect(rider).abandonOrder(1))
        .to.changeEtherBalances([customer, rider], [penalty, STAKE - penalty]);
      expect(await usdc.balanceOf(await contract.getAddress())).to.equal(USDC_TOTAL);

      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await ethers.provider.send("evm_increaseTime", [7201]);
      const cBefore = await usdc.balanceOf(customer.address);
      await expect(contract.connect(stranger).claimTimeoutRefund(1))
        .to.changeEtherBalance(customer, STAKE);
      expect(await usdc.balanceOf(customer.address) - cBefore).to.equal(USDC_TOTAL);
    });

    it("USDC 争议部分退款 3000 bps 守恒且退还骑手原生质押", async () => {
      const usdc = await deployUsdc();
      const tokenAddr = await usdc.getAddress();
      await contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, 101n, 9n, "dispute");
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(customer).disputeOrder(1, "少件");

      const cBefore = await usdc.balanceOf(customer.address);
      const mBefore = await usdc.balanceOf(merchant.address);
      const rBefore = await usdc.balanceOf(rider.address);
      await expect(contract.connect(owner).resolveDispute(1, 3000))
        .to.changeEtherBalance(rider, STAKE);

      expect(await usdc.balanceOf(customer.address) - cBefore).to.equal(33n);
      expect(await usdc.balanceOf(merchant.address) - mBefore).to.equal(63n);
      expect(await usdc.balanceOf(rider.address) - rBefore).to.equal(5n);
      expect(await contract.tokenProtocolFees(tokenAddr)).to.equal(9n);
    });

    it("黑名单/拒收 ERC-20 转账不阻塞结算，记入待提现余额并支持安全提取", async () => {
      const blocked = await ethers.deployContract("RejectingERC20");
      const tokenAddr = await blocked.getAddress();
      await blocked.mint(customer.address, USDC_TOTAL);
      await blocked.connect(customer).approve(await contract.getAddress(), USDC_TOTAL);
      await blocked.setBlockedRecipient(merchant.address);
      await contract.setAllowedToken(tokenAddr, true);

      await contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "blocked");
      await contract.connect(merchant).acceptOrder(1);
      await contract.connect(rider).claimOrder(1, { value: STAKE });
      await contract.connect(rider).confirmDelivery(1);

      const rBefore = await blocked.balanceOf(rider.address);
      const tx = await contract.connect(customer).confirmReceipt(1);
      await expect(tx).to.emit(contract, "TokenPaymentDeferred").withArgs(tokenAddr, merchant.address, USDC_MERCHANT);
      await expect(tx).to.changeEtherBalance(rider, STAKE);
      expect(await blocked.balanceOf(rider.address) - rBefore).to.equal(USDC_RIDER);
      expect(await contract.pendingTokenWithdrawals(tokenAddr, merchant.address)).to.equal(USDC_MERCHANT);

      await expect(contract.connect(stranger).withdrawToken(tokenAddr, stranger.address))
        .to.be.revertedWith("Nothing to withdraw");
      const safeBefore = await blocked.balanceOf(stranger.address);
      await expect(contract.connect(merchant).withdrawToken(tokenAddr, stranger.address))
        .to.emit(contract, "TokenWithdrawalClaimed").withArgs(tokenAddr, merchant.address, stranger.address, USDC_MERCHANT);
      expect(await blocked.balanceOf(stranger.address) - safeBefore).to.equal(USDC_MERCHANT);
      expect(await contract.pendingTokenWithdrawals(tokenAddr, merchant.address)).to.equal(0);
    });

    it("拒绝转账扣费代币（FeeOnTransferERC20）", async () => {
      const taxToken = await ethers.deployContract("FeeOnTransferERC20");
      const tokenAddr = await taxToken.getAddress();
      await taxToken.mint(customer.address, USDC_TOTAL);
      await taxToken.connect(customer).approve(await contract.getAddress(), USDC_TOTAL);
      await contract.setAllowedToken(tokenAddr, true);

      await expect(contract.connect(customer).createTokenOrder(tokenAddr, merchant.address, USDC_FOOD, USDC_DELIVERY, "tax"))
        .to.be.revertedWith("Fee-on-transfer unsupported");
    });
  });
});
