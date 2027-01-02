const hre = require("hardhat");

async function main() {
  const RiderRegistry = await hre.ethers.getContractFactory("RiderRegistry");
  const started = Date.now();
  const riderRegistry = await RiderRegistry.deploy();
  const tx = riderRegistry.deploymentTransaction();
  console.log("部署交易", tx.hash);
  await riderRegistry.waitForDeployment();
  const receipt = await tx.wait();
  const address = await riderRegistry.getAddress();
  console.log(`部署区块 ${receipt.blockNumber} · gas ${receipt.gasUsed} · 耗时 ${Date.now() - started} ms`);
  console.log(`✅ RiderRegistry deployed to: ${address}`);
  console.log("请将该地址写入 frontend/config.js 对应网络的 riderRegistryAddress 字段。");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
