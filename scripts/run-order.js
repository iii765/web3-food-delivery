const assert = require("node:assert/strict");

// 本地演示和 T6 共用同一套付款、收据、到账核对流程。
async function runOrder(contract, signers, food, delivery, stake, record) {
  const [customer, merchant, rider] = signers;
  const provider = customer.provider;
  async function step(label, send) {
    const started = Date.now();
    const tx = await send();
    record(`${label} · 交易 ${tx.hash}`);
    const receipt = await tx.wait(1, 120000);
    assert.equal(receipt?.status, 1);
    record(`区块 ${receipt.blockNumber} · gas ${receipt.gasUsed} · 耗时 ${Date.now() - started} ms`);
    return receipt;
  }

  const receipt = await step("[1/5] 创建订单", () => contract.connect(customer).createOrder(
    merchant.address, food, delivery, "test meal", { value: food + delivery }
  ));
  const id = receipt.logs.find(log => log.fragment?.name === "OrderCreated").args.orderId;
  record(`订单 #${id}`);
  await step("[2/5] 商家接单", () => contract.connect(merchant).acceptOrder(id));
  await step("[3/5] 骑手质押抢单", () => contract.connect(rider).claimOrder(id, { value: stake }));
  await step("[4/5] 确认送达", () => contract.connect(rider).confirmDelivery(id));
  const settled = await step("[5/5] 顾客确认收货", () => contract.connect(customer).confirmReceipt(id));

  // 用结算区块及前一区块对账，避免读到缓存或混入抢单、送达时的 gas。
  const balances = blockTag => Promise.all([
    provider.getBalance(merchant.address, blockTag),
    provider.getBalance(rider.address, blockTag),
    contract.protocolFees({ blockTag }),
  ]);
  async function withRetry(fn, retries = 4, delayMs = 1500) {
    let lastError;
    for (let i = 0; i <= retries; i++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        if (i === retries) break;
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
    throw lastError;
  }
  const [after, before] = await withRetry(() => Promise.all([
    balances(settled.blockNumber),
    balances(settled.blockNumber - 1),
  ]));
  const received = after.map((value, i) => value - before[i]);
  received[1] -= stake;
  const order = await contract.getOrder(id);
  assert.equal(order.status, 4n);
  assert.equal(order.lockedStake, 0n);
  const m = food * 90n / 100n;
  const r = delivery * 90n / 100n;
  const fee = food + delivery - m - r;
  assert.deepEqual(received, [m, r, fee]);
  assert.deepEqual([...(await contract.settlements(id))], [m, r, fee, 0n]);
  record(`到账核对通过 · 商家 ${m} · 骑手 ${r} · 退回质押 ${stake} · 协议费增加 ${fee}（wei）`);
  return received;
}

module.exports = { runOrder };
