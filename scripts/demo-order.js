const { runOrder } = require("./run-order");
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
  const received = await runOrder(contract, [customer, merchant, rider], food, delivery,
    await contract.riderStake(), console.log);
  received.forEach((value, i) => console.log(["商家", "骑手", "协议"][i], ethers.formatEther(value), "ETH"));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
