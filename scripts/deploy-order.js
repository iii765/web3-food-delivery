const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

function updateLocalFrontendConfig(address, registryAddress) {
  const configPath = path.join(__dirname, "..", "frontend", "config.js");
  const source = fs.readFileSync(configPath, "utf8");
  // 限制在 31337 配置块内，避免覆盖 Monad Testnet 地址。
  const blockPattern = /("31337"\s*:\s*\{)([\s\S]*?)(\n\s*\},\s*\n\s*"10143")/;
  const blockMatch = source.match(blockPattern);
  if (!blockMatch) {
    throw new Error("未找到 frontend/config.js 中的本地配置块");
  }
  let body = blockMatch[2];
  if (!/contractAddress:\s*"0x[a-fA-F0-9]{40}"/.test(body)) {
    throw new Error("未找到 frontend/config.js 中的本地合约地址");
  }
  body = body.replace(/(contractAddress:\s*)"0x[a-fA-F0-9]{40}"/, `$1"${address}"`);
  if (/registryAddress:\s*(null|"0x[a-fA-F0-9]{40}")/.test(body)) {
    body = body.replace(/(registryAddress:\s*)(null|"0x[a-fA-F0-9]{40}")/, `$1"${registryAddress}"`);
  }
  const updated = source.replace(blockPattern, `$1${body}$3`);
  if (updated === source) {
    console.log(`📝 前端本地合约地址已是最新：${address} / ${registryAddress}`);
    return;
  }
  fs.writeFileSync(configPath, updated);
  console.log(`📝 已同步前端本地合约地址: ${address} · 商家注册表: ${registryAddress}`);
}

async function main() {
  const MerchantRegistry = await hre.ethers.getContractFactory("MerchantRegistry");
  const registry = await MerchantRegistry.deploy();
  await registry.waitForDeployment();
  const registryAddress = await registry.getAddress();
  console.log(`✅ MerchantRegistry deployed to: ${registryAddress}`);

  const OrderContract = await hre.ethers.getContractFactory("OrderContract");
  const started = Date.now();
  const contract = await OrderContract.deploy(7200);
  console.log("部署交易", contract.deploymentTransaction().hash);
  await contract.waitForDeployment();

  const receipt = await contract.deploymentTransaction().wait();
  console.log(`部署区块 ${receipt.blockNumber} · gas ${receipt.gasUsed} · 耗时 ${Date.now() - started} ms`);
  const address = await contract.getAddress();
  console.log(`✅ OrderContract deployed to: ${address}`);

  await (await contract.setMerchantRegistry(registryAddress)).wait();
  console.log(`🔗 已绑定 MerchantRegistry: ${registryAddress}`);

  // 内存链在脚本退出时销毁，不能把临时地址写入持久的前端配置。
  if (hre.network.name === "localhost") {
    updateLocalFrontendConfig(address, registryAddress);
    console.log("运行 npm run serve 后访问 http://127.0.0.1:8081/");
  } else if (hre.network.name === "monadTestnet") {
    console.log("请核对部署记录后手动同步 Monad 地址与 registryAddress。");
    console.log(`npx hardhat verify --network monadTestnet ${address} 7200`);
  }

  console.log(`商家：餐费 ${await contract.MERCHANT_SHARE()}%，协议 ${await contract.getFoodProtocolFee()}%`);
  console.log(`骑手：配送费 ${await contract.RIDER_SHARE()}%，协议 ${await contract.getDeliveryProtocolFee()}%`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
