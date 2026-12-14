const assert = require("node:assert/strict");
const { ethers, network, artifacts } = require("hardhat");
const { networks } = require("../frontend/config");

async function main() {
  if (!["hardhat", "localhost"].includes(network.name) ||
      (await ethers.provider.getNetwork()).chainId !== 31337n) {
    throw new Error("演示只支持本地 Hardhat 链。");
  }
  const [customer, merchant, rider] = await ethers.getSigners();
  if (!rider) throw new Error("本地演示需要三个测试账户。");

  let contract;
  if (network.name === "hardhat") {
    contract = await ethers.deployContract("OrderContract", [7200]);
    await contract.waitForDeployment();
  } else {
    const address = networks["31337"].contractAddress;
    const { deployedBytecode } = await artifacts.readArtifact("OrderContract");
    if (await ethers.provider.getCode(address) !== deployedBytecode) {
      throw new Error("本地合约缺失或版本不符，请先执行 npm run deploy:local");
    }
    contract = await ethers.getContractAt("OrderContract", address);
  }
  console.log("本地合约", await contract.getAddress());

  const food = ethers.parseEther("0.09");
  const delivery = ethers.parseEther("0.01");
  const receipt = await (await contract.connect(customer).createOrder(
    merchant.address, food, delivery, "黄焖鸡米饭 + 可乐", { value: food + delivery }
  )).wait();
  const created = receipt.logs.find(log => log.fragment?.name === "OrderCreated");
  const id = created.args.orderId;
  console.log(`[1/5] 订单 #${id} 创建成功`);
  await (await contract.connect(merchant).acceptOrder(id)).wait();
  console.log("[2/5] 商家接单");
  const stake = await contract.riderStake();
  await (await contract.connect(rider).claimOrder(id, { value: stake })).wait();
  console.log("[3/5] 骑手抢单");
  await (await contract.connect(rider).confirmDelivery(id)).wait();
  console.log("[4/5] 确认送达");

  // 只比较结算交易前后余额，排除骑手、商家此前支付的 gas。
  const balances = () => Promise.all([
    ethers.provider.getBalance(merchant.address),
    ethers.provider.getBalance(rider.address),
    contract.protocolFees(),
  ]);
  const before = await balances();
  await (await contract.connect(customer).confirmReceipt(id)).wait();
  const received = (await balances()).map((value, i) => value - before[i]);
  const merchantAmount = food * await contract.MERCHANT_SHARE() / 100n;
  const riderAmount = delivery * await contract.RIDER_SHARE() / 100n;
  assert.equal((await contract.getOrder(id)).status, 4n);
  assert.equal((await contract.getOrder(id)).lockedStake, 0n);
  console.log("退回骑手质押", ethers.formatEther(stake), "ETH");
  received[1] -= stake;
  assert.deepEqual(received, [merchantAmount, riderAmount, food + delivery - merchantAmount - riderAmount]);
  console.log("[5/5] 顾客确认收货，到账核对通过");
  received.forEach((value, i) => console.log(["商家", "骑手", "协议"][i], ethers.formatEther(value), "ETH"));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
