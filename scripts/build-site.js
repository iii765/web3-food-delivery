const fs = require("node:fs");
const path = require("node:path");

function buildSite(outDir = path.resolve(__dirname, "..", "dist")) {
  const frontendDir = path.resolve(__dirname, "..", "frontend");
  const artifactPath = path.resolve(__dirname, "..", "artifacts/contracts/OrderContract.sol/OrderContract.json");
  const registryPath = path.resolve(__dirname, "..", "artifacts/contracts/MerchantRegistry.sol/MerchantRegistry.json");
  const riderRegistryPath = path.resolve(__dirname, "..", "artifacts/contracts/RiderRegistry.sol/RiderRegistry.json");
  const reputationPath = path.resolve(__dirname, "..", "artifacts/contracts/ReputationRegistry.sol/ReputationRegistry.json");
  const vaultPath = path.resolve(__dirname, "..", "artifacts/contracts/DeliveryVault.sol/DeliveryVault.json");
  const ethersBundle = path.resolve(path.dirname(require.resolve("ethers")), "../dist/ethers.umd.min.js");

  if (!fs.existsSync(artifactPath)) {
    throw new Error("缺少合约编译产物，请先执行 npx hardhat compile");
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.cpSync(frontendDir, outDir, { recursive: true });

  const { abi } = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const registryAbi = fs.existsSync(registryPath)
    ? JSON.parse(fs.readFileSync(registryPath, "utf8")).abi
    : [];
  const riderRegistryAbi = fs.existsSync(riderRegistryPath)
    ? JSON.parse(fs.readFileSync(riderRegistryPath, "utf8")).abi
    : [];
  const reputationAbi = fs.existsSync(reputationPath)
    ? JSON.parse(fs.readFileSync(reputationPath, "utf8")).abi
    : [];
  const vaultAbi = fs.existsSync(vaultPath)
    ? JSON.parse(fs.readFileSync(vaultPath, "utf8")).abi
    : [];
  fs.writeFileSync(
    path.join(outDir, "order-abi.js"),
    `window.ORDER_ABI = ${JSON.stringify(abi)};\nwindow.REGISTRY_ABI = ${JSON.stringify(registryAbi)};\nwindow.RIDER_REGISTRY_ABI = ${JSON.stringify(riderRegistryAbi)};\nwindow.REPUTATION_ABI = ${JSON.stringify(reputationAbi)};\nwindow.VAULT_ABI = ${JSON.stringify(vaultAbi)};\n`,
    "utf8"
  );
  fs.copyFileSync(ethersBundle, path.join(outDir, "ethers.umd.min.js"));
  fs.writeFileSync(path.join(outDir, ".nojekyll"), "", "utf8");

  return fs.readdirSync(outDir).sort();
}

module.exports = { buildSite };

if (require.main === module) {
  const outDir = path.resolve(__dirname, "..", "dist");
  const files = buildSite(outDir);
  console.log(`静态站点已打包至 ${outDir}（共 ${files.length} 个文件）`);
}
