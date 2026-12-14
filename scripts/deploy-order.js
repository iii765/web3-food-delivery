const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

function updateLocalFrontendConfig(address) {
  const configPath = path.join(__dirname, "..", "frontend", "config.js");
  const source = fs.readFileSync(configPath, "utf8");
  // 限制在 31337 配置块内，避免覆盖 Monad Testnet 地址。
  const pattern = /("31337"\s*:\s*\{[\s\S]*?contractAddress:\s*)"(0x[a-fA-F0-9]{40})"(?=[\s\S]*?\n\s*\},\s*\n\s*"10143")/;
  const match = source.match(pattern);
  if (!match) {
    throw new Error("未找到 frontend/config.js 中的本地合约地址");
  }

  if (match[2].toLowerCase() === address.toLowerCase()) {
    console.log(`📝 前端本地合约地址已是最新：${address}`);
    return;
  }

  fs.writeFileSync(configPath, source.replace(pattern, `$1"${address}"`));
  console.log(`📝 已同步前端本地合约地址: ${address}`);
}

async function main() {
  const OrderContract = await hre.ethers.getContractFactory("OrderContract");
  const started = Date.now();
  const contract = await OrderContract.deploy(7200);
  console.log("部署交易", contract.deploymentTransaction().hash);
  await contract.waitForDeployment();

  const receipt = await contract.deploymentTransaction().wait();
  console.log(`部署区块 ${receipt.blockNumber} · gas ${receipt.gasUsed} · 耗时 ${Date.now() - started} ms`);
  const address = await contract.getAddress();
  console.log(`✅ OrderContract deployed to: ${address}`);

  // 内存链在脚本退出时销毁，不能把临时地址写入持久的前端配置。
  if (hre.network.name === "localhost") {
    updateLocalFrontendConfig(address);
    console.log("运行 npm run serve 后访问 http://127.0.0.1:8081/");
  } else if (hre.network.name === "monadTestnet") {
    console.log("请核对部署记录后手动同步 Monad 地址。");
    console.log(`npx hardhat verify --network monadTestnet ${address} 7200`);
  }

  console.log(`商家：餐费 ${await contract.MERCHANT_SHARE()}%，协议 ${await contract.getFoodProtocolFee()}%`);
  console.log(`骑手：配送费 ${await contract.RIDER_SHARE()}%，协议 ${await contract.getDeliveryProtocolFee()}%`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
